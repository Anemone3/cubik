import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/${path}`), name);

const createDatabase = await load('db/database.js', 'createDatabase');
const IdentityService = await load(
  'modules/identity/identity.service.js',
  'IdentityService',
);
const TailscaleService = await load(
  'modules/network/tailscale/tailscale.service.js',
  'TailscaleService',
);
const RootLinkStore = await load(
  'modules/setup/root-link.store.js',
  'RootLinkStore',
);
const SetupService = await load(
  'modules/setup/setup.service.js',
  'SetupService',
);
const JoinService = await load('modules/setup/join.service.js', 'JoinService');
const DevicesService = await load(
  'modules/devices/devices.service.js',
  'DevicesService',
);
const RootSpacesService = await load(
  'modules/spaces/root-spaces.service.js',
  'RootSpacesService',
);

const ROOT_NODE = {
  ID: 'node-root',
  HostName: 'cubik-root',
  DNSName: 'cubik-root.tail1234.ts.net.',
  OS: 'linux',
  TailscaleIPs: ['100.64.0.1'],
  Online: true,
  UserID: 7,
};
const PC_NODE = {
  ID: 'node-pc',
  HostName: 'pc-ana',
  DNSName: 'pc-ana.tail1234.ts.net.',
  OS: 'windows',
  TailscaleIPs: ['100.64.0.2'],
  Online: true,
  UserID: 7,
};
const PHONE_NODE = {
  ID: 'node-phone',
  HostName: 'pixel',
  DNSName: 'pixel.tail1234.ts.net.',
  OS: 'android',
  TailscaleIPs: ['100.64.0.3'],
  Online: false,
  LastSeen: '2026-12-01T10:00:00Z',
  UserID: 7,
};
const USERS = { 7: { LoginName: 'ana@example.com' } };

/** A Space the way a Root lists it. */
const SPACE = {
  id: 'a25aaa321ffe',
  name: 'Fotos',
  path: '/home/ana/Cubik',
  allowedKinds: ['images'],
  maxBytes: 5_368_709_120,
  maxFiles: null,
  maxFileBytes: null,
  createdAt: 1_797_473_454_579,
  state: 'ready',
  usage: { entries: 3, totalBytes: 1_000_000, availableBytes: 400_000 },
};

function statusOf(self, peers, backendState = 'Running') {
  return {
    BackendState: backendState,
    Self: self,
    Peer: Object.fromEntries(peers.map((peer) => [peer.ID, peer])),
    User: USERS,
    CurrentTailnet: { Name: 'ana@example.com' },
  };
}

const listen = (server, target) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(target, '127.0.0.1', resolve);
  });
const close = (server) =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  });

/**
 * One Cubik install: its own data folder, database, identity and a tailscaled
 * that answers whatever `machine.status` holds at the moment.
 */
async function createMachine(scratch, name, proxyUrl) {
  const dataFolder = realpathSync(mkdtempSync(join(scratch, `${name}-`)));
  // Kept short: a socket path has a hard length limit.
  const socketPath = join(dataFolder, 'ts.sock');
  const machine = { status: statusOf(null, [], 'NeedsLogin') };
  const localApi = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(machine.status));
  });

  await new Promise((resolve, reject) => {
    localApi.once('error', reject);
    localApi.listen(socketPath, resolve);
  });

  const config = {
    get(key) {
      if (key === 'TAILSCALE_SOCKET') return socketPath;
      if (key === 'TAILSCALE_TIMEOUT_MS') return 1000;
      if (key === 'TAILNET_PROXY_URL') return proxyUrl;
      throw new Error(`Unexpected configuration key: ${key}`);
    },
  };
  const database = createDatabase({
    databasePath: join(dataFolder, 'root.sqlite'),
    migrationsFolder: join(import.meta.dirname, '../../drizzle'),
  });
  const identity = await IdentityService.initialize(
    join(dataFolder, 'identity.json'),
  );
  const linkPath = join(dataFolder, 'root-link.json');
  const rootLink = await RootLinkStore.initialize(linkPath);
  const tailscale = new TailscaleService(config);
  const setup = new SetupService(database, identity, rootLink);
  const devices = new DevicesService(database, setup, tailscale);
  const joinService = new JoinService(setup, identity, tailscale, rootLink);

  return Object.assign(machine, {
    identity,
    setup,
    linkPath,
    /** What `GET /spaces` answers when this machine is served as a Root. */
    spaces: [],
    devices: {
      list: () => devices.list(),
      remove: (id) => devices.remove(id),
      // At the machine unless a test says the call came through Tailscale.
      register: (input, caller = { via: 'local' }) =>
        devices.register(input, caller),
    },
    join: joinService,
    rootSpaces: new RootSpacesService(joinService),
    async stop() {
      await close(localApi);
      database.$client.close();
    },
  });
}

/** Serves a machine the way its controllers do, under `/api` like the dashboard. */
function serveCubik(machine) {
  return createServer((incoming, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    const route = `${incoming.method} ${incoming.url}`;
    let text = '';

    incoming.setEncoding('utf8');
    incoming.on('data', (chunk) => (text += chunk));
    incoming.on('end', () => {
      const { cubicleId, serverId, name } = machine.identity.getIdentity();

      if (route === 'GET /api/system/health')
        return send(200, { status: 'ok' });
      if (route === 'GET /api/system/info') {
        return send(200, {
          cubicle: { id: cubicleId, name },
          root: { id: serverId },
        });
      }
      if (route === 'GET /api/setup/state') {
        return send(200, machine.setup.getState());
      }
      if (route === 'GET /api/spaces') return send(200, machine.spaces);
      if (
        incoming.method === 'DELETE' &&
        incoming.url.startsWith('/api/devices/')
      ) {
        try {
          machine.devices.remove(incoming.url.slice('/api/devices/'.length));
        } catch (error) {
          return send(error.getStatus(), error.getResponse());
        }

        response.writeHead(204);
        return response.end();
      }
      if (route === 'POST /api/devices') {
        // What Tailscale Serve hands the Root: the caller is the PC, whatever
        // the body says.
        const caller = {
          via: 'tailnet',
          address: PC_NODE.TailscaleIPs[0],
          login: 'ana@example.com',
        };

        return void machine.devices.register(JSON.parse(text), caller).then(
          (device) => send(201, device),
          (error) => send(error.getStatus(), error.getResponse()),
        );
      }

      return send(404, { message: 'Not Found' });
    });
  });
}

/**
 * Stands in for tailscaled's outbound proxy: it takes the whole URL as the
 * path and sends the call to whatever `routes` says that tailnet host is.
 */
function createTailnetProxy(routes, calls) {
  return createServer((incoming, response) => {
    const url = new URL(incoming.url);
    const port = routes.get(url.host);

    calls.push(`${incoming.method} ${url.href}`);

    if (!port) {
      response.writeHead(502);
      return response.end();
    }

    const forward = request(
      {
        host: '127.0.0.1',
        port,
        method: incoming.method,
        path: `${url.pathname}${url.search}`,
        headers: incoming.headers,
      },
      (answer) => {
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
      },
    );

    forward.once('error', () => {
      response.writeHead(502);
      response.end();
    });
    incoming.pipe(forward);
  });
}

const problemOf = async (promise) => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error.code ?? error;
  }
};

test('Un equipo se une a un Root por su URL y el Root lo registra', async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'cubik-join-')));
  const routes = new Map();
  const calls = [];
  const proxy = createTailnetProxy(routes, calls);

  await listen(proxy, 0);

  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
  const root = await createMachine(scratch, 'root', proxyUrl);
  const pc = await createMachine(scratch, 'pc', proxyUrl);
  const rootServer = serveCubik(root);
  const plainServer = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<h1>Otra cosa</h1>');
  });

  await listen(rootServer, 0);
  await listen(plainServer, 0);

  const rootPort = rootServer.address().port;

  // The dashboard's port forwards /api to the Root, as nginx does.
  routes.set('cubik-root.tail1234.ts.net:8080', rootPort);
  routes.set('pixel.tail1234.ts.net:8080', plainServer.address().port);

  const input = {
    rootUrl: 'cubik-root.tail1234.ts.net',
    deviceName: 'PC de Ana',
  };

  try {
    await root.setup.configure({ cubicleName: 'Casa', ownerName: 'Ana' });
    root.status = statusOf(ROOT_NODE, [PC_NODE, PHONE_NODE]);

    assert.deepEqual(pc.setup.getState(), {
      configuration: 'pending',
      role: null,
      cubicleName: 'Mi Cubículo',
      ownerName: null,
    });

    // Without Tailscale there is no private network to look the Root up in.
    assert.equal(
      await problemOf(pc.join.join(input)),
      'tailscale_not_connected',
    );

    pc.status = statusOf(PC_NODE, [ROOT_NODE, PHONE_NODE]);

    // HTTPS is how a Root publishes itself. This one does not, and with
    // `https://` nothing else is tried.
    assert.equal(
      await problemOf(
        pc.join.join({ ...input, rootUrl: 'https://cubik-root' }),
      ),
      'root_unreachable',
    );
    assert.equal(
      await problemOf(pc.join.join({ ...input, rootUrl: 'ftp://cubik-root' })),
      'url_invalid',
    );
    assert.equal(
      await problemOf(pc.join.join({ ...input, rootUrl: 'http://' })),
      'url_invalid',
    );
    assert.equal(
      await problemOf(pc.join.join({ ...input, rootUrl: '100.64.0.2:3000' })),
      'root_is_this_machine',
    );

    // An address outside the tailnet is refused before anything is called.
    calls.length = 0;
    assert.equal(
      await problemOf(
        pc.join.join({ ...input, rootUrl: 'http://example.com' }),
      ),
      'root_not_in_tailnet',
    );
    assert.equal(
      await problemOf(pc.join.join({ ...input, rootUrl: '127.0.0.1:3000' })),
      'root_not_in_tailnet',
    );
    assert.deepEqual(calls, []);

    // A machine of the tailnet that is off, one that is not Cubik, and one
    // where nothing listens.
    assert.equal(
      await problemOf(pc.join.join({ ...input, rootUrl: 'pixel' })),
      'root_offline',
    );
    pc.status = statusOf(PC_NODE, [ROOT_NODE, { ...PHONE_NODE, Online: true }]);
    assert.equal(
      await problemOf(pc.join.join({ ...input, rootUrl: 'pixel:8080' })),
      'not_a_cubik_root',
    );
    assert.equal(
      await problemOf(pc.join.join({ ...input, rootUrl: 'pixel:9999' })),
      'root_unreachable',
    );
    assert.equal(existsSync(pc.linkPath), false);

    // The real thing, with the address as short as people type it.
    assert.deepEqual(await pc.join.join(input), {
      configuration: 'ready',
      role: 'member',
      cubicleName: 'Casa',
      ownerName: null,
    });

    // The link survives a restart of the member.
    const link = (await RootLinkStore.initialize(pc.linkPath)).get();

    assert.equal(link.apiUrl, 'http://cubik-root.tail1234.ts.net:8080/api');
    assert.equal(link.cubicleId, root.identity.getIdentity().cubicleId);
    assert.equal(link.rootId, root.identity.getIdentity().serverId);
    assert.equal(link.deviceName, 'PC de Ana');

    // The Root lists the machine with what Tailscale knows about it.
    const [device, ...others] = await root.devices.list();

    assert.deepEqual(others, []);
    assert.equal(device.id, link.deviceId);
    assert.deepEqual(
      { ...device, id: undefined, createdAt: undefined, lastSeenAt: undefined },
      {
        id: undefined,
        kind: 'pc',
        name: 'PC de Ana',
        createdAt: undefined,
        online: true,
        lastSeenAt: undefined,
        os: 'windows',
        tailnetName: 'pc-ana.tail1234.ts.net',
        address: '100.64.0.2',
        userLogin: 'ana@example.com',
      },
    );

    assert.deepEqual(await pc.join.getLink(), {
      cubicleName: 'Casa',
      rootUrl: link.apiUrl,
      deviceName: 'PC de Ana',
      joinedAt: link.joinedAt,
      tailscaleConnected: true,
      rootOnline: true,
      reachable: true,
    });

    // Joined is joined: not a second time, not a Root of its own, and no
    // devices of its own.
    assert.equal(await problemOf(pc.join.join(input)), 'already_configured');
    await assert.rejects(
      pc.setup.configure({ cubicleName: 'Otra', ownerName: 'Ana' }),
      { name: 'ConflictException' },
    );
    assert.equal(
      await problemOf(
        pc.devices.register({
          kind: 'phone',
          name: 'x',
          tailnetAddress: 'pixel',
        }),
      ),
      'not_a_root',
    );
    assert.equal(await problemOf(root.join.getLink()), 'not_a_member');

    // A member sees the Spaces of its Root, asked for at the linked address.
    assert.deepEqual(await pc.rootSpaces.list(), []);
    root.spaces = [SPACE];
    calls.length = 0;
    assert.deepEqual(await pc.rootSpaces.list(), [SPACE]);
    assert.deepEqual(calls, [`GET ${link.apiUrl}/spaces`]);

    // What the Root says is checked, and a Root has no Root to ask.
    root.spaces = [{ ...SPACE, state: 'exploded' }];
    assert.equal(await problemOf(pc.rootSpaces.list()), 'root_answer_invalid');
    root.spaces = { message: 'Internal server error' };
    assert.equal(await problemOf(pc.rootSpaces.list()), 'root_answer_invalid');
    assert.equal(await problemOf(root.rootSpaces.list()), 'not_a_member');

    // Leaving is done at the machine, never from the private network.
    const LOCAL = { via: 'local' };

    assert.equal(
      await problemOf(
        pc.join.leave({ via: 'tailnet', address: '100.64.0.3', login: null }),
      ),
      'local_only',
    );
    assert.equal(await problemOf(root.join.leave(LOCAL)), 'not_a_member');
    assert.equal(existsSync(pc.linkPath), true);

    // The member leaves: the Root takes it off its devices and this machine
    // is back to choosing what to be.
    root.spaces = [];
    assert.deepEqual(await pc.join.leave(LOCAL), {
      state: {
        configuration: 'pending',
        role: null,
        cubicleName: 'Mi Cubículo',
        ownerName: null,
      },
      removedFromRoot: true,
    });
    assert.deepEqual(await root.devices.list(), []);
    assert.equal(existsSync(pc.linkPath), false);
    assert.equal(await problemOf(pc.join.getLink()), 'not_a_member');
    assert.equal(await problemOf(pc.join.leave(LOCAL)), 'not_a_member');

    // It can join again, the same Root or another one.
    assert.equal((await pc.join.join(input)).role, 'member');
    assert.equal((await root.devices.list()).length, 1);

    // With the Root gone the link says so instead of failing.
    await close(rootServer);
    pc.status = statusOf(PC_NODE, [{ ...ROOT_NODE, Online: false }]);

    const broken = await pc.join.getLink();

    assert.equal(broken.rootOnline, false);
    assert.equal(broken.reachable, false);
    assert.equal(await problemOf(pc.rootSpaces.list()), 'root_unreachable');

    // A Root that does not answer cannot keep its member: it leaves anyway,
    // and says that the Root still lists it.
    const left = await pc.join.leave(LOCAL);

    assert.equal(left.removedFromRoot, false);
    assert.equal(left.state.role, null);
    assert.equal(existsSync(pc.linkPath), false);
    assert.equal((await root.devices.list()).length, 1);
  } finally {
    await Promise.all([close(proxy), close(rootServer), close(plainServer)]);
    await Promise.all([root.stop(), pc.stop()]);
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('El Root registra dispositivos y dice quién está conectado', async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'cubik-devices-')));
  const root = await createMachine(scratch, 'root', 'http://127.0.0.1:9');
  const phone = {
    kind: 'phone',
    name: 'Pixel de Ana',
    tailnetAddress: '100.64.0.3',
  };

  try {
    // A cubicle without an owner has nobody to give the device to.
    assert.equal(await problemOf(root.devices.register(phone)), 'not_a_root');

    await root.setup.configure({ cubicleName: 'Casa', ownerName: 'Ana' });

    assert.equal(
      await problemOf(root.devices.register(phone)),
      'tailscale_not_connected',
    );
    assert.deepEqual(await root.devices.list(), []);

    root.status = statusOf(ROOT_NODE, [PC_NODE, PHONE_NODE]);

    assert.equal(
      await problemOf(
        root.devices.register({ ...phone, tailnetAddress: '100.64.0.99' }),
      ),
      'device_not_in_tailnet',
    );
    assert.equal(
      await problemOf(
        root.devices.register({ ...phone, tailnetAddress: 'cubik-root' }),
      ),
      'device_is_this_root',
    );

    const registered = await root.devices.register(phone);

    assert.equal(registered.name, 'Pixel de Ana');
    assert.equal(registered.os, 'android');
    assert.equal(registered.online, false);
    assert.equal(registered.lastSeenAt, Date.parse('2026-12-01T10:00:00Z'));
    assert.equal(registered.userLogin, 'ana@example.com');

    // The same machine asking again is the same device, by any of its names.
    const renamed = await root.devices.register({
      ...phone,
      name: 'Pixel 9',
      tailnetAddress: 'PIXEL.tail1234.ts.net.',
    });

    assert.equal(renamed.id, registered.id);
    assert.equal(renamed.name, 'Pixel 9');

    await root.devices.register({
      kind: 'pc',
      name: 'PC de Ana',
      tailnetAddress: 'pc-ana',
    });

    // Tailscale is where "connected" comes from, live.
    root.status = statusOf(ROOT_NODE, [
      PC_NODE,
      { ...PHONE_NODE, Online: true },
    ]);
    assert.deepEqual(
      (await root.devices.list()).map(({ name, online }) => [name, online]),
      [
        ['Pixel 9', true],
        ['PC de Ana', true],
      ],
    );

    // Tailscale down: the devices are still listed, their state unknown.
    root.status = statusOf(null, [], 'Stopped');
    assert.deepEqual(
      (await root.devices.list()).map(({ name, online }) => [name, online]),
      [
        ['Pixel 9', null],
        ['PC de Ana', null],
      ],
    );

    root.devices.remove(registered.id);
    assert.deepEqual(
      (await root.devices.list()).map(({ name }) => name),
      ['PC de Ana'],
    );
    assert.throws(() => root.devices.remove(registered.id), {
      code: 'device_not_found',
    });

    // Taken off the list, it can ask to be added again and is a new device.
    root.status = statusOf(ROOT_NODE, [PC_NODE, PHONE_NODE]);
    assert.notEqual((await root.devices.register(phone)).id, registered.id);

    // Through Tailscale the device is whoever called. It needs no address of
    // its own, and naming another machine does not make it that machine.
    const viaTailnet = (address) => ({
      via: 'tailnet',
      address,
      login: 'ana@example.com',
    });
    const self = await root.devices.register(
      { kind: 'phone', name: 'Pixel por Tailscale' },
      viaTailnet('100.64.0.3'),
    );

    assert.equal(self.tailnetName, 'pixel.tail1234.ts.net');

    const impostor = await root.devices.register(
      { kind: 'phone', name: 'Dice ser la PC', tailnetAddress: 'pc-ana' },
      viaTailnet('100.64.0.3'),
    );

    assert.equal(impostor.id, self.id);
    assert.equal(impostor.tailnetName, 'pixel.tail1234.ts.net');

    assert.equal(
      await problemOf(
        root.devices.register({ kind: 'phone', name: 'x' }, viaTailnet(null)),
      ),
      'device_not_in_tailnet',
    );
    // At the machine there is no caller to read, so the address is needed.
    assert.equal(
      await problemOf(root.devices.register({ kind: 'phone', name: 'x' })),
      'tailnet_address_required',
    );
  } finally {
    await root.stop();
    rmSync(scratch, { recursive: true, force: true });
  }
});
