import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/modules/cloud/${path}`), name);

const CloudStore = await load('cloud.store.js', 'CloudStore');
const CloudService = await load('cloud.service.js', 'CloudService');
const GoogleDriveClient = await load(
  'google-drive.client.js',
  'GoogleDriveClient',
);

const LOCAL = { via: 'local' };
const TAILNET = { via: 'tailnet', address: '100.64.0.3', login: null };
const CONNECTION = {
  provider: 'google-drive',
  credentials: { clientId: 'client-1', clientSecret: 'secret-1' },
  remoteFolder: 'Cubik',
};

const problemOf = async (action) => {
  try {
    await action();
    return null;
  } catch (error) {
    return error.code ?? error;
  }
};

/** Stands in for Google: answers what `google` holds and notes what it was sent. */
async function createGoogle() {
  const google = {
    calls: [],
    /** What the token endpoint says to a device code. */
    device: { error: 'authorization_pending' },
    /** What it says to a refresh token. */
    refresh: { access_token: 'access-2' },
  };
  const server = createServer((request, response) => {
    let text = '';

    request.setEncoding('utf8');
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(text));
      const path = request.url.split('?')[0];
      const send = (status, body) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };

      google.calls.push({ path, form, auth: request.headers.authorization });

      if (path === '/device/code') {
        return send(200, {
          device_code: 'device-1',
          user_code: 'ABCD-EFGH',
          verification_url: 'https://www.google.com/device',
          expires_in: 1800,
          interval: 0,
        });
      }
      if (path === '/token') {
        const answer =
          form.grant_type === 'refresh_token' ? google.refresh : google.device;

        return send(answer.error ? 400 : 200, answer);
      }
      if (path === '/about') {
        return send(200, {
          user: { emailAddress: 'ana@example.com' },
          storageQuota: { limit: '16106127360', usage: '1073741824' },
        });
      }

      return send(200, {});
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const base = `http://127.0.0.1:${server.address().port}`;
  const client = new GoogleDriveClient();

  client.endpoints = {
    deviceCode: `${base}/device/code`,
    token: `${base}/token`,
    revoke: `${base}/revoke`,
    about: `${base}/about`,
  };

  return Object.assign(google, {
    client,
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  });
}

test('El Root se conecta a Google Drive sin exponer sus secretos', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cubik-cloud-'));
  const path = join(folder, 'cloud.json');
  const google = await createGoogle();
  const role = { value: 'ready' };
  const setup = { getState: () => ({ configuration: role.value }) };
  const cloud = new CloudService(
    await CloudStore.initialize(path),
    setup,
    google.client,
  );

  try {
    // Only at the machine itself, and only once it is set up. A member backs
    // up its own Spaces like a Root does.
    assert.equal(await problemOf(() => cloud.get(TAILNET)), 'local_only');
    assert.equal(
      await problemOf(() => cloud.saveConnection(TAILNET, CONNECTION)),
      'local_only',
    );
    role.value = 'pending';
    assert.equal(
      await problemOf(() => cloud.get(LOCAL)),
      'machine_not_configured',
    );
    role.value = 'ready';

    assert.equal(cloud.get(LOCAL).connection, null);
    assert.equal(
      await problemOf(() => cloud.startAuthorization(LOCAL)),
      'not_configured',
    );
    assert.equal(
      await problemOf(() =>
        cloud.saveConnection(LOCAL, { ...CONNECTION, provider: 'mega' }),
      ),
      'provider_not_supported',
    );
    assert.equal(
      await problemOf(() =>
        cloud.saveConnection(LOCAL, {
          ...CONNECTION,
          credentials: { clientId: 'client-1' },
        }),
      ),
      'credentials_incomplete',
    );

    // Saved: the answer says there is a connection, never what the secret is.
    const saved = await cloud.saveConnection(LOCAL, CONNECTION);

    assert.deepEqual(saved.connection, {
      provider: 'google-drive',
      remoteFolder: 'Cubik',
      credentials: { clientId: 'client-1' },
      state: 'needs_authorization',
      account: null,
    });
    assert.equal(JSON.stringify(saved).includes('secret-1'), false);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(
      await problemOf(() => cloud.getUsage(LOCAL)),
      'not_authorized',
    );
    assert.equal(await cloud.checkAuthorization(LOCAL), 'none');

    // The person gets a code to type at Google. The Root keeps the other half.
    const authorization = await cloud.startAuthorization(LOCAL);

    assert.equal(authorization.userCode, 'ABCD-EFGH');
    assert.equal(
      authorization.verificationUrl,
      'https://www.google.com/device',
    );
    assert.equal('deviceCode' in authorization, false);
    assert.equal(
      google.calls.at(-1).form.scope,
      'https://www.googleapis.com/auth/drive.file',
    );

    assert.equal(await cloud.checkAuthorization(LOCAL), 'pending');

    google.device = { access_token: 'access-1', refresh_token: 'refresh-1' };
    assert.equal(await cloud.checkAuthorization(LOCAL), 'connected');
    assert.deepEqual(
      google.calls.find((call) => call.form.device_code)?.form.client_secret,
      'secret-1',
    );

    const connected = cloud.get(LOCAL);

    assert.equal(connected.connection.state, 'connected');
    assert.equal(connected.connection.account, 'ana@example.com');
    assert.equal(JSON.stringify(connected).includes('refresh-1'), false);
    assert.equal(
      JSON.parse(readFileSync(path, 'utf8')).connection.refreshToken,
      'refresh-1',
    );

    assert.deepEqual(await cloud.getUsage(LOCAL), {
      account: 'ana@example.com',
      usedBytes: 1073741824,
      totalBytes: 16106127360,
    });
    assert.equal(google.calls.at(-1).auth, 'Bearer access-2');

    // Changing the folder keeps the permission, and the secret stays without
    // being typed again. It all survives a restart.
    await cloud.saveConnection(LOCAL, {
      ...CONNECTION,
      credentials: { clientId: 'client-1' },
      remoteFolder: 'Respaldo',
    });
    await cloud.saveSync(LOCAL, {
      ...cloud.get(LOCAL).sync,
      enabled: true,
      frequency: 'hourly',
    });

    const restarted = new CloudService(
      await CloudStore.initialize(path),
      setup,
      google.client,
    );

    assert.equal(restarted.get(LOCAL).connection.state, 'connected');
    assert.equal(restarted.get(LOCAL).connection.remoteFolder, 'Respaldo');
    assert.equal(restarted.get(LOCAL).sync.frequency, 'hourly');

    // A permission taken back at Google is not kept as if it still worked.
    google.refresh = { error: 'invalid_grant' };
    assert.equal(
      await problemOf(() => restarted.getUsage(LOCAL)),
      'authorization_revoked',
    );
    assert.equal(restarted.get(LOCAL).connection.state, 'needs_authorization');

    // Another client is another permission to ask for.
    google.refresh = { access_token: 'access-2' };
    google.device = { access_token: 'access-1', refresh_token: 'refresh-2' };
    await restarted.startAuthorization(LOCAL);
    assert.equal(await restarted.checkAuthorization(LOCAL), 'connected');
    await restarted.saveConnection(LOCAL, {
      ...CONNECTION,
      credentials: { clientId: 'client-2', clientSecret: 'secret-2' },
    });
    assert.equal(restarted.get(LOCAL).connection.state, 'needs_authorization');

    // Saying no at Google ends the wait.
    google.device = { error: 'access_denied' };
    await restarted.startAuthorization(LOCAL);
    assert.equal(await restarted.checkAuthorization(LOCAL), 'denied');
    assert.equal(await restarted.checkAuthorization(LOCAL), 'none');

    // Disconnecting forgets everything and keeps how the copy was set up.
    google.device = { access_token: 'access-1', refresh_token: 'refresh-3' };
    await restarted.startAuthorization(LOCAL);
    await restarted.checkAuthorization(LOCAL);

    const after = await restarted.disconnect(LOCAL);

    assert.equal(after.connection, null);
    assert.equal(after.sync.frequency, 'hourly');
    assert.deepEqual(google.calls.at(-1).form, { token: 'refresh-3' });
    assert.equal(readFileSync(path, 'utf8').includes('secret'), false);
  } finally {
    await google.stop();
    rmSync(folder, { recursive: true, force: true });
  }
});
