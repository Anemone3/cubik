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

test('SetupService cambia los nombres de un cubículo ya configurado', async () => {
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
    const names = { cubicleName: 'Oficina', ownerName: 'Ana María' };

    // Without an owner there is nothing to rename: that is what configuring is.
    await assert.rejects(setup.rename(names), { name: 'ConflictException' });
    assert.equal(setup.getState().configuration, 'pending');

    await setup.configure({ cubicleName: 'Casa', ownerName: 'Ana' });

    const { cubicleId, serverId } = identity.getIdentity();
    const ownerId = setup.getOwnerId();

    assert.deepEqual(await setup.rename(names), {
      configuration: 'ready',
      role: 'root',
      ...names,
    });

    // Same cubicle and same owner under new names: devices and files keep
    // pointing at the ids.
    assert.deepEqual(JSON.parse(readFileSync(identityPath, 'utf8')), {
      version: 1,
      cubicleId,
      serverId,
      name: 'Oficina',
    });
    assert.equal(setup.getOwnerId(), ownerId);
  } finally {
    database.$client.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('Un equipo unido a otro Root no cambia el nombre del cubículo', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'cubik-setup-'));
  const database = createDatabase({
    databasePath: join(scratch, 'root.sqlite'),
    migrationsFolder: join(import.meta.dirname, '../../drizzle'),
  });

  try {
    const identity = await IdentityService.initialize(
      join(scratch, 'identity.json'),
    );
    const rootLink = await RootLinkStore.initialize(
      join(scratch, 'root-link.json'),
    );

    await rootLink.save({
      version: 1,
      apiUrl: 'https://cubik-root.example.ts.net/api',
      cubicleId: '2f1c6c0e-6f0b-4c6e-9a55-0d3f6a1b2c3d',
      cubicleName: 'Casa',
      rootId: '7a9d2b4c-1e3f-4a5b-8c7d-9e0f1a2b3c4d',
      deviceId: '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
      deviceName: 'Laptop',
      joinedAt: Date.now(),
    });

    const setup = new SetupService(database, identity, rootLink);

    await assert.rejects(
      setup.rename({ cubicleName: 'Otra', ownerName: 'Intruso' }),
      { name: 'ConflictException' },
    );
    assert.equal(setup.getState().cubicleName, 'Casa');
  } finally {
    database.$client.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
