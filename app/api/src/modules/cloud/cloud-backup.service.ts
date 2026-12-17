import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import { randomBytes } from 'node:crypto';

import { InitializerConfigService } from '../../config/initializer/initializer.config';
import { DockerService } from '../spaces/docker/docker.service';
import { SpacesService } from '../spaces/spaces.service';
import type { BackupRun, StoredCloud } from './cloud.schema';
import { CloudStore } from './cloud.store';
import { CloudException, GoogleDriveClient } from './google-drive.client';

const CONTAINER_PREFIX = 'cubik-backup-';
// The same label the Spaces carry, so `make clean` sweeps one that was cut.
const LABEL_NETWORK = 'dev.cubik.space.network';
const HOUR_MS = 3_600_000;
const BACKUP_TIMEOUT_MS = 12 * HOUR_MS;

/**
 * What the backup container runs. A constant on purpose: everything that
 * varies arrives as an environment variable, so nothing a person typed is ever
 * read as shell.
 *
 * The repository is created the first time. `--no-cache` because the only
 * place this container may write is memory.
 */
export const BACKUP_SCRIPT = `set -eu
restic --no-cache cat config >/dev/null 2>&1 || restic --no-cache init
set -- backup /space --json --quiet --host cubik --tag "$CUBIK_TAG"
if [ -n "\${CUBIK_MAX_FILE:-}" ]; then set -- "$@" --exclude-larger-than "$CUBIK_MAX_FILE"; fi
if [ -n "\${CUBIK_LIMIT_UPLOAD:-}" ]; then set -- --limit-upload "$CUBIK_LIMIT_UPLOAD" "$@"; fi
restic --no-cache "$@"
if [ -n "\${CUBIK_KEEP:-}" ]; then
  restic --no-cache forget --host cubik --tag "$CUBIK_TAG" $CUBIK_KEEP --prune --quiet
fi
`;

/**
 * Backs up the Spaces of this machine, as the design asks: every machine backs
 * up its own folders, because it is the one that has the files.
 *
 * restic makes the backup, encrypted with a key only the person keeps, and
 * rclone carries it to the cloud. Both run in a container of their own that
 * lives for one backup and reads one Space, read-only. The Root never mounts
 * a folder of the person.
 */
@Injectable()
export class CloudBackupService implements OnModuleInit, OnModuleDestroy {
  /** How often the container is asked whether it finished. */
  pollMs = 2_000;

  private readonly logger = new Logger(CloudBackupService.name);
  private readonly image: string;
  private readonly network: string;
  private readonly inCourse = new Set<string>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly store: CloudStore,
    private readonly docker: DockerService,
    private readonly spaces: SpacesService,
    private readonly google: GoogleDriveClient,
    config: InitializerConfigService,
  ) {
    this.image = config.get('SPACE_IMAGE', { infer: true });
    this.network = config.get('SPACE_NETWORK', { infer: true });
  }

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.runDue(new Date()).catch((error: unknown) =>
        this.logger.warn(
          error instanceof Error ? error.message : String(error),
        ),
      );
    }, 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** The Spaces being backed up right now. */
  running(): string[] {
    return [...this.inCourse];
  }

  /**
   * The key the backups are encrypted with, created the first time it is
   * asked for. Whoever loses it loses the backups, so it is handed over to be
   * kept somewhere else, and it is never replaced once it exists.
   */
  async getRecoveryKey(): Promise<string> {
    const stored = this.store.get();

    if (stored.repository) return stored.repository.password;

    const password = randomBytes(24).toString('base64url');

    await this.store.save({ ...stored, repository: { password } });

    return password;
  }

  /**
   * Starts backing up one Space and returns at once: a backup can take hours.
   * Refuses when it could not even begin, so the reason is told right away.
   */
  async start(spaceId: string): Promise<void> {
    const plan = await this.plan(spaceId);

    void this.execute(spaceId, plan);
  }

  /** Backs up one Space and waits for it. How it went is kept either way. */
  async run(spaceId: string): Promise<BackupRun> {
    return this.execute(spaceId, await this.plan(spaceId));
  }

  /**
   * Backs up what the schedule says is due. A Space that failed waits for its
   * next turn like any other, so a provider that is down is not hammered.
   */
  async runDue(now: Date): Promise<void> {
    const { sync, runs } = this.store.get();

    if (!sync.enabled || sync.frequency === 'manual') return;

    const ids =
      sync.spaces.length > 0
        ? sync.spaces
        : (await this.spaces.list()).map((space) => space.id);

    for (const id of ids) {
      if (!isDue(sync, runs[id]?.startedAt ?? 0, now)) continue;

      await this.run(id).catch((error: unknown) =>
        this.logger.warn(
          `Backup of ${id} did not start: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  /** Everything a backup needs, checked before anything is started. */
  private async plan(
    spaceId: string,
  ): Promise<{ source: string; env: string[] }> {
    const stored = this.store.get();
    const { connection, repository } = stored;

    if (!connection) throw new CloudException('not_configured');
    if (!connection.refreshToken) throw new CloudException('not_authorized');
    if (!repository) throw new CloudException('recovery_key_missing');
    if (this.inCourse.has(spaceId)) throw new CloudException('backup_running');

    const source = await this.spaces.getMountSource(spaceId);
    // Asked for now, so a permission that is gone is noticed before starting.
    const accessToken = await this.google.refreshAccessToken(
      connection,
      connection.refreshToken,
    );

    return {
      source,
      env: [
        `RESTIC_REPOSITORY=rclone:gdrive:${connection.remoteFolder}`,
        `RESTIC_PASSWORD=${repository.password}`,
        'RCLONE_CONFIG_GDRIVE_TYPE=drive',
        // Only what Cubik itself uploads: rclone never sees the rest.
        'RCLONE_CONFIG_GDRIVE_SCOPE=drive.file',
        `RCLONE_CONFIG_GDRIVE_CLIENT_ID=${connection.clientId}`,
        `RCLONE_CONFIG_GDRIVE_CLIENT_SECRET=${connection.clientSecret}`,
        `RCLONE_CONFIG_GDRIVE_TOKEN=${JSON.stringify({
          access_token: accessToken,
          token_type: 'Bearer',
          refresh_token: connection.refreshToken,
          expiry: new Date(Date.now() + 50 * 60_000).toISOString(),
        })}`,
        'HOME=/tmp',
        'RCLONE_CONFIG=/tmp/rclone.conf',
        `CUBIK_TAG=space-${spaceId}`,
        ...limitsOf(stored.sync),
      ],
    };
  }

  private async execute(
    spaceId: string,
    plan: { source: string; env: string[] },
  ): Promise<BackupRun> {
    const name = `${CONTAINER_PREFIX}${spaceId}`;
    const startedAt = Date.now();
    let run: BackupRun;

    this.inCourse.add(spaceId);

    try {
      // What a backup that was cut left behind.
      await this.docker.removeContainer(name).catch(() => undefined);
      await this.docker.createContainer(name, this.containerSpec(plan));
      await this.docker.startContainer(name);

      const exitCode = await this.waitForExit(name);
      const log = await this.docker.readLogs(name).catch(() => '');

      run = readRun(startedAt, exitCode, log);
    } catch (error) {
      run = failed(
        startedAt,
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      await this.docker.removeContainer(name).catch(() => undefined);
      this.inCourse.delete(spaceId);
    }

    const stored = this.store.get();

    await this.store.save({
      ...stored,
      runs: { ...stored.runs, [spaceId]: run },
    });
    this.logger.log(
      `Backup of ${spaceId} ${run.ok ? 'finished' : `failed: ${run.message}`}`,
    );

    return run;
  }

  private async waitForExit(name: string): Promise<number> {
    const deadline = Date.now() + BACKUP_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const { State } = await this.docker.inspectContainer(name);

      if (!State.Running) return State.ExitCode;

      await new Promise((resolve) => setTimeout(resolve, this.pollMs));
    }

    throw new Error('The backup took too long and was stopped');
  }

  private containerSpec(plan: { source: string; env: string[] }): object {
    return {
      Image: this.image,
      Cmd: ['sh', '-c', BACKUP_SCRIPT],
      // Root with one capability: reading files whoever owns them. It cannot
      // write to the folder, which is mounted read-only anyway.
      User: '0:0',
      // A terminal makes Docker send the log as plain text instead of frames.
      Tty: true,
      Env: plan.env,
      Labels: { [LABEL_NETWORK]: this.network },
      Healthcheck: { Test: ['NONE'] },
      HostConfig: {
        Mounts: [
          {
            Type: 'bind',
            Source: plan.source,
            Target: '/space',
            ReadOnly: true,
          },
        ],
        // The network of the Spaces has no way out, and this has to reach
        // the cloud. Docker's own bridge does, and nothing listens in here.
        NetworkMode: 'bridge',
        ReadonlyRootfs: true,
        Tmpfs: { '/tmp': 'rw,mode=1777' },
        CapDrop: ['ALL'],
        CapAdd: ['DAC_READ_SEARCH'],
        SecurityOpt: ['no-new-privileges'],
      },
    };
  }
}

/** What the limits of the schedule mean to restic. All of them are numbers. */
function limitsOf(sync: StoredCloud['sync']): string[] {
  const { daily, weekly, monthly } = sync.retention;
  const keep = [
    daily > 0 ? `--keep-daily ${daily}` : '',
    weekly > 0 ? `--keep-weekly ${weekly}` : '',
    monthly > 0 ? `--keep-monthly ${monthly}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return [
    ...(sync.maxFileMegabytes === null
      ? []
      : [`CUBIK_MAX_FILE=${sync.maxFileMegabytes}M`]),
    ...(sync.uploadLimitKbps === null
      ? []
      : [`CUBIK_LIMIT_UPLOAD=${sync.uploadLimitKbps}`]),
    // Nothing to keep means nothing is ever thrown away.
    ...(keep ? [`CUBIK_KEEP=${keep}`] : []),
  ];
}

/** Whether a Space last backed up at `lastStartedAt` should be backed up now. */
export function isDue(
  sync: Pick<StoredCloud['sync'], 'frequency' | 'dailyAt'>,
  lastStartedAt: number,
  now: Date,
): boolean {
  if (sync.frequency === 'hourly') {
    return now.getTime() - lastStartedAt >= HOUR_MS;
  }
  if (sync.frequency === 'every6h') {
    return now.getTime() - lastStartedAt >= 6 * HOUR_MS;
  }
  if (sync.frequency !== 'daily') return false;

  // Once today's hour has come, and only if today's was not made yet.
  const [hours, minutes] = sync.dailyAt.split(':').map(Number);
  const todayAt = new Date(now);

  todayAt.setHours(hours, minutes, 0, 0);

  return now >= todayAt && lastStartedAt < todayAt.getTime();
}

/** Reads how it went from what restic printed. Its summary is one JSON line. */
function readRun(startedAt: number, exitCode: number, log: string): BackupRun {
  const lines = log
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines.toReversed()) {
    if (!line.startsWith('{')) continue;

    try {
      const summary = JSON.parse(line) as Record<string, unknown>;

      if (summary.message_type !== 'summary') continue;

      return {
        startedAt,
        finishedAt: Date.now(),
        ok: exitCode === 0,
        snapshotId:
          typeof summary.snapshot_id === 'string' ? summary.snapshot_id : null,
        filesNew:
          typeof summary.files_new === 'number' ? summary.files_new : null,
        bytesAdded:
          typeof summary.data_added === 'number' ? summary.data_added : null,
        message: exitCode === 0 ? null : (lines.at(-1) ?? null),
      };
    } catch {
      // Not the summary: a line that only looked like JSON.
    }
  }

  return failed(
    startedAt,
    lines.slice(-3).join(' ').slice(0, 500) ||
      `restic ended with code ${exitCode}`,
  );
}

function failed(startedAt: number, message: string): BackupRun {
  return {
    startedAt,
    finishedAt: Date.now(),
    ok: false,
    snapshotId: null,
    filesNew: null,
    bytesAdded: null,
    message,
  };
}
