import assert from 'node:assert/strict';
import test from 'node:test';

const callerModule =
  await import('../../dist/modules/network/caller.service.js');
const CallerService =
  callerModule.CallerService ?? callerModule.default.CallerService;

const createService = (gatewayHost) =>
  new CallerService({
    get(key) {
      if (key === 'TRUSTED_GATEWAY_HOST') return gatewayHost;
      throw new Error(`Unexpected configuration key: ${key}`);
    },
  });

// What Tailscale Serve and the gateway add to a request that came through them.
const SERVE_HEADERS = {
  'x-cubik-entry': 'tailnet',
  'x-forwarded-for': '100.64.0.3',
  'tailscale-user-login': 'ana@example.com',
};

const request = (remoteAddress, headers) => ({
  socket: { remoteAddress },
  headers,
});

test('Solo cuenta la identidad de Tailscale que llega por el gateway', async () => {
  // `localhost` stands for the gateway container.
  const callers = createService('localhost');

  assert.deepEqual(await callers.resolve(request('127.0.0.1', SERVE_HEADERS)), {
    via: 'tailnet',
    address: '100.64.0.3',
    login: 'ana@example.com',
  });
  // The same machine, written the way a dual-stack socket reports it.
  assert.equal(
    (await callers.resolve(request('::ffff:127.0.0.1', SERVE_HEADERS))).via,
    'tailnet',
  );

  // The same headers from anywhere else are a claim, not a fact.
  assert.deepEqual(
    await callers.resolve(request('172.18.0.9', SERVE_HEADERS)),
    { via: 'local' },
  );
  assert.deepEqual(await callers.resolve(request(undefined, SERVE_HEADERS)), {
    via: 'local',
  });

  // From the gateway, but through the door of the machine itself: the gateway
  // does not mark it, so the identity headers mean nothing.
  assert.deepEqual(
    await callers.resolve(
      request('127.0.0.1', { ...SERVE_HEADERS, 'x-cubik-entry': 'local' }),
    ),
    { via: 'local' },
  );
  assert.deepEqual(
    await callers.resolve(
      request('127.0.0.1', { 'tailscale-user-login': 'ana@example.com' }),
    ),
    { via: 'local' },
  );
});

test('Lee lo que Tailscale dice y nada más', async () => {
  const callers = createService('localhost');
  const resolve = (headers) =>
    callers.resolve(
      request('127.0.0.1', { 'x-cubik-entry': 'tailnet', ...headers }),
    );

  // A machine with a tag belongs to no person: it has an address and no account.
  assert.deepEqual(await resolve({ 'x-forwarded-for': '100.64.0.7' }), {
    via: 'tailnet',
    address: '100.64.0.7',
    login: null,
  });
  // The caller comes first. What follows was added on the way.
  assert.equal(
    (await resolve({ 'x-forwarded-for': 'fd7a:115c:a1e0::3, 172.18.0.2' }))
      .address,
    'fd7a:115c:a1e0::3',
  );
  // Something that is not an address is not taken for one.
  assert.equal((await resolve({ 'x-forwarded-for': 'pc-ana' })).address, null);
  assert.equal((await resolve({})).address, null);
});

test('Sin gateway configurado, o sin poder encontrarlo, todo es local', async () => {
  assert.deepEqual(
    await createService('').resolve(request('127.0.0.1', SERVE_HEADERS)),
    { via: 'local' },
  );
  assert.deepEqual(
    await createService('no-existe.invalid').resolve(
      request('127.0.0.1', SERVE_HEADERS),
    ),
    { via: 'local' },
  );
});
