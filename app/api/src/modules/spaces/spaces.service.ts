import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import { randomBytes } from 'node:crypto';
import { join, posix } from 'node:path';

import { InitializerConfigService } from '../../config/initializer/initializer.config';
import { SetupService } from '../setup/setup.service';
import { AGENT_ENTRY, readAgentBuild } from './agent-build';
import { SpaceRebuilds } from './space-rebuilds.store';
import {
  DockerError,
  DockerService,
  type ContainerDetails,
} from './docker/docker.service';
import {
  createSpaceLocationStrategy,
  SpaceLocationError,
  type SpaceLocation,
  type SpaceLocationStrategy,
} from './location/space-location.strategy';
import {
  FILE_KINDS,
  spaceConfigSchema,
  type CreateSpace,
  type Space,
  type SpaceConfig,
  type SpaceOptions,
  type SpaceProblem,
  type SpaceState,
  type SpaceUsage,
  type UpdateSpace,
} from './spaces.schema';

const CONTAINER_PREFIX = 'cubik-space-';
const AGENT_PORT = 7000;
const AGENT_TIMEOUT_MS = 2_000;

/** How long the container that creates a folder gets. It only runs `mkdir`. */
const FOLDER_TIMEOUT_MS = 15_000;
const FOLDER_POLL_MS = 150;

// Everything Cubik knows about a Space travels on its container, so the list
// of Spaces can never disagree with what Docker is actually running.
const LABEL_SPACE = 'dev.cubik.space';
const LABEL_NETWORK = 'dev.cubik.space.network';
const LABEL_CONFIG = 'dev.cubik.space.config';
/** The fingerprint of the agent the container was made to run. */
const LABEL_AGENT = 'dev.cubik.space.agent';

const STATUS_BY_PROBLEM: Partial<Record<SpaceProblem, HttpStatus>> = {
  not_configured: HttpStatus.CONFLICT,
  path_in_use: HttpStatus.CONFLICT,
  space_not_found: HttpStatus.NOT_FOUND,
  space_unavailable: HttpStatus.SERVICE_UNAVAILABLE,
  unsupported_os: HttpStatus.NOT_IMPLEMENTED,
  docker_unavailable: HttpStatus.SERVICE_UNAVAILABLE,
  docker_failed: HttpStatus.BAD_GATEWAY,
  root_answer_invalid: HttpStatus.BAD_GATEWAY,
};

/** The UI words the failure from `code`; `message` is for whoever debugs it. */
export class SpaceException extends HttpException {
  constructor(
    readonly code: SpaceProblem,
    message: string = code,
  ) {
    super({ code, message }, STATUS_BY_PROBLEM[code] ?? HttpStatus.BAD_REQUEST);
  }

  get canTryCreatingFolder(): boolean {
    return this.code === 'folder_missing' || this.code === 'folder_unavailable';
  }
}

@Injectable()
export class SpacesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SpacesService.name);
  private readonly strategy: SpaceLocationStrategy | null;
  private readonly image: string;
  private readonly network: string;
  private readonly rebuilds: SpaceRebuilds;
  private readonly changeListeners = new Set<() => void>();
  private agentBuild: Promise<string | null> | null = null;

  /** Where the agent's code is, to know which one this Cubik runs. For tests. */
  agentEntry = AGENT_ENTRY;

  constructor(
    private readonly config: InitializerConfigService,
    private readonly docker: DockerService,
    private readonly setupService: SetupService,
  ) {
    this.image = config.get('SPACE_IMAGE', { infer: true });
    this.network = config.get('SPACE_NETWORK', { infer: true });
    this.rebuilds = new SpaceRebuilds(
      join(config.get('DATA_DIR', { infer: true }), 'space-rebuilds.json'),
    );
    this.strategy = createSpaceLocationStrategy(
      config.get('CUBIK_HOST_OS', { infer: true }),
      config.get('SPACE_ALLOWED_ROOTS', { infer: true }).split(','),
      config.get('CUBIK_HOST_HOME', { infer: true }),
      config.get('SPACE_WINDOWS_DISKS_ROOT', { infer: true }),
    );
  }

  /**
   * Spaces are told to restart on their own, but one stopped by hand stays
   * stopped. Starting the Root is the user asking for Cubik to be up, so its
   * Spaces come up with it, and with this version's agent. Never blocks the
   * Root: Docker may not be there.
   */
  onApplicationBootstrap(): void {
    void this.startSpaces().catch((error: unknown) => {
      this.logger.warn(
        `Could not start the Spaces: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  async getOptions(): Promise<SpaceOptions> {
    return {
      hostOs: this.config.get('CUBIK_HOST_OS', { infer: true }),
      supported: this.strategy !== null,
      dockerAvailable: await this.docker.isAvailable(),
      suggestedPath: this.strategy?.suggest() ?? null,
      allowedRoots: this.strategy?.allowedRoots ?? [],
      fileKinds: FILE_KINDS,
    };
  }

  /** Subscribes to successful create, update and remove operations. */
  onChanged(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.changeListeners) listener();
  }

  async list(): Promise<Space[]> {
    const names = await this.listContainerNames();
    const spaces = await Promise.all(names.map((name) => this.read(name)));

    return spaces
      .filter((space) => space !== null)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  async create(input: CreateSpace): Promise<Space> {
    if (this.setupService.getState().configuration !== 'ready') {
      throw new SpaceException('not_configured');
    }
    if (!this.strategy) {
      throw new SpaceException('unsupported_os');
    }

    const strategy = this.strategy;
    const { createFolder, ...settings } = input;
    const location = this.resolveLocation(strategy, input.path);
    const existing = await this.list();

    // Two Spaces over one folder would each count the other's files as theirs.
    if (
      existing.some((space) => strategy.overlaps(space.path, location.path))
    ) {
      throw new SpaceException('path_in_use');
    }

    const id = randomBytes(6).toString('hex');
    const name = `${CONTAINER_PREFIX}${id}`;
    const config: SpaceConfig = {
      ...settings,
      path: location.path,
      createdAt: Date.now(),
    };
    const agentBuild = await this.getAgentBuild();

    try {
      await this.docker.createContainer(
        name,
        this.containerSpec(config, location.source, { agentBuild }),
      );
    } catch (error) {
      const problem = this.translate(error);

      if (!createFolder || !problem.canTryCreatingFolder) throw problem;

      await this.createFolder(strategy, location.source, name);

      try {
        await this.docker.createContainer(
          name,
          this.containerSpec(config, location.source, {
            folderCreated: true,
            agentBuild,
          }),
        );
      } catch (retryError) {
        const retry = this.translate(retryError);
        // The helper already created the folder. Don't offer creation again.
        if (retry.code === 'folder_unavailable') {
          throw new SpaceException('folder_not_allowed', retry.message);
        }
        if (retry.code === 'folder_missing') {
          throw new SpaceException('folder_not_created', retry.message);
        }
        throw retry;
      }
    }

    try {
      await this.docker.startContainer(name);
    } catch (error) {
      // A container that never started is not a Space: leave nothing behind.
      await this.docker.removeContainer(name).catch(() => undefined);
      throw this.translate(error);
    }

    const created = { ...config, id, state: 'starting', usage: null } as const;
    this.changed();
    return created;
  }

  /**
   * Changes the name, the kinds of file and the limits of a Space. Its folder
   * never changes. The Space restarts, which takes about a second.
   */
  async update(id: string, input: UpdateSpace): Promise<Space> {
    await this.requireSpace(id);

    const name = `${CONTAINER_PREFIX}${id}`;

    try {
      const config = await this.recreate(
        name,
        await this.docker.inspectContainer(name),
        input,
      );

      const updated = {
        ...config,
        id,
        state: 'starting',
        usage: null,
      } as const;
      this.changed();
      return updated;
    } catch (error) {
      throw this.translate(error);
    }
  }

  /** Removes the container only. The folder and its files stay on the disk. */
  async remove(id: string): Promise<void> {
    await this.requireSpace(id);

    try {
      await this.docker.removeContainer(`${CONTAINER_PREFIX}${id}`);
      this.changed();
    } catch (error) {
      throw this.translate(error);
    }
  }

  /**
   * Where Docker mounts the folder of a Space from. It is what another
   * container needs to read that folder, which the Root itself never does.
   */
  async getMountSource(id: string): Promise<string> {
    await this.requireSpace(id);

    const name = `${CONTAINER_PREFIX}${id}`;
    const source = (await this.docker.inspectContainer(name)).HostConfig
      .Mounts?.[0]?.Source;

    if (!source) {
      throw new SpaceException('docker_failed', `${name} has no folder`);
    }

    return source;
  }

  /**
   * Where the agent of a running Space answers, and its secret. Only for this
   * machine's own calls to it, which deliver files into the folder: none of
   * it is ever part of an answer.
   */
  async getAgent(id: string): Promise<{ url: string; token: string }> {
    await this.requireSpace(id);

    let details: ContainerDetails;

    try {
      details = await this.docker.inspectContainer(`${CONTAINER_PREFIX}${id}`);
    } catch (error) {
      throw this.translate(error);
    }

    const address = details.NetworkSettings.Networks[this.network]?.IPAddress;
    const token = this.readToken(details);

    if (!details.State.Running || !address || !token) {
      throw new SpaceException('space_unavailable');
    }

    return { url: `http://${address}:${AGENT_PORT}`, token };
  }

  async followLogs(id: string): Promise<ReadableStream<Uint8Array>> {
    await this.requireSpace(id);

    try {
      return await this.docker.followLogs(`${CONTAINER_PREFIX}${id}`);
    } catch (error) {
      throw this.translate(error);
    }
  }

  /**
   * Brings every Space up. One whose container was made for another agent
   * than this Cubik's is made again, running or not: a container keeps the
   * image it was made from, so after an update its agent would stay old and,
   * for instance, have no way to take deliveries. That restarts the Space,
   * which takes about a second; its folder, settings and secret stay.
   */
  async startSpaces(): Promise<void> {
    const build = await this.getAgentBuild();

    await this.restoreRebuilds(build);

    for (const name of await this.listContainerNames()) {
      const details = await this.docker.inspectContainer(name);

      if (build !== null && details.Config.Labels[LABEL_AGENT] !== build) {
        const rebuilt = await this.recreate(name, details).then(
          () => true,
          (error: unknown) => {
            this.logger.warn(
              `Could not update Space ${name}: ${error instanceof Error ? error.message : String(error)}`,
            );
            return false;
          },
        );

        if (rebuilt) continue;
        // Still the old one, if anything: better up as it was than down.
        if (!details.State.Running) {
          await this.docker.startContainer(name).catch(() => undefined);
        }
        continue;
      }
      if (details.State.Running) continue;

      try {
        await this.docker.startContainer(name);
        this.logger.log(`Started Space ${name}`);
      } catch {
        // Typically its network was removed and created again, which a
        // container cannot follow. Everything needed to rebuild it is on it.
        // One Space that cannot come back must not keep the others down.
        await this.recreate(name, details).catch((error: unknown) =>
          this.logger.warn(
            `Could not start Space ${name}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    }
  }

  /**
   * Builds the container again, identical except for what `changes` says. A
   * container's labels cannot be edited, and they are where a Space keeps what
   * it is, so changing a Space means replacing its container. The folder, its
   * mount and the Space's secret stay the same.
   *
   * Throws when the container does not carry what is needed to rebuild it.
   */
  private async recreate(
    name: string,
    details: ContainerDetails,
    changes: Partial<SpaceConfig> = {},
  ): Promise<SpaceConfig> {
    const current = this.readConfig(details);
    const token = this.readToken(details);
    // Mounted from exactly where it was, not from what the rules say today.
    const source = details.HostConfig.Mounts?.[0]?.Source;

    if (!current || !token || !source) {
      throw new SpaceException(
        'docker_failed',
        `${name} cannot be rebuilt: its container is incomplete`,
      );
    }

    const next = { ...current, ...changes };
    const agentBuild = await this.getAgentBuild();
    const build = async (config: SpaceConfig) => {
      await this.docker.createContainer(
        name,
        this.containerSpec(config, source, { token, agentBuild }),
      );
      await this.docker.startContainer(name);
    };

    // From here until a container exists again, the container is not there
    // to say what the Space is. What it takes to make it is written down
    // first, so the next start can finish what fails here.
    await this.rebuilds.set(name, { config: current, token, source });
    await this.docker.removeContainer(name);

    try {
      await build(next);
    } catch (error) {
      // The old container is gone. Put the Space back as it was rather than
      // lose it over a change that did not go through.
      await this.docker.removeContainer(name).catch(() => undefined);

      if (
        await build(current).then(
          () => true,
          () => false,
        )
      ) {
        await this.forgetRebuild(name);
      }

      throw error;
    }

    await this.forgetRebuild(name);
    this.logger.log(`Recreated Space ${name}`);

    return next;
  }

  /**
   * Makes again the Spaces a rebuild left without a container, with the
   * folder, settings and secret they had. One whose container exists needs
   * nothing, and one whose folder another Space took since is let go.
   */
  private async restoreRebuilds(agentBuild: string | null): Promise<void> {
    const pending = Object.entries(await this.rebuilds.read());

    if (pending.length === 0) return;

    const names = await this.listContainerNames();
    const sources = new Set<string>();

    for (const name of names) {
      const details = await this.docker
        .inspectContainer(name)
        .catch(() => null);
      const source = details?.HostConfig.Mounts?.[0]?.Source;

      if (source) sources.add(source);
    }

    for (const [name, { config, token, source }] of pending) {
      if (!names.includes(name) && !sources.has(source)) {
        try {
          await this.docker.createContainer(
            name,
            this.containerSpec(config, source, { token, agentBuild }),
          );
          await this.docker.startContainer(name);
          sources.add(source);
          this.logger.log(`Restored Space ${name}`);
        } catch (error) {
          // Still written down: the next start tries again.
          this.logger.warn(
            `Could not restore Space ${name}: ${error instanceof Error ? error.message : String(error)}`,
          );
          continue;
        }
      }

      await this.forgetRebuild(name);
    }
  }

  /** A note left behind is harmless: the next start finds the container. */
  private async forgetRebuild(name: string): Promise<void> {
    await this.rebuilds
      .clear(name)
      .catch((error: unknown) =>
        this.logger.warn(
          `Could not clear the rebuild note of ${name}: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
  }

  /**
   * Creates the folder at `source` and whatever is missing above it. Docker
   * would create it as root, so a container does it as the owner of the
   * closest folder that exists, mounted only for as long as that takes.
   */
  private async createFolder(
    strategy: SpaceLocationStrategy,
    source: string,
    name: string,
  ): Promise<void> {
    let unavailable = false;
    for (
      let base = strategy.creationBase(source);
      base !== null;
      base = strategy.creationBase(base)
    ) {
      try {
        // Under the Space's own name: the proxy lets no other through, and the
        // name is free again once this container is removed.
        await this.docker.createContainer(
          name,
          this.folderCreatorSpec(base, posix.relative(base, source)),
        );
      } catch (error) {
        const problem = this.translate(error);

        if (!problem.canTryCreatingFolder) throw problem;
        if (problem.code === 'folder_unavailable') unavailable = true;
        continue;
      }

      try {
        await this.docker.startContainer(name);

        if ((await this.waitForExit(name)) !== 0) {
          throw new SpaceException(
            'folder_not_created',
            await this.docker.readLogs(name).catch(() => 'no log'),
          );
        }
      } catch (error) {
        throw this.translate(error);
      } finally {
        await this.docker.removeContainer(name).catch(() => undefined);
      }

      return;
    }

    // Nothing Cubik may mount exists above it.
    throw new SpaceException(
      unavailable ? 'folder_not_allowed' : 'folder_not_created',
    );
  }

  private async waitForExit(name: string): Promise<number> {
    const deadline = Date.now() + FOLDER_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const { State } = await this.docker.inspectContainer(name);

      if (!State.Running) return State.ExitCode;

      await new Promise((resolve) => setTimeout(resolve, FOLDER_POLL_MS));
    }

    throw new SpaceException('folder_not_created', 'timed out');
  }

  private folderCreatorSpec(base: string, relativePath: string): object {
    return {
      Image: this.image,
      Cmd: ['node', 'dist/space/create-folder.js'],
      // Root only long enough to read who owns the folder; see space/owner.ts.
      User: '0:0',
      Env: ['NODE_ENV=production', `SPACE_CREATE_PATH=${relativePath}`],
      // Not a Space, so it carries no Space label. The network label lets
      // `make clean` sweep it if the Root stops halfway.
      Labels: { [LABEL_NETWORK]: this.network },
      Healthcheck: { Test: ['NONE'] },
      HostConfig: {
        Mounts: [{ Type: 'bind', Source: base, Target: '/base' }],
        NetworkMode: 'none',
        ReadonlyRootfs: true,
        CapDrop: ['ALL'],
        CapAdd: ['SETUID', 'SETGID'],
        SecurityOpt: ['no-new-privileges'],
      },
    };
  }

  private async listContainerNames(): Promise<string[]> {
    try {
      // The network label keeps another Cubik on this machine out of the list.
      const names = await this.docker.listContainerNames([
        `${LABEL_SPACE}=1`,
        `${LABEL_NETWORK}=${this.network}`,
      ]);

      return names.filter((name) => name.startsWith(CONTAINER_PREFIX));
    } catch (error) {
      throw this.translate(error);
    }
  }

  private async requireSpace(id: string): Promise<void> {
    const names = await this.listContainerNames();

    if (!names.includes(`${CONTAINER_PREFIX}${id}`)) {
      throw new SpaceException('space_not_found');
    }
  }

  /** `null` when the container vanished meanwhile or carries no valid config. */
  private async read(name: string): Promise<Space | null> {
    let details: ContainerDetails;

    try {
      details = await this.docker.inspectContainer(name);
    } catch {
      return null;
    }

    const config = this.readConfig(details);
    if (!config) return null;

    const usage = details.State.Running ? await this.readUsage(details) : null;

    return {
      ...config,
      id: name.slice(CONTAINER_PREFIX.length),
      state: this.readState(details, usage),
      usage,
    };
  }

  private readConfig(details: ContainerDetails): SpaceConfig | null {
    try {
      return spaceConfigSchema.parse(
        JSON.parse(details.Config.Labels[LABEL_CONFIG] ?? ''),
      );
    } catch {
      return null;
    }
  }

  private readState(
    details: ContainerDetails,
    usage: SpaceUsage | null,
  ): SpaceState {
    if (details.State.Running) return usage ? 'ready' : 'starting';

    return details.State.ExitCode === 0 ? 'stopped' : 'failed';
  }

  /** Asks the Space itself. No answer means it is still starting, not an error. */
  private async readUsage(
    details: ContainerDetails,
  ): Promise<SpaceUsage | null> {
    const address = details.NetworkSettings.Networks[this.network]?.IPAddress;
    const token = this.readToken(details);

    if (!address || !token) return null;

    try {
      const response = await fetch(`http://${address}:${AGENT_PORT}/usage`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
      });

      return response.ok ? ((await response.json()) as SpaceUsage) : null;
    } catch {
      return null;
    }
  }

  /** The secret the Root presents to its Space. It lives only on the container. */
  private readToken(details: ContainerDetails): string | undefined {
    return details.Config.Env?.find((entry) =>
      entry.startsWith('SPACE_TOKEN='),
    )?.slice('SPACE_TOKEN='.length);
  }

  /**
   * The agent this Cubik runs, read once. `null` when its code cannot be
   * read, which leaves every Space as it is rather than rebuild them all.
   */
  private getAgentBuild(): Promise<string | null> {
    this.agentBuild ??= readAgentBuild(this.agentEntry).catch(
      (error: unknown) => {
        this.logger.warn(
          `Could not read the Space agent: ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      },
    );

    return this.agentBuild;
  }

  /** `source` is the folder as Docker mounts it; `config.path` as the user reads it. */
  private containerSpec(
    config: SpaceConfig,
    source: string,
    {
      token = randomBytes(32).toString('hex'),
      folderCreated = false,
      agentBuild = null,
    }: {
      token?: string;
      folderCreated?: boolean;
      agentBuild?: string | null;
    } = {},
  ): object {
    return {
      Image: this.image,
      Cmd: ['node', 'dist/space/main.js'],
      // Root only long enough to read who owns the folder; see space/main.ts.
      User: '0:0',
      // A terminal makes Docker send the log as plain text instead of frames.
      Tty: true,
      Env: [
        'NODE_ENV=production',
        `SPACE_NAME=${config.name}`,
        `SPACE_HOST_PATH=${config.path}`,
        `SPACE_HOST_OS=${this.strategy?.hostOs ?? 'linux'}`,
        `SPACE_FOLDER_CREATED=${folderCreated ? '1' : '0'}`,
        `SPACE_TOKEN=${token}`,
      ],
      Labels: {
        [LABEL_SPACE]: '1',
        [LABEL_NETWORK]: this.network,
        [LABEL_CONFIG]: JSON.stringify(config),
        ...(agentBuild === null ? {} : { [LABEL_AGENT]: agentBuild }),
      },
      // The image's own check asks for the Root's port, which a Space lacks.
      Healthcheck: { Test: ['NONE'] },
      HostConfig: {
        // `Mounts`, not `Binds`: Docker refuses a folder that does not exist
        // instead of quietly creating it as root.
        Mounts: [{ Type: 'bind', Source: source, Target: '/space' }],
        NetworkMode: this.network,
        RestartPolicy: { Name: 'unless-stopped' },
        // No init process on purpose. It would stay root while the Space
        // becomes the folder's owner, and without privileges root cannot
        // forward the stop signal to another user's process.
        ReadonlyRootfs: true,
        CapDrop: ['ALL'],
        CapAdd: ['SETUID', 'SETGID'],
        SecurityOpt: ['no-new-privileges'],
      },
    };
  }

  private resolveLocation(
    strategy: SpaceLocationStrategy,
    input: string,
  ): SpaceLocation {
    try {
      return strategy.resolve(input);
    } catch (error) {
      if (error instanceof SpaceLocationError) {
        throw new SpaceException(error.problem);
      }
      throw error;
    }
  }

  private translate(error: unknown): SpaceException {
    if (error instanceof SpaceException) return error;

    if (!(error instanceof DockerError)) {
      return new SpaceException(
        'docker_failed',
        error instanceof Error ? error.message : String(error),
      );
    }
    if (error.status === null) {
      return new SpaceException('docker_unavailable', error.message);
    }
    // The proxy's refusal: the folder is outside what it lets Docker mount.
    if (error.status === HttpStatus.FORBIDDEN) {
      return new SpaceException('folder_not_allowed', error.message);
    }
    if (/bind source path does not exist/i.test(error.message)) {
      return new SpaceException('folder_missing', error.message);
    }
    // Docker Desktop also reports this for a missing Windows directory.
    // Only a successful mkdir and a second mount can distinguish the cases.
    if (
      this.strategy?.hostOs === 'windows' &&
      /the path ".+" is not shared from the host/i.test(error.message)
    ) {
      return new SpaceException('folder_unavailable', error.message);
    }

    return new SpaceException('docker_failed', error.message);
  }
}
