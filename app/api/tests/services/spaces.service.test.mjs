import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { DockerError } from '../../dist/modules/spaces/docker/docker.service.js';

const serviceModule =
  await import('../../dist/modules/spaces/spaces.service.js');
const SpacesService =
  serviceModule.SpacesService ?? serviceModule.default.SpacesService;

const SETTINGS = {
  SPACE_IMAGE: 'cubik-root:test',
  SPACE_NETWORK: 'cubik-test',
  CUBIK_HOST_OS: 'linux',
  SPACE_ALLOWED_ROOTS: '/home',
  CUBIK_HOST_HOME: '/home/ana',
  SPACE_WINDOWS_DISKS_ROOT: '/run/desktop/mnt/host',
};

/** Keeps containers in memory and answers the way Docker does about them. */
function createFakeDocker() {
  const containers = new Map();
  const docker = {
    containers,
    /** Set to make the next `createContainer` fail, once. */
    failNextCreate: false,
    async isAvailable() {
      return true;
    },
    async createContainer(name, spec) {
      if (docker.failNextCreate) {
        docker.failNextCreate = false;
        throw new Error('Docker went away');
      }
      assert.equal(containers.has(name), false, 'the name must be free');
      containers.set(name, { spec, running: false });
    },
    async startContainer(name) {
      containers.get(name).running = true;
    },
    async removeContainer(name) {
      containers.delete(name);
    },
    async listContainerNames() {
      return [...containers.keys()];
    },
    async inspectContainer(name) {
      const { spec, running } = containers.get(name);

      return {
        State: { Running: running, ExitCode: 0 },
        Config: { Env: spec.Env, Labels: spec.Labels },
        HostConfig: { Mounts: spec.HostConfig.Mounts },
        NetworkSettings: { Networks: {} },
      };
    },
  };

  return docker;
}

const dataDirs = [];

after(() => {
  for (const dir of dataDirs) rmSync(dir, { recursive: true, force: true });
});

/** A Root with a data folder of its own, unless `settings` names one. */
function createService(settings = SETTINGS, docker = createFakeDocker()) {
  const all = { DATA_DIR: null, ...settings };

  if (all.DATA_DIR === null) {
    all.DATA_DIR = mkdtempSync(join(tmpdir(), 'cubik-spaces-'));
    dataDirs.push(all.DATA_DIR);
  }

  const config = {
    get(key) {
      if (key in all) return all[key];
      throw new Error(`Unexpected configuration key: ${key}`);
    },
  };
  const setup = { getState: () => ({ configuration: 'ready' }) };

  return {
    docker,
    dataDir: all.DATA_DIR,
    spaces: new SpacesService(config, docker, setup),
  };
}

const envOf = (container, key) =>
  container.spec.Env.find((entry) => entry.startsWith(`${key}=`)).slice(
    key.length + 1,
  );

const CHANGES = {
  name: 'Fotos',
  allowedKinds: ['images'],
  maxBytes: 5_000_000,
  maxFiles: null,
  maxFileBytes: 40_000,
};

const WINDOWS = {
  ...SETTINGS,
  CUBIK_HOST_OS: 'windows',
  CUBIK_HOST_HOME: 'C:\\Users\\Ana',
  SPACE_WINDOWS_DISKS_ROOT: '/host_mnt',
  SPACE_ALLOWED_ROOTS: '/host_mnt/c/Users/Ana',
};
const INPUT = {
  ...CHANGES,
  path: 'C:\\Users\\Ana\\Fotos\\2026',
  createFolder: true,
};
const desktopError = () =>
  new DockerError(
    500,
    `the path "${INPUT.path}" is not shared from the host; add it in Settings > Resources > File Sharing`,
  );

test('Windows solo crea carpetas tras confirmación y monta el destino al terminar', async () => {
  const { docker, spaces } = createService(WINDOWS);
  const create = docker.createContainer;
  const start = docker.startContainer;
  const base = '/host_mnt/c/Users/Ana';
  let created = false;
  docker.createContainer = async (name, spec) => {
    const mount = spec.HostConfig.Mounts[0];
    if (!created && mount.Source !== base) throw desktopError();
    if (!created) {
      assert.equal(mount.Target, '/base');
      assert.ok(spec.Env.includes('SPACE_CREATE_PATH=Fotos/2026'));
    }
    await create(name, spec);
  };
  docker.startContainer = async (name) => {
    if (docker.containers.get(name).spec.HostConfig.NetworkMode === 'none') {
      created = true; // The helper exits immediately.
      return;
    }
    await start(name);
  };

  await assert.rejects(spaces.create({ ...INPUT, createFolder: false }), {
    code: 'folder_unavailable',
  });
  assert.equal(created, false);
  const space = await spaces.create(INPUT);
  const container = docker.containers.get(`cubik-space-${space.id}`);
  assert.equal(docker.containers.size, 1);
  assert.equal(container.running, true);
  assert.equal(
    container.spec.HostConfig.Mounts[0].Source,
    `${base}/Fotos/2026`,
  );
  assert.equal(envOf(container, 'SPACE_FOLDER_CREATED'), '1');
});

test('Una ruta no compartida no hace que Cubik monte fuera de las raíces permitidas', async () => {
  const { docker, spaces } = createService(WINDOWS);
  const attempts = [];
  docker.createContainer = async (_, spec) => {
    attempts.push(spec.HostConfig.Mounts[0].Source);
    throw desktopError();
  };
  await assert.rejects(spaces.create(INPUT), { code: 'folder_not_allowed' });
  assert.deepEqual(attempts, [
    '/host_mnt/c/Users/Ana/Fotos/2026',
    '/host_mnt/c/Users/Ana/Fotos',
    '/host_mnt/c/Users/Ana',
  ]);
});

test('Una denegación explícita del proxy no inicia el creador de carpetas', async () => {
  const { docker, spaces } = createService(WINDOWS);
  let attempts = 0;
  docker.createContainer = async () => {
    attempts++;
    throw new DockerError(403, desktopError().message);
  };
  await assert.rejects(spaces.create(INPUT), { code: 'folder_not_allowed' });
  assert.equal(attempts, 1);
});

test('Si el montaje sigue bloqueado, no se vuelve a ofrecer crear la carpeta', async () => {
  const { docker, spaces } = createService(WINDOWS);
  const create = docker.createContainer;
  let attempts = 0;
  docker.createContainer = async (name, spec) => {
    if (spec.HostConfig.Mounts[0].Target === '/space') {
      attempts++;
      throw desktopError();
    }
    await create(name, spec);
  };
  docker.startContainer = async () => {}; // The helper exits successfully.
  await assert.rejects(spaces.create(INPUT), { code: 'folder_not_allowed' });
  assert.equal(attempts, 2);
  assert.equal(docker.containers.size, 0);
});

test('Editar un espacio cambia nombre, tipos y límites, y nada más', async () => {
  const { docker, spaces } = createService();
  const created = await spaces.create({
    name: 'Mis archivos',
    path: '/home/ana/Cubik',
    allowedKinds: [],
    maxBytes: null,
    maxFiles: 100,
    maxFileBytes: null,
    createFolder: false,
  });
  const name = `cubik-space-${created.id}`;
  const before = docker.containers.get(name);

  const updated = await spaces.update(created.id, CHANGES);

  assert.deepEqual(updated, {
    ...CHANGES,
    id: created.id,
    path: '/home/ana/Cubik',
    createdAt: created.createdAt,
    state: 'starting',
    usage: null,
  });

  // A new container under the same name, running, over the same folder and
  // with the same secret: the Root keeps talking to it as before.
  const after = docker.containers.get(name);

  assert.notEqual(after, before);
  assert.equal(after.running, true);
  assert.equal(envOf(after, 'SPACE_NAME'), 'Fotos');
  assert.equal(envOf(after, 'SPACE_TOKEN'), envOf(before, 'SPACE_TOKEN'));
  assert.deepEqual(after.spec.HostConfig.Mounts, before.spec.HostConfig.Mounts);

  // The list reads the change back from the container itself.
  const [listed, ...others] = await spaces.list();

  assert.deepEqual(others, []);
  assert.equal(listed.name, 'Fotos');
  assert.deepEqual(listed.allowedKinds, ['images']);
  assert.equal(listed.maxBytes, 5_000_000);
  assert.equal(listed.maxFiles, null);
  assert.equal(listed.maxFileBytes, 40_000);

  await assert.rejects(spaces.update('000000000000', CHANGES), {
    code: 'space_not_found',
  });
});

test('Si editar falla a medias, el espacio queda como estaba', async () => {
  const { docker, spaces } = createService();
  const created = await spaces.create({
    name: 'Mis archivos',
    path: '/home/ana/Cubik',
    allowedKinds: ['documents'],
    maxBytes: null,
    maxFiles: 100,
    maxFileBytes: null,
    createFolder: false,
  });
  const name = `cubik-space-${created.id}`;
  const token = envOf(docker.containers.get(name), 'SPACE_TOKEN');

  docker.failNextCreate = true;

  await assert.rejects(spaces.update(created.id, CHANGES), {
    code: 'docker_failed',
  });

  const [restored] = await spaces.list();
  const container = docker.containers.get(name);

  assert.equal(restored.name, 'Mis archivos');
  assert.deepEqual(restored.allowedKinds, ['documents']);
  assert.equal(restored.maxFiles, 100);
  assert.equal(restored.maxBytes, null);
  assert.equal(container.running, true);
  assert.equal(envOf(container, 'SPACE_TOKEN'), token);
});

const agentBuildModule =
  await import('../../dist/modules/spaces/agent-build.js');
const readAgentBuild =
  agentBuildModule.readAgentBuild ?? agentBuildModule.default.readAgentBuild;

const LABEL_AGENT = 'dev.cubik.space.agent';

/** A Space container as an older Cubik left it: same Space, another agent. */
function addOldSpace(docker, template, id, { running, agent }) {
  const spec = structuredClone(template.spec);

  spec.Env = spec.Env.map((entry) =>
    entry.startsWith('SPACE_TOKEN=') ? `SPACE_TOKEN=token-${id}` : entry,
  );
  spec.HostConfig.Mounts = [
    { Type: 'bind', Source: `/home/ana/${id}`, Target: '/space' },
  ];
  if (agent === undefined) delete spec.Labels[LABEL_AGENT];
  else spec.Labels[LABEL_AGENT] = agent;

  docker.containers.set(`cubik-space-${id}`, { spec, running });

  return docker.containers.get(`cubik-space-${id}`);
}

test('Al arrancar, un espacio hecho para otro agente se rehace con el actual y los demás no se tocan', async () => {
  const { docker, spaces } = createService();
  const current = await readAgentBuild();
  const created = await spaces.create({
    name: 'Mis archivos',
    path: '/home/ana/Cubik',
    allowedKinds: [],
    maxBytes: null,
    maxFiles: null,
    maxFileBytes: null,
    createFolder: false,
  });
  const upToDate = docker.containers.get(`cubik-space-${created.id}`);

  // What this Cubik creates says which agent it runs.
  assert.equal(upToDate.spec.Labels[LABEL_AGENT], current);

  // From before the label existed, running; and from another build, stopped.
  const before = addOldSpace(docker, upToDate, 'aaaaaaaaaaaa', {
    running: true,
  });
  const other = addOldSpace(docker, upToDate, 'bbbbbbbbbbbb', {
    running: false,
    agent: 'f'.repeat(64),
  });

  await spaces.startSpaces();

  // Up to date and running: the very same container.
  assert.equal(docker.containers.get(`cubik-space-${created.id}`), upToDate);

  for (const [id, old] of [
    ['aaaaaaaaaaaa', before],
    ['bbbbbbbbbbbb', other],
  ]) {
    const rebuilt = docker.containers.get(`cubik-space-${id}`);

    assert.notEqual(rebuilt, old, id);
    assert.equal(rebuilt.running, true, id);
    assert.equal(rebuilt.spec.Labels[LABEL_AGENT], current, id);
    assert.equal(rebuilt.spec.Image, SETTINGS.SPACE_IMAGE, id);
    // Same Space: its settings, its folder and its secret stay.
    assert.equal(
      rebuilt.spec.Labels['dev.cubik.space.config'],
      old.spec.Labels['dev.cubik.space.config'],
      id,
    );
    assert.deepEqual(
      rebuilt.spec.HostConfig.Mounts,
      old.spec.HostConfig.Mounts,
    );
    assert.equal(envOf(rebuilt, 'SPACE_TOKEN'), `token-${id}`);
  }

  // A second start finds nothing to do.
  const settled = new Map(docker.containers);

  await spaces.startSpaces();
  for (const [name, container] of settled) {
    assert.equal(docker.containers.get(name), container, name);
  }
});

test('Sin poder leer el agente, los espacios se arrancan como están y no se rehacen', async () => {
  const { docker, spaces } = createService();

  spaces.agentEntry = '/nonexistent/space/main.js';

  const created = await spaces.create({
    name: 'Mis archivos',
    path: '/home/ana/Cubik',
    allowedKinds: [],
    maxBytes: null,
    maxFiles: null,
    maxFileBytes: null,
    createFolder: false,
  });
  const running = docker.containers.get(`cubik-space-${created.id}`);

  // Nothing to say about its agent, so it says nothing.
  assert.equal(running.spec.Labels[LABEL_AGENT], undefined);

  const stopped = addOldSpace(docker, running, 'cccccccccccc', {
    running: false,
    agent: 'f'.repeat(64),
  });

  await spaces.startSpaces();

  assert.equal(docker.containers.get(`cubik-space-${created.id}`), running);
  assert.equal(docker.containers.get('cubik-space-cccccccccccc'), stopped);
  assert.equal(stopped.running, true);
});

test('La huella del agente cambia con su código y solo con él', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } =
    await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const base = mkdtempSync(join(tmpdir(), 'cubik-agent-build-'));
  const entry = join(base, 'space', 'main.js');

  try {
    mkdirSync(join(base, 'space'));
    mkdirSync(join(base, 'modules', 'uploads'), { recursive: true });
    writeFileSync(
      entry,
      'const a = require("./incoming");\nconst fs = require("node:fs");\n',
    );
    writeFileSync(
      join(base, 'space', 'incoming.js'),
      'const n = require("../modules/uploads/file-name");\n',
    );
    writeFileSync(join(base, 'modules', 'uploads', 'file-name.js'), 'one');
    writeFileSync(join(base, 'modules', 'root-only.js'), 'root');

    const first = await readAgentBuild(entry);

    assert.match(first, /^[a-f0-9]{64}$/);
    assert.equal(await readAgentBuild(entry), first);

    // Code only the Root runs does not count.
    writeFileSync(join(base, 'modules', 'root-only.js'), 'changed');
    assert.equal(await readAgentBuild(entry), first);

    // A file the agent loads, even two steps away, does.
    writeFileSync(join(base, 'modules', 'uploads', 'file-name.js'), 'two');
    assert.notEqual(await readAgentBuild(entry), first);

    // A file it loads that is missing is not a fingerprint at all.
    rmSync(join(base, 'space', 'incoming.js'));
    await assert.rejects(readAgentBuild(entry), /incoming/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }

  // The real agent, as this build ships it.
  assert.match(await readAgentBuild(), /^[a-f0-9]{64}$/);
});

const SPACE = {
  name: 'Mis archivos',
  path: '/home/ana/Cubik',
  allowedKinds: [],
  maxBytes: null,
  maxFiles: null,
  maxFileBytes: null,
  createFolder: false,
};

/** Docker refuses every container from now on, until `restore` is called. */
function breakCreate(docker) {
  const create = docker.createContainer;

  docker.createContainer = async () => {
    throw new Error('Docker went away');
  };

  return () => {
    docker.createContainer = create;
  };
}

test('Un espacio que no se pudo rehacer ni devolver vuelve en el siguiente arranque', async () => {
  const { docker, dataDir, spaces } = createService();
  const note = join(dataDir, 'space-rebuilds.json');
  const current = await readAgentBuild();
  const created = await spaces.create(SPACE);
  const old = addOldSpace(
    docker,
    docker.containers.get(`cubik-space-${created.id}`),
    'aaaaaaaaaaaa',
    { running: true },
  );
  const restore = breakCreate(docker);

  // Neither the new container nor the old one can be made: the Space is
  // without a container, and what it is exists only in the note.
  await spaces.startSpaces();
  assert.equal(docker.containers.has('cubik-space-aaaaaaaaaaaa'), false);
  assert.equal(statSync(note).mode & 0o777, 0o600);

  // Docker still down on another start: the note stays.
  await createService({ ...SETTINGS, DATA_DIR: dataDir }, docker)
    .spaces.startSpaces()
    .catch(() => undefined);
  assert.equal(docker.containers.has('cubik-space-aaaaaaaaaaaa'), false);
  assert.equal(existsSync(note), true);

  restore();

  // A Root that starts later, with nothing in memory, makes it again.
  await createService(
    { ...SETTINGS, DATA_DIR: dataDir },
    docker,
  ).spaces.startSpaces();

  const back = docker.containers.get('cubik-space-aaaaaaaaaaaa');

  assert.equal(back.running, true);
  assert.equal(back.spec.Labels[LABEL_AGENT], current);
  assert.equal(
    back.spec.Labels['dev.cubik.space.config'],
    old.spec.Labels['dev.cubik.space.config'],
  );
  assert.deepEqual(back.spec.HostConfig.Mounts, old.spec.HostConfig.Mounts);
  assert.equal(envOf(back, 'SPACE_TOKEN'), 'token-aaaaaaaaaaaa');
  // Done with: the note goes, and the Space that was fine was never touched.
  assert.equal(existsSync(note), false);
  assert.equal(docker.containers.size, 2);
});

test('Un cambio que falla del todo deja el espacio anotado, y uno que se devuelve no', async () => {
  const { docker, dataDir, spaces } = createService();
  const note = join(dataDir, 'space-rebuilds.json');
  const created = await spaces.create(SPACE);
  const name = `cubik-space-${created.id}`;
  const token = envOf(docker.containers.get(name), 'SPACE_TOKEN');

  // The change fails and the Space is put back: nothing is left to finish.
  docker.failNextCreate = true;
  await assert.rejects(spaces.update(created.id, CHANGES));
  assert.equal(docker.containers.get(name).running, true);
  assert.equal(existsSync(note), false);

  // The change fails and so does putting it back.
  const restore = breakCreate(docker);

  await assert.rejects(spaces.update(created.id, CHANGES));
  assert.equal(docker.containers.has(name), false);
  restore();

  await createService(
    { ...SETTINGS, DATA_DIR: dataDir },
    docker,
  ).spaces.startSpaces();

  const [space] = await spaces.list();

  // As it was before the change, not as the change wanted it.
  assert.equal(space.id, created.id);
  assert.equal(space.name, SPACE.name);
  assert.equal(envOf(docker.containers.get(name), 'SPACE_TOKEN'), token);
  assert.equal(existsSync(note), false);
});

test('Un espacio anotado no vuelve sobre una carpeta que ya tiene otro espacio', async () => {
  const { docker, dataDir, spaces } = createService();
  const note = join(dataDir, 'space-rebuilds.json');
  const created = await spaces.create(SPACE);
  const name = `cubik-space-${created.id}`;
  const restore = breakCreate(docker);

  await assert.rejects(spaces.update(created.id, CHANGES));
  restore();
  assert.equal(existsSync(note), true);

  // The person made the Space again over the same folder meanwhile.
  const again = await spaces.create(SPACE);

  await createService(
    { ...SETTINGS, DATA_DIR: dataDir },
    docker,
  ).spaces.startSpaces();

  assert.equal(docker.containers.has(name), false);
  assert.deepEqual([...docker.containers.keys()], [`cubik-space-${again.id}`]);
  assert.equal(existsSync(note), false);
});
