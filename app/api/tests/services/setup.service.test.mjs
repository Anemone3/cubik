import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];

const { createDatabase } = await import('../../dist/db/database.js').then(
  (module) => ({ createDatabase: pick(module, 'createDatabase') }),
);
const IdentityService = pick(
  await import('../../dist/modules/identity/identity.service.js'),
  'IdentityService',
);
const SetupService = pick(
  await import('../../dist/modules/setup/setup.service.js'),
  'SetupService',
);

const RootLinkStore = pick(
  await import('../../dist/modules/setup/root-link.store.js'),
  'RootLinkStore',
);

test('SetupService configura el cubículo una sola vez y lo persiste', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'cubik-setup-'));
  const identityPath = join(scratch, 'identity.json');
  const database = createDatabase({
    databasePath: join(scratch, 'root.sqlite'),
    migrationsFolder: join(import.meta.dirname, '../../drizzle'),
  });

  try {
    const identity = await IdentityService.initialize(identityPath);
    const setup = new SetupService(
      database,
      identity,
      await RootLinkStore.initialize(join(scratch, 'root-link.json')),
    );
    const { cubicleId, serverId } = identity.getIdentity();

    assert.deepEqual(setup.getState(), {
      configuration: 'pending',
      role: null,
      cubicleName: 'Mi Cubículo',
      ownerName: null,
    });

    const configured = await setup.configure({
      cubicleName: 'Casa',
      ownerName: 'Ana',
    });

    assert.deepEqual(configured, {
      configuration: 'ready',
      role: 'root',
      cubicleName: 'Casa',
      ownerName: 'Ana',
    });

    // The name reaches the disk and the ids devices rely on are untouched.
    assert.deepEqual(JSON.parse(readFileSync(identityPath, 'utf8')), {
      version: 1,
      cubicleId,
      serverId,
      name: 'Casa',
    });
    assert.equal(
      (await IdentityService.initialize(identityPath)).getIdentity().name,
      'Casa',
    );

    // A second claim is refused and changes nothing.
    await assert.rejects(
      setup.configure({ cubicleName: 'Otra', ownerName: 'Intruso' }),
      { name: 'ConflictException' },
    );
    assert.equal(setup.getState().cubicleName, 'Casa');
    assert.equal(setup.getState().ownerName, 'Ana');
  } finally {
    database.$client.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
