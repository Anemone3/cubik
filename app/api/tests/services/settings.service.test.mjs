import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { Logger } from '@nestjs/common';

const pick = (module, name) => module[name] ?? module.default[name];

const SettingsStore = pick(
  await import('../../dist/modules/settings/settings.store.js'),
  'SettingsStore',
);
const settingsModule =
  await import('../../dist/modules/settings/settings.service.js');
const SettingsService = pick(settingsModule, 'SettingsService');
const updateSettingsSchema = pick(settingsModule, 'updateSettingsSchema');

// What the environment says. The dashboard's choice goes on top of it.
const config = { get: () => 'info' };

test('El nivel de registro elegido en la web gana al del entorno y se conserva', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'cubik-settings-'));
  const path = join(scratch, 'settings.json');

  try {
    const service = new SettingsService(
      config,
      await SettingsStore.initialize(path),
    );

    assert.equal(service.get().logLevel, 'info');

    const updated = await service.update({ logLevel: 'debug' });

    assert.equal(updated.logLevel, 'debug');
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
      version: 1,
      logLevel: 'debug',
    });
    // Applied right away, without starting anything again.
    assert.equal(Logger.isLevelEnabled('debug'), true);
    assert.equal(Logger.isLevelEnabled('verbose'), false);

    await service.update({ logLevel: 'error' });
    assert.equal(Logger.isLevelEnabled('warn'), false);

    // A Root that starts again reads what was chosen.
    const restarted = new SettingsService(
      config,
      await SettingsStore.initialize(path),
    );

    assert.equal(restarted.get().logLevel, 'error');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('Solo se aceptan niveles de registro conocidos', () => {
  assert.equal(
    updateSettingsSchema.safeParse({ logLevel: 'warn' }).success,
    true,
  );
  assert.equal(
    updateSettingsSchema.safeParse({ logLevel: 'todo' }).success,
    false,
  );
  assert.equal(updateSettingsSchema.safeParse({}).success, false);
});

test('Un archivo de ajustes dañado no se ignora en silencio', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'cubik-settings-'));
  const path = join(scratch, 'settings.json');

  try {
    writeFileSync(path, '{"version":1,"logLevel":"ruidoso"}');

    await assert.rejects(
      SettingsStore.initialize(path),
      /Invalid settings file/,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
