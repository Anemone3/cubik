import assert from 'node:assert/strict';
import test from 'node:test';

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

function createService() {
  const docker = createFakeDocker();
  const config = {
    get(key) {
      if (key in SETTINGS) return SETTINGS[key];
      throw new Error(`Unexpected configuration key: ${key}`);
    },
  };
  const setup = { getState: () => ({ configuration: 'ready' }) };

  return { docker, spaces: new SpacesService(config, docker, setup) };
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
