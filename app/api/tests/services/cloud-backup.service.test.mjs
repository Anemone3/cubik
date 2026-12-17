import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/modules/cloud/${path}`), name);

const CloudStore = await load('cloud.store.js', 'CloudStore');
const CloudBackupService = await load(
  'cloud-backup.service.js',
  'CloudBackupService',
);
const isDue = await load('cloud-backup.service.js', 'isDue');
const BACKUP_SCRIPT = await load('cloud-backup.service.js', 'BACKUP_SCRIPT');

const SPACE = 'a25aaa321ffe';
const SUMMARY = {
  message_type: 'summary',
  files_new: 3,
  data_added: 2048,
  snapshot_id: '40dc1520',
};
const CONNECTION = {
  provider: 'google-drive',
  clientId: 'client-1',
  clientSecret: 'secret-1',
  remoteFolder: 'Cubik',
  refreshToken: 'refresh-1',
};

const problemOf = async (action) => {
  try {
    await action();
    return null;
  } catch (error) {
    return error.code ?? error;
  }
};

/** Docker as the backup sees it: containers that end with what `docker` says. */
function createDocker() {
  const docker = {
    created: [],
    removed: [],
    exitCode: 0,
    log: `${JSON.stringify(SUMMARY)}\n`,
    async createContainer(name, spec) {
      docker.created.push({ name, spec });
    },
    async startContainer() {},
    async inspectContainer() {
      return { State: { Running: false, ExitCode: docker.exitCode } };
    },
    async readLogs() {
      return docker.log;
    },
    async removeContainer(name) {
      docker.removed.push(name);
    },
  };

  return docker;
}

async function createBackup(folder) {
  const store = await CloudStore.initialize(join(folder, 'cloud.json'));
  const docker = createDocker();
  const spaces = {
    list: async () => [{ id: SPACE }],
    getMountSource: async (id) => {
      assert.equal(id, SPACE);
      return '/home/ana/Cubik';
    },
  };
  const google = { refreshAccessToken: async () => 'access-1' };
  const config = {
    get: (key) =>
      ({ SPACE_IMAGE: 'cubik-root:test', SPACE_NETWORK: 'net' })[key],
  };
  const backup = new CloudBackupService(store, docker, spaces, google, config);

  backup.pollMs = 1;

  return { backup, store, docker };
}

test('Cada espacio se respalda cifrado, en un contenedor que solo puede leerlo', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cubik-backup-'));
  const { backup, store, docker } = await createBackup(folder);

  try {
    // Nothing starts without a provider, its permission and the key.
    assert.equal(await problemOf(() => backup.run(SPACE)), 'not_configured');
    await store.save({
      ...store.get(),
      connection: { ...CONNECTION, refreshToken: undefined },
    });
    assert.equal(await problemOf(() => backup.run(SPACE)), 'not_authorized');
    await store.save({ ...store.get(), connection: CONNECTION });
    assert.equal(
      await problemOf(() => backup.run(SPACE)),
      'recovery_key_missing',
    );
    assert.deepEqual(docker.created, []);

    // The key is made once and stays the same: changing it would lock the
    // backups that already exist.
    const key = await backup.getRecoveryKey();

    assert.ok(key.length >= 32);
    assert.equal(await backup.getRecoveryKey(), key);

    await store.save({
      ...store.get(),
      sync: {
        ...store.get().sync,
        maxFileMegabytes: 500,
        uploadLimitKbps: 2000,
      },
    });

    const run = await backup.run(SPACE);

    assert.equal(run.ok, true);
    assert.equal(run.snapshotId, '40dc1520');
    assert.equal(run.filesNew, 3);
    assert.equal(run.bytesAdded, 2048);
    assert.deepEqual(store.get().runs[SPACE], run);
    assert.deepEqual(backup.running(), []);

    const [{ name, spec }] = docker.created;
    const env = Object.fromEntries(
      spec.Env.map((entry) => [
        entry.slice(0, entry.indexOf('=')),
        entry.slice(entry.indexOf('=') + 1),
      ]),
    );

    assert.equal(name, `cubik-backup-${SPACE}`);
    assert.equal(docker.removed.at(-1), name);
    // The folder is read, never written, and nothing else of the disk is seen.
    assert.deepEqual(spec.HostConfig.Mounts, [
      {
        Type: 'bind',
        Source: '/home/ana/Cubik',
        Target: '/space',
        ReadOnly: true,
      },
    ]);
    assert.equal(spec.HostConfig.ReadonlyRootfs, true);
    assert.deepEqual(spec.HostConfig.CapDrop, ['ALL']);
    assert.deepEqual(spec.HostConfig.CapAdd, ['DAC_READ_SEARCH']);
    // What a person typed travels as data. The command is always the same.
    assert.deepEqual(spec.Cmd, ['sh', '-c', BACKUP_SCRIPT]);
    assert.equal(JSON.stringify(spec.Cmd).includes('secret-1'), false);
    assert.equal(env.RESTIC_REPOSITORY, 'rclone:gdrive:Cubik');
    assert.equal(env.RESTIC_PASSWORD, key);
    assert.equal(env.RCLONE_CONFIG_GDRIVE_SCOPE, 'drive.file');
    assert.equal(
      JSON.parse(env.RCLONE_CONFIG_GDRIVE_TOKEN).refresh_token,
      'refresh-1',
    );
    assert.equal(env.CUBIK_TAG, `space-${SPACE}`);
    assert.equal(env.CUBIK_MAX_FILE, '500M');
    assert.equal(env.CUBIK_LIMIT_UPLOAD, '2000');
    assert.equal(
      env.CUBIK_KEEP,
      '--keep-daily 7 --keep-weekly 4 --keep-monthly 6',
    );

    // A backup that fails is kept as such, with what restic said.
    docker.exitCode = 1;
    docker.log = 'Fatal: unable to open repository: quota exceeded\n';

    const broken = await backup.run(SPACE);

    assert.equal(broken.ok, false);
    assert.match(broken.message, /quota exceeded/);
    assert.equal(store.get().runs[SPACE].ok, false);

    // The schedule: nothing while it is off or manual, then what is due.
    docker.exitCode = 0;
    docker.log = `${JSON.stringify(SUMMARY)}\n`;
    docker.created.length = 0;

    const later = new Date(Date.now() + 2 * 3_600_000);

    await backup.runDue(later);
    assert.equal(docker.created.length, 0);
    await store.save({
      ...store.get(),
      sync: { ...store.get().sync, enabled: true, frequency: 'hourly' },
    });
    await backup.runDue(later);
    assert.equal(docker.created.length, 1);
    await backup.runDue(new Date());
    assert.equal(docker.created.length, 1, 'backed up a moment ago');
  } finally {
    backup.onModuleDestroy();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('El horario dice cuándo toca respaldar', () => {
  const at = (text) => new Date(`2026-12-16T${text}:00`);
  const daily = { frequency: 'daily', dailyAt: '03:00' };

  assert.equal(
    isDue({ frequency: 'manual', dailyAt: '03:00' }, 0, at('12:00')),
    false,
  );
  assert.equal(
    isDue(
      { ...daily, frequency: 'hourly' },
      at('11:30').getTime(),
      at('12:00'),
    ),
    false,
  );
  assert.equal(
    isDue(
      { ...daily, frequency: 'hourly' },
      at('10:59').getTime(),
      at('12:00'),
    ),
    true,
  );
  assert.equal(
    isDue(
      { ...daily, frequency: 'every6h' },
      at('07:00').getTime(),
      at('12:00'),
    ),
    false,
  );

  // Daily: not before its hour, once after it, and not twice in a day.
  assert.equal(isDue(daily, 0, at('02:59')), false);
  assert.equal(isDue(daily, 0, at('03:00')), true);
  assert.equal(isDue(daily, at('03:01').getTime(), at('23:00')), false);
  // A machine that was off at 03:00 backs up when it comes back.
  assert.equal(
    isDue(daily, new Date('2026-12-15T03:01:00').getTime(), at('09:00')),
    true,
  );
});
