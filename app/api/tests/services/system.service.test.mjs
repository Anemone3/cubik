import assert from 'node:assert/strict';
import test from 'node:test';

const systemModule =
  await import('../../dist/modules/system/system.service.js');
const normalizeTailscaleBackendState =
  systemModule.normalizeTailscaleBackendState ??
  systemModule.default.normalizeTailscaleBackendState;

test('SystemService normaliza los estados operativos de Tailscale', () => {
  assert.deepEqual(
    [
      'Running',
      'NeedsLogin',
      'NeedsMachineAuth',
      'NoState',
      'Starting',
      'Stopped',
      'UnexpectedState',
    ].map(normalizeTailscaleBackendState),
    [
      'connected',
      'needs_login',
      'needs_approval',
      'starting',
      'starting',
      'disconnected',
      'unavailable',
    ],
  );
});
