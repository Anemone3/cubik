import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const tailscaleModule =
  await import('../../dist/modules/network/tailscale/tailscale.service.js');
const TailscaleService =
  tailscaleModule.TailscaleService ?? tailscaleModule.default.TailscaleService;

/** Runs `run` against a TailscaleService wired to a fake LocalAPI socket. */
async function withLocalApi(status, run) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'cubik-tailscale-')));
  const socketPath = join(scratch, 'tailscaled.sock');
  const server = createServer((request, response) => {
    assert.equal(request.url, '/localapi/v0/status?peers=false');
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(status));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });

  try {
    const config = {
      get(name) {
        if (name === 'TAILSCALE_SOCKET') return socketPath;
        if (name === 'TAILSCALE_TIMEOUT_MS') return 500;
        throw new Error(`Unexpected configuration key: ${name}`);
      },
    };

    await run(new TailscaleService(config));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    rmSync(scratch, { recursive: true, force: true });
  }
}

test('TailscaleService consulta LocalAPI y construye una URL segura', async () => {
  await withLocalApi(
    {
      BackendState: 'Running',
      Self: { DNSName: 'Cubik-Root.Example.Ts.Net.' },
    },
    async (service) => {
      assert.equal((await service.getStatus()).BackendState, 'Running');
      assert.equal(
        await service.getBaseUrl(),
        'https://cubik-root.example.ts.net/',
      );
    },
  );
});

test('TailscaleService entrega la URL de login solo mientras falta iniciar sesión', async () => {
  const loginUrl = 'https://login.tailscale.com/a/abc123';

  await withLocalApi(
    { BackendState: 'NeedsLogin', AuthURL: loginUrl },
    async (service) => assert.equal(await service.getLoginUrl(), loginUrl),
  );

  await withLocalApi({ BackendState: 'NeedsLogin' }, async (service) =>
    assert.equal(await service.getLoginUrl(), null),
  );

  // A stale URL left over after login must not be offered again.
  await withLocalApi(
    { BackendState: 'Running', AuthURL: loginUrl },
    async (service) => assert.equal(await service.getLoginUrl(), null),
  );

  await withLocalApi(
    { BackendState: 'NeedsLogin', AuthURL: 'http://insecure.example/a/abc' },
    async (service) => assert.equal(await service.getLoginUrl(), null),
  );
});
