import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { WebSocket, WebSocketServer } from 'ws';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/${path}`), name);

const createDatabase = await load('db/database.js', 'createDatabase');
const UploadsService = await load(
  'modules/uploads/uploads.service.js',
  'UploadsService',
);
const DeliveriesService = await load(
  'modules/deliveries/deliveries.service.js',
  'DeliveriesService',
);
const MemberSpacesStore = await load(
  'modules/deliveries/member-spaces.store.js',
  'MemberSpacesStore',
);
const ControlHub = await load('modules/control/control.hub.js', 'ControlHub');
const ControlClient = await load(
  'modules/control/control.client.js',
  'ControlClient',
);
const FilesService = await load(
  'modules/files/files.service.js',
  'FilesService',
);
const DevicesService = await load(
  'modules/devices/devices.service.js',
  'DevicesService',
);
const SpaceException = await load(
  'modules/spaces/spaces.service.js',
  'SpaceException',
);
const IncomingFiles = await load('space/incoming.js', 'IncomingFiles');
const INCOMING_FOLDER = await load('space/incoming.js', 'INCOMING_FOLDER');
const createAgentHandler = await load('space/agent.js', 'createAgentHandler');
const scanSpace = await load('space/index.js', 'scanSpace');
const SpaceFileOperations = await load(
  'space/file-operations.js',
  'SpaceFileOperations',
);

const OWNER_ID = 'owner-1';
const MEMBER_ID = '6f1d2c1e-1b7a-4c47-9d0e-6a1f4f7c2b10';
const MEMBER_ADDRESS = '100.64.0.2';
const ROOT_SPACE = 'a25aaa321ffe';
const MEMBER_SPACE = 'b36bbb432aaf';
const TOKEN = 'space-secret';
const TUS = { 'Tus-Resumable': '1.0.0' };
const MINUTE = 60_000;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const metadata = (fields) =>
  Object.entries(fields)
    .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
    .join(',');

async function waitFor(check, what, timeout = 5_000) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  assert.fail(`Timed out waiting for ${what}`);
}

/** A Space's agent over a folder of its own, with its container's handler. */
async function createAgent(base, name) {
  const folder = join(base, name);

  mkdirSync(folder);

  const incoming = new IncomingFiles(folder);
  const server = createServer(
    createAgentHandler({
      token: TOKEN,
      incoming,
      readUsage: async () => ({ entries: 0, totalBytes: 1, availableBytes: 1 }),
      readIndex: () => scanSpace(folder),
      fileOperations: new SpaceFileOperations(folder),
    }),
  );

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    folder,
    agent: { url: `http://127.0.0.1:${server.address().port}`, token: TOKEN },
    files: () =>
      readdirSync(folder)
        .filter((entry) => entry !== INCOMING_FOLDER)
        .sort(),
    read: (path) => readFileSync(join(folder, path)),
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** One Space as SpacesService lists it. */
const spaceOf = (id, name, limits = {}) => ({
  id,
  name,
  path: `/home/ana/${name}`,
  allowedKinds: [],
  maxBytes: null,
  maxFiles: null,
  maxFileBytes: null,
  createdAt: 1,
  state: 'ready',
  usage: { entries: 0, totalBytes: 1e12, availableBytes: 1e12 },
  ...limits,
});

/**
 * A Root with a real database, mailbox and Space, and the HTTP and WebSocket
 * endpoints the member uses; and a member computer with a Space of its own,
 * whose control client reaches the Root the way Tailscale's tunnel would.
 */
async function createCubicle({ heartbeatMs = 30_000 } = {}) {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = realpathSync(mkdtempSync(join(scratch, 'cubik-control-')));
  const storageRoot = join(base, 'storage');
  const dataDir = join(base, 'data');
  const memberDataDir = join(base, 'member-data');

  for (const name of ['uploads', 'mailbox']) {
    mkdirSync(join(storageRoot, name), { recursive: true });
  }
  mkdirSync(dataDir);
  mkdirSync(memberDataDir);

  const database = createDatabase({
    databasePath: join(base, 'root.sqlite'),
    migrationsFolder: join(import.meta.dirname, '../../drizzle'),
  });
  const sqlite = database.$client;
  const now = Date.now();

  sqlite
    .prepare(
      'insert into users (id, display_name, created_at) values (?, ?, ?)',
    )
    .run(OWNER_ID, 'Ana', now);
  sqlite
    .prepare(
      "insert into network_settings (id, provider, scope, base_url) values (1, 'tailscale', 'test', 'https://root.test/')",
    )
    .run();
  sqlite
    .prepare(
      "insert into devices (id, user_id, kind, name, created_at) values (?, ?, 'pc', 'Laptop de Ana', ?)",
    )
    .run(MEMBER_ID, OWNER_ID, now);
  sqlite
    .prepare(
      'insert into device_endpoints (device_id, network_id, address) values (?, 1, ?)',
    )
    .run(MEMBER_ID, MEMBER_ADDRESS);

  const rootAgent = await createAgent(base, 'root-space');
  const memberAgent = await createAgent(base, 'member-space');
  const memberSpaces = await MemberSpacesStore.initialize(
    join(dataDir, 'member-spaces.json'),
  );

  const cubicle = {
    base,
    storageRoot,
    rootAgent,
    memberAgent,
    memberSpaces,
    /** Who Tailscale says is calling the Root. */
    caller: { via: 'tailnet', address: MEMBER_ADDRESS, login: null },
    /** What the Root's own Space answers. */
    rootSpaceState: 'ready',
    rootAgentOverride: null,
    /** A hook on each content request: it may cut it after some bytes. */
    cutContentAfter: null,
    /** While set, content requests wait for it before being answered. */
    contentGate: null,
    contentRanges: [],
    /** The codes of every message the Root refused, on any channel. */
    refused: [],
    linked: true,
    sockets: new Set(),
    clients: new Set(),
    one: (query, ...values) => sqlite.prepare(query).get(...values),
    all: (query, ...values) => sqlite.prepare(query).all(...values),
    run: (query, ...values) => sqlite.prepare(query).run(...values),
    mailbox: () => readdirSync(join(storageRoot, 'mailbox')),
  };

  const rootSpaces = {
    list: async () => [spaceOf(ROOT_SPACE, 'Fotos')],
    getAgent: async (id) => {
      if (id !== ROOT_SPACE) throw new SpaceException('space_not_found');
      if (cubicle.rootSpaceState !== 'ready') {
        throw new SpaceException('space_unavailable');
      }
      return cubicle.rootAgentOverride ?? rootAgent.agent;
    },
  };
  const memberSpaceList = [spaceOf(MEMBER_SPACE, 'Música')];
  const spaceChanged = new Set();
  const memberSpaceService = {
    list: async () => [...memberSpaceList],
    getAgent: async (id) => {
      if (!memberSpaceList.some((space) => space.id === id)) {
        throw new SpaceException('space_not_found');
      }
      return memberAgent.agent;
    },
    onChanged(listener) {
      spaceChanged.add(listener);
      return () => spaceChanged.delete(listener);
    },
    create(space) {
      memberSpaceList.push(space);
      for (const listener of spaceChanged) listener();
    },
  };
  const setup = {
    getOwnerId: () => OWNER_ID,
    getState: () => ({ role: 'root', configuration: 'ready' }),
  };
  const deliveries = new DeliveriesService(
    database,
    { storageRoot },
    rootSpaces,
  );
  const fileEvents = [];
  const deviceRegistry = new DevicesService(database, setup, {});
  const files = new FilesService(
    database,
    { dataDir },
    setup,
    rootSpaces,
    memberSpaces,
    { publish: (event) => fileEvents.push(event) },
    deliveries,
  );
  const memberFiles = new FilesService(
    database,
    { dataDir: memberDataDir },
    { getOwnerId: () => null, getState: () => ({ role: 'member' }) },
    memberSpaceService,
    memberSpaces,
    { publish: () => undefined },
    deliveries,
  );
  const uploads = new UploadsService(
    database,
    { storageRoot },
    setup,
    rootSpaces,
    memberSpaces,
    files,
  );
  const callerService = { resolve: async () => cubicle.caller };
  const hub = new ControlHub(
    database,
    callerService,
    deliveries,
    memberSpaces,
    files,
    deviceRegistry,
  );

  hub.heartbeatMs = heartbeatMs;
  hub.onModuleInit();

  const server = createServer((request, response) => {
    if (request.url.startsWith('/uploads')) {
      void cubicle.uploads.handle(request, response, { via: 'local' });
      return;
    }

    const match = /^\/deliveries\/([^/]+)\/content$/.exec(request.url);

    if (!match) {
      response.writeHead(404).end();
      return;
    }

    cubicle.contentRanges.push(request.headers.range ?? null);
    Promise.resolve(cubicle.contentGate)
      .then(() =>
        deliveries.openContent(match[1], cubicle.caller, request.headers.range),
      )
      .then(
        (content) => {
          response.writeHead(content.status, content.headers);

          const cut = cubicle.cutContentAfter;

          if (cut === null) {
            content.stream.pipe(response);
            return;
          }

          // The connection dies after `cut` bytes, once.
          cubicle.cutContentAfter = null;
          let sent = 0;

          content.stream.on('data', (chunk) => {
            const left = cut - sent;

            if (left <= 0) return;

            const piece = chunk.subarray(0, left);

            sent += piece.length;
            response.write(piece);

            if (sent >= cut) {
              content.stream.destroy();
              setTimeout(() => response.socket?.destroy(), 100);
            }
          });
        },
        (error) => {
          response.writeHead(error.getStatus?.() ?? 500, {
            'content-type': 'application/json',
          });
          response.end(JSON.stringify(error.getResponse?.() ?? {}));
        },
      );
  });
  const wss = new WebSocketServer({ server, path: '/control' });

  wss.on('connection', (socket, request) => {
    const send = socket.send.bind(socket);

    socket.send = (data, ...rest) => {
      const message = JSON.parse(String(data));

      if (message.type === 'ack' && message.error) {
        cubicle.refused.push(message.error.code);
      }
      return send(data, ...rest);
    };
    cubicle.sockets.add(socket);
    socket.on('close', () => cubicle.sockets.delete(socket));
    void hub.accept(socket, request);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const port = server.address().port;
  const apiUrl = `http://127.0.0.1:${port}`;

  return Object.assign(cubicle, {
    database,
    rootSpaces,
    memberSpaceService,
    uploads,
    deliveries,
    files,
    fileEvents,
    hub,
    revoke(deviceId) {
      deviceRegistry.remove(deviceId);
    },
    port,
    apiUrl,
    /** The member computer's Cubik: a new one is the computer turned on. */
    startMember() {
      const client = new ControlClient(
        {
          get: () =>
            cubicle.linked
              ? {
                  version: 1,
                  apiUrl,
                  cubicleId: randomUUID(),
                  cubicleName: 'Casa',
                  rootId: randomUUID(),
                  deviceId: MEMBER_ID,
                  deviceName: 'Laptop de Ana',
                  joinedAt: 1,
                }
              : null,
        },
        {
          // What tailscaled's proxy gives: a plain connection to the Root.
          openTunnel: (url) =>
            new Promise((resolve, reject) => {
              const socket = connect(Number(url.port), url.hostname, () =>
                resolve(socket),
              );

              socket.once('error', reject);
            }),
        },
        memberSpaceService,
        {
          get: (name) => {
            if (name === 'CUBIK_HOST_OS') return 'linux';
            if (name === 'TAILSCALE_TIMEOUT_MS') return 2_000;
            throw new Error(`Unexpected configuration key: ${name}`);
          },
        },
        memberFiles,
      );

      client.baseRetryMs = 10;
      cubicle.clients.add(client);
      void client.supervise();

      return client;
    },
    stopMember(client) {
      client.onModuleDestroy();
      cubicle.clients.delete(client);
    },
    /** Uploads a whole file with tus, as a phone would. */
    async upload(
      file,
      { spaceId = MEMBER_SPACE, filename = 'Viaje.mp4' } = {},
    ) {
      const created = await fetch(`${apiUrl}/uploads`, {
        method: 'POST',
        headers: {
          ...TUS,
          'Upload-Length': String(file.length),
          'Upload-Metadata': metadata({
            spaceId,
            filename,
            sha256: sha256(file),
          }),
        },
      });

      assert.equal(created.status, 201, await created.text());

      const url = new URL(created.headers.get('location'), `${apiUrl}/uploads`);
      const patched = await fetch(url, {
        method: 'PATCH',
        headers: {
          ...TUS,
          'Upload-Offset': '0',
          'Content-Type': 'application/offset+octet-stream',
        },
        body: file,
      });

      assert.equal(patched.status, 204);

      return patched.headers.get('x-cubik-transfer');
    },
    job: (transferId) =>
      cubicle.one('select * from jobs where transfer_id = ?', transferId),
    transfer: (transferId) =>
      cubicle.one('select * from transfers where id = ?', transferId),
    delivered: (transferId) =>
      cubicle.one('select delivered_at from transfers where id = ?', transferId)
        ?.delivered_at != null,
    async stop() {
      for (const client of cubicle.clients) client.onModuleDestroy();
      hub.onModuleDestroy();
      files.onModuleDestroy();
      memberFiles.onModuleDestroy();
      deliveries.onModuleDestroy();
      uploads.onModuleDestroy();
      cubicle.uploads.onModuleDestroy();
      await deliveries.idle();
      for (const socket of wss.clients) socket.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await rootAgent.stop();
      await memberAgent.stop();
      sqlite.close();
      rmSync(base, { recursive: true, force: true });
    },
  });
}

/** A computer's channel opened by hand, to say exactly what the test needs. */
async function openRaw(cubicle, options = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${cubicle.port}/control`, {
    autoPong: false,
    ...options,
  });
  const received = [];
  const closed = new Promise((resolve) =>
    socket.once('close', (code, reason) =>
      resolve({ code, reason: String(reason) }),
    ),
  );

  socket.on('message', (data) => received.push(JSON.parse(String(data))));
  await new Promise((resolve) => {
    socket.once('open', resolve);
    socket.once('error', resolve);
    socket.once('close', resolve);
  });

  return {
    socket,
    received,
    closed,
    send(type, data) {
      const id = randomUUID();

      socket.send(JSON.stringify({ type, id, data }));
      return id;
    },
    async answer(id) {
      await waitFor(
        () => received.some((message) => message.id === id),
        `the answer to ${id}`,
      );
      return received.find((message) => message.id === id);
    },
  };
}

const hello = (spaces = []) => ({ protocol: 1, os: 'linux', spaces });
const announced = (id = MEMBER_SPACE, limits = {}) => ({
  id,
  name: 'Música',
  allowedKinds: [],
  maxBytes: null,
  maxFiles: null,
  maxFileBytes: null,
  state: 'ready',
  availableBytes: 1e12,
  ...limits,
});

test('Un archivo subido con la PC destino apagada se entrega al encenderla', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(600_000);

  try {
    // The computer said hello once, so the Root knows its Space, and went off.
    let member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the first hello');
    assert.equal(cubicle.memberSpaces.find(MEMBER_SPACE).length, 1);
    cubicle.stopMember(member);
    await waitFor(() => !cubicle.hub.isConnected(MEMBER_ID), 'the member off');

    const transferId = await cubicle.upload(file);
    const transfer = cubicle.transfer(transferId);

    // It is for the member, and it waits in the mailbox.
    assert.equal(transfer.destination_device_id, MEMBER_ID);
    assert.deepEqual(cubicle.mailbox(), [transfer.staging_object_key]);

    await cubicle.deliveries.tick();
    await cubicle.deliveries.idle();

    // Nothing was tried while it was off.
    const waiting = cubicle.job(transferId);

    assert.equal(waiting.attempt_count, 0);
    assert.equal(waiting.lease_owner, null);
    assert.equal(waiting.finished_at, null);
    assert.equal(cubicle.memberAgent.files().length, 0);

    // Turned on: its hello is all it takes.
    member = cubicle.startMember();
    await waitFor(() => cubicle.delivered(transferId), 'the delivery');
    // Until the Root answered its file.stored, which it does once done.
    await member.idle();

    assert.deepEqual(cubicle.memberAgent.files(), ['Viaje.mp4']);
    assert.equal(sha256(cubicle.memberAgent.read('Viaje.mp4')), sha256(file));

    const indexed = await cubicle.files.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
    );

    assert.deepEqual(
      indexed.items.map((entry) => entry.name),
      ['Viaje.mp4'],
    );
    assert.equal(indexed.items[0].state, 'live');
    // Taken out of the mailbox, its room let go, its job done.
    assert.deepEqual(cubicle.mailbox(), []);
    assert.equal(cubicle.transfer(transferId).staging_object_key, null);
    assert.ok(
      cubicle.one(
        'select released_at from storage_reservations where transfer_id = ?',
        transferId,
      ).released_at,
    );

    const done = cubicle.job(transferId);

    assert.equal(done.outcome, 'delivered');
    assert.equal(done.attempt_count, 1);
    assert.equal(done.lease_owner, null);
    // The Root never touched the member's Space: it was read from the Root.
    assert.deepEqual(cubicle.contentRanges, ['bytes=0-']);
    assert.deepEqual(cubicle.rootAgent.files(), []);
  } finally {
    await cubicle.stop();
  }
});

test('Una entrega cortada a la mitad sigue desde donde quedó', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(900_000);

  try {
    const member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the hello');

    // The first read of the file dies after 300 KB.
    cubicle.cutContentAfter = 300_000;

    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(() => cubicle.delivered(transferId), 'the delivery');
    await member.idle();

    assert.equal(cubicle.contentRanges.length, 2);
    assert.equal(cubicle.contentRanges[0], 'bytes=0-');

    // The second read starts past zero: what arrived was kept.
    const resumedAt = Number(
      /^bytes=(\d+)-$/.exec(cubicle.contentRanges[1])[1],
    );

    assert.ok(resumedAt > 0 && resumedAt <= 300_000, `resumed at ${resumedAt}`);
    assert.deepEqual(cubicle.memberAgent.files(), ['Viaje.mp4']);
    assert.equal(sha256(cubicle.memberAgent.read('Viaje.mp4')), sha256(file));
    assert.equal(cubicle.job(transferId).outcome, 'delivered');
  } finally {
    await cubicle.stop();
  }
});

test('Repetir la entrega no duplica el archivo ni lo vuelve a bajar', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(200_000);

  try {
    const member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the hello');

    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(() => cubicle.delivered(transferId), 'the delivery');

    const offer = {
      transferId,
      attempt: randomUUID(),
      spaceId: MEMBER_SPACE,
      path: 'Viaje.mp4',
      size: file.length,
      sha256: sha256(file),
    };

    // Offered again, twice at once: the computer finds it by its hash.
    await Promise.all([
      cubicle.hub.offer(MEMBER_ID, offer),
      cubicle.hub.offer(MEMBER_ID, offer),
    ]);
    await member.idle();
    // The Root hears it was stored again, which changes nothing.
    await cubicle.deliveries.complete(MEMBER_ID, {
      transferId,
      sha256: sha256(file),
      path: 'Viaje.mp4',
    });

    // The same file uploaded again as a new transfer: also one file.
    const again = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(() => cubicle.delivered(again), 'the second delivery');
    await member.idle();

    assert.deepEqual(cubicle.memberAgent.files(), ['Viaje.mp4']);
    // Read from the Root once, for the first delivery only.
    assert.deepEqual(cubicle.contentRanges, ['bytes=0-']);
    assert.equal(cubicle.job(transferId).outcome, 'delivered');
    assert.equal(cubicle.job(again).outcome, 'delivered');
    assert.deepEqual(cubicle.mailbox(), []);
  } finally {
    await cubicle.stop();
  }
});

test('Un espacio del Root detenido se espera sin gastar intentos, y se entrega al volver', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(100_000);

  try {
    cubicle.rootSpaceState = 'stopped';

    const transferId = await cubicle.upload(file, {
      spaceId: ROOT_SPACE,
      filename: 'Foto.jpg',
    });
    const before = Date.now();

    await cubicle.deliveries.tick();
    await cubicle.deliveries.idle();

    const waiting = cubicle.job(transferId);

    assert.equal(waiting.attempt_count, 0);
    assert.equal(waiting.last_error, 'space_unavailable');
    assert.ok(waiting.run_at >= before + cubicle.deliveries.waitingMs);
    assert.equal(cubicle.delivered(transferId), false);

    cubicle.rootSpaceState = 'ready';
    await cubicle.deliveries.tick(waiting.run_at);
    await cubicle.deliveries.idle();

    assert.equal(cubicle.delivered(transferId), true);
    assert.deepEqual(cubicle.rootAgent.files(), ['Foto.jpg']);
    assert.equal(sha256(cubicle.rootAgent.read('Foto.jpg')), sha256(file));

    await cubicle.files.syncRoot();
    const indexed = await cubicle.files.list(
      { via: 'local' },
      { spaceId: ROOT_SPACE, page: 1, pageSize: 100 },
    );

    assert.deepEqual(
      indexed.items.map((entry) => entry.name),
      ['Foto.jpg'],
    );
    assert.equal(indexed.items[0].state, 'live');
    assert.deepEqual(cubicle.mailbox(), []);
    assert.equal(cubicle.job(transferId).attempt_count, 1);
  } finally {
    await cubicle.stop();
  }
});

test('Una entrega que falla se reintenta con espera creciente y al final queda en el buzón', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(10_000);
  // A Space that answers, but breaks every time.
  const broken = createServer((_request, response) => {
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ code: 'incoming_failed' }));
  });

  await new Promise((resolve) => broken.listen(0, '127.0.0.1', resolve));

  try {
    cubicle.rootAgentOverride = {
      url: `http://127.0.0.1:${broken.address().port}`,
      token: TOKEN,
    };

    const transferId = await cubicle.upload(file, {
      spaceId: ROOT_SPACE,
      filename: 'a.txt',
    });
    const waits = [];
    let now = Date.now();

    cubicle.deliveries.clock = () => now;

    for (let attempt = 1; attempt <= 8; attempt++) {
      await cubicle.deliveries.tick(now);
      await cubicle.deliveries.idle();

      const job = cubicle.job(transferId);

      assert.equal(job.attempt_count, attempt);
      assert.equal(job.last_error, 'incoming_failed');
      if (job.finished_at !== null) break;

      waits.push(job.run_at - now);
      // Not before it is due.
      await cubicle.deliveries.tick(job.run_at - 1);
      await cubicle.deliveries.idle();
      assert.equal(cubicle.job(transferId).attempt_count, attempt);
      now = job.run_at;
    }

    assert.deepEqual(
      waits,
      [0.5, 1, 2, 4, 8, 16, 32].map((minutes) => minutes * MINUTE),
    );

    const failed = cubicle.job(transferId);

    assert.equal(failed.outcome, 'failed');
    // The file is not lost: it waits in the mailbox, with its room held.
    assert.deepEqual(cubicle.mailbox(), [
      cubicle.transfer(transferId).staging_object_key,
    ]);
    assert.equal(
      cubicle.one(
        'select released_at from storage_reservations where transfer_id = ?',
        transferId,
      ).released_at,
      null,
    );
    assert.equal(cubicle.deliveries.list({ via: 'local' })[0].state, 'failed');
  } finally {
    broken.closeAllConnections();
    await new Promise((resolve) => broken.close(resolve));
    await cubicle.stop();
  }
});

test('Un archivo con otro hash no se guarda en el destino ni se da por entregado', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(50_000);

  try {
    const transferId = await cubicle.upload(file, {
      spaceId: ROOT_SPACE,
      filename: 'b.bin',
    });
    const key = cubicle.transfer(transferId).staging_object_key;
    const corrupted = Buffer.from(file);

    // The copy in the mailbox went bad on the Root's disk.
    corrupted[100] ^= 0xff;
    writeFileSync(join(cubicle.storageRoot, 'mailbox', key), corrupted);

    await cubicle.deliveries.tick();
    await cubicle.deliveries.idle();

    const job = cubicle.job(transferId);

    assert.equal(job.last_error, 'checksum_mismatch');
    assert.equal(job.attempt_count, 1);
    assert.equal(job.finished_at, null);
    assert.deepEqual(cubicle.rootAgent.files(), []);
    assert.equal(cubicle.delivered(transferId), false);

    // A computer that says it kept something else is not believed.
    const member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the hello');

    const forMember = await cubicle.upload(file);

    await assert.rejects(
      cubicle.deliveries.complete(MEMBER_ID, {
        transferId: forMember,
        sha256: sha256(corrupted),
        path: 'Viaje.mp4',
      }),
      { code: 'checksum_mismatch' },
    );
    // And one file is nobody else's to report on.
    await assert.rejects(
      cubicle.deliveries.complete(MEMBER_ID, {
        transferId,
        sha256: sha256(file),
        path: 'b.bin',
      }),
      { code: 'transfer_not_found' },
    );
    assert.equal(cubicle.delivered(forMember), false);
    cubicle.stopMember(member);
  } finally {
    await cubicle.stop();
  }
});

test('Solo un equipo del cubículo abre el canal, y primero dice hola', async () => {
  const cubicle = await createCubicle();

  try {
    // A page in a browser.
    const page = await openRaw(cubicle, { origin: 'https://evil.example' });

    assert.deepEqual(await page.closed, { code: 1008, reason: 'origin' });

    // A machine of the tailnet that is not one of the cubicle's.
    cubicle.caller = { via: 'tailnet', address: '100.64.0.99', login: null };

    const stranger = await openRaw(cubicle);

    assert.deepEqual(await stranger.closed, {
      code: 1008,
      reason: 'device_not_registered',
    });

    // At the machine itself there is no other computer to be.
    cubicle.caller = { via: 'local' };
    assert.equal((await (await openRaw(cubicle)).closed).code, 1008);

    cubicle.caller = { via: 'tailnet', address: MEMBER_ADDRESS, login: null };

    const member = await openRaw(cubicle);
    const early = await member.answer(
      member.send('file.stored', {
        transferId: randomUUID(),
        sha256: '0'.repeat(64),
        path: 'x',
      }),
    );

    assert.deepEqual(early.error.code, 'hello_required');

    // A hello that describes Spaces that cannot be.
    const invalid = await member.answer(
      member.send('hello', hello([{ id: '../../x' }])),
    );

    assert.equal(invalid.error.code, 'message_invalid');

    const welcome = await member.answer(
      member.send('hello', hello([announced()])),
    );

    assert.deepEqual(welcome.data, {
      deviceId: MEMBER_ID,
      heartbeatMs: cubicle.hub.heartbeatMs,
    });
    assert.ok(cubicle.hub.isConnected(MEMBER_ID));

    const unknown = await member.answer(member.send('index.everything', {}));

    assert.equal(unknown.error.code, 'type_unknown');
    member.socket.close();

    // Another version of the protocol is let go, saying why.
    const old = await openRaw(cubicle);
    const refused = await old.answer(
      old.send('hello', { ...hello(), protocol: 2 }),
    );

    assert.equal(refused.error.code, 'protocol_unsupported');
    assert.deepEqual(await old.closed, {
      code: 1008,
      reason: 'protocol_unsupported',
    });

    // Something that is not the protocol at all.
    const noise = await openRaw(cubicle);

    noise.socket.send('hola');
    assert.equal((await noise.closed).code, 1003);
  } finally {
    await cubicle.stop();
  }
});

test('Revocar un equipo cierra su canal y un canal viejo no acepta mensajes', async () => {
  {
    const cubicle = await createCubicle();
    try {
      const member = await openRaw(cubicle);
      await member.answer(member.send('hello', hello([announced()])));
      cubicle.revoke(MEMBER_ID);
      assert.deepEqual(await member.closed, {
        code: 1008,
        reason: 'device_revoked',
      });
      assert.equal(cubicle.hub.isConnected(MEMBER_ID), false);
    } finally {
      await cubicle.stop();
    }
  }

  for (const [type, data] of [
    ['index.delta', {}],
    ['file.stored', {}],
    ['file.failed', {}],
  ]) {
    const cubicle = await createCubicle();
    try {
      const member = await openRaw(cubicle);
      await member.answer(member.send('hello', hello([announced()])));
      cubicle.run(
        'update devices set revoked_at = ? where id = ?',
        Date.now(),
        MEMBER_ID,
      );
      member.send(type, data);
      assert.deepEqual(await member.closed, {
        code: 1008,
        reason: 'device_revoked',
      });
    } finally {
      await cubicle.stop();
    }
  }
});

test('Desconectar un equipo publica files.changed para actualizar sus estados', async () => {
  const cubicle = await createCubicle();

  try {
    const member = await openRaw(cubicle);
    await member.answer(member.send('hello', hello([announced()])));
    cubicle.fileEvents.length = 0;
    member.socket.close();
    await member.closed;
    await waitFor(
      () => cubicle.fileEvents.some((event) => event.type === 'files.changed'),
      'files.changed after disconnect',
    );
  } finally {
    await cubicle.stop();
  }
});

test('Un delta del índice se reanuda tras reconectar sin perder ni duplicar archivos', async () => {
  const cubicle = await createCubicle();
  const epoch = randomUUID();
  const firstDelta = {
    spaceId: MEMBER_SPACE,
    epoch,
    cursor: 1,
    full: true,
    changes: [
      {
        kind: 'upsert',
        file: { path: 'Uno.txt', sizeBytes: 10, modifiedAt: 100 },
      },
    ],
  };

  try {
    const first = await openRaw(cubicle);

    await first.answer(first.send('hello', hello([announced()])));
    assert.deepEqual(
      (await first.answer(first.send('index.delta', firstDelta))).data,
      { cursor: 1 },
    );
    first.socket.close();
    await first.closed;

    const second = await openRaw(cubicle);

    await second.answer(second.send('hello', hello([announced()])));
    assert.deepEqual(
      (await second.answer(second.send('index.delta', firstDelta))).data,
      { cursor: 1 },
    );
    assert.deepEqual(
      (
        await second.answer(
          second.send('index.delta', {
            ...firstDelta,
            cursor: 2,
            full: false,
            changes: [
              {
                kind: 'upsert',
                file: { path: 'Dos.txt', sizeBytes: 20, modifiedAt: 200 },
              },
            ],
          }),
        )
      ).data,
      { cursor: 2 },
    );

    const listed = await cubicle.files.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
    );

    assert.deepEqual(listed.items.map((file) => file.name).sort(), [
      'Dos.txt',
      'Uno.txt',
    ]);
    assert.equal(
      cubicle.one('select count(*) as total from file_versions').total,
      2,
    );
    second.socket.close();
  } finally {
    await cubicle.stop();
  }
});

test('El archivo del buzón solo lo baja su destino, por rangos válidos', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(20_000);

  try {
    await cubicle.memberSpaces.replace(MEMBER_ID, [announced()]);

    const transferId = await cubicle.upload(file);
    const url = `${cubicle.apiUrl}/deliveries/${transferId}/content`;

    const part = await fetch(url, { headers: { range: 'bytes=1000-' } });

    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 1000-19999/20000`);
    assert.equal(part.headers.get('x-cubik-sha256'), sha256(file));
    assert.deepEqual(
      Buffer.from(await part.arrayBuffer()),
      file.subarray(1000),
    );

    for (const range of ['bytes=20000-', 'bytes=5-1', 'items=0-', 'bytes=-5']) {
      assert.equal(
        (await fetch(url, { headers: { range } })).status,
        416,
        range,
      );
    }

    // Another machine of the cubicle: as if there were no such file.
    cubicle.run(
      "insert into devices (id, user_id, kind, name, created_at) values ('7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21', ?, 'pc', 'Otra', 1)",
      OWNER_ID,
    );
    cubicle.run(
      "insert into device_endpoints (device_id, network_id, address) values ('7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21', 1, '100.64.0.3')",
    );
    cubicle.caller = { via: 'tailnet', address: '100.64.0.3', login: null };
    assert.equal((await fetch(url)).status, 404);

    cubicle.caller = { via: 'tailnet', address: '100.64.0.99', login: null };
    assert.equal((await fetch(url)).status, 403);
    cubicle.caller = { via: 'local' };
    assert.equal((await fetch(url)).status, 403);

    // Once delivered it is gone from the mailbox.
    cubicle.caller = { via: 'tailnet', address: MEMBER_ADDRESS, login: null };
    await cubicle.deliveries.tick();
    cubicle.startMember();
    await waitFor(() => cubicle.delivered(transferId), 'the delivery');
    assert.equal((await fetch(url)).status, 410);
  } finally {
    await cubicle.stop();
  }
});

test('Sin latido el Root suelta al equipo sin gastar el intento, y el equipo vuelve a conectarse', async () => {
  const cubicle = await createCubicle({ heartbeatMs: 100 });
  const file = randomBytes(10_000);

  try {
    // A computer that takes the offer and then goes silent.
    const silent = await openRaw(cubicle);

    await silent.answer(silent.send('hello', hello([announced()])));
    cubicle.fileEvents.length = 0;

    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(
      () =>
        silent.received.some((message) => message.type === 'file.available'),
      'the offer',
    );

    const offer = silent.received.find(
      (message) => message.type === 'file.available',
    );

    const { attempt, ...described } = offer.data;

    assert.deepEqual(described, {
      transferId,
      spaceId: MEMBER_SPACE,
      path: 'Viaje.mp4',
      size: file.length,
      sha256: sha256(file),
    });
    silent.socket.send(JSON.stringify({ type: 'ack', id: offer.id, data: {} }));
    await waitFor(
      () => cubicle.job(transferId).lease_owner !== null,
      'the lease',
    );
    assert.equal(cubicle.job(transferId).attempt_count, 1);
    // The offer names the attempt its answer has to name.
    assert.ok(cubicle.job(transferId).lease_owner.endsWith(`:${attempt}`));

    // It answers no ping: two beats later it is let go.
    assert.equal((await silent.closed).code, 1006);
    assert.ok(
      cubicle.fileEvents.some((event) => event.type === 'files.changed'),
    );
    await waitFor(
      () => cubicle.job(transferId).lease_owner === null,
      'the lease to go',
    );

    const released = cubicle.job(transferId);

    assert.equal(released.attempt_count, 0);
    assert.equal(released.last_error, 'disconnected');
    assert.equal(cubicle.hub.isConnected(MEMBER_ID), false);

    // The real computer: when its channel drops it opens it again by itself.
    const member = cubicle.startMember();

    await waitFor(() => cubicle.delivered(transferId), 'the delivery');
    for (const socket of cubicle.sockets) socket.terminate();
    await waitFor(() => !member.connected, 'the drop');
    await waitFor(async () => {
      await member.supervise(Date.now() + 1_000);
      return cubicle.hub.isConnected(MEMBER_ID);
    }, 'the reconnection');

    // A computer that leaves its cubicle closes the channel.
    cubicle.linked = false;
    await member.supervise();
    await waitFor(() => !cubicle.hub.isConnected(MEMBER_ID), 'the leave');
    await member.supervise(Date.now() + MINUTE);
    assert.equal(member.connected, false);
  } finally {
    await cubicle.stop();
  }
});

test('Al arrancar, el Root entrega lo que dejó la fase anterior y limpia el buzón', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(5_000);

  try {
    const transferId = await cubicle.upload(file, {
      spaceId: ROOT_SPACE,
      filename: 'viejo.txt',
    });

    // As a file staged before deliveries existed: no job.
    cubicle.run('delete from jobs');
    // A file nobody waits for, left by a crash right after a delivery.
    writeFileSync(join(cubicle.storageRoot, 'mailbox', 'abc123'), 'huérfano');
    // And one that is not the Root's to touch.
    writeFileSync(join(cubicle.storageRoot, 'mailbox', 'notas.txt'), 'x');

    await cubicle.deliveries.recover();

    assert.equal(cubicle.job(transferId).attempt_count, 0);
    assert.deepEqual(
      cubicle.mailbox().sort(),
      [cubicle.transfer(transferId).staging_object_key, 'notas.txt'].sort(),
    );

    // A lease left by the process before is nobody's now.
    cubicle.run(
      "update jobs set attempt_count = 1, started_at = 1, lease_owner = 'gone', lease_expires_at = 2",
    );
    await cubicle.deliveries.recover();

    const job = cubicle.job(transferId);

    assert.equal(job.lease_owner, null);
    assert.equal(job.attempt_count, 0);

    await cubicle.deliveries.tick();
    await cubicle.deliveries.idle();
    assert.equal(cubicle.delivered(transferId), true);
    assert.deepEqual(cubicle.rootAgent.files(), ['viejo.txt']);
  } finally {
    await cubicle.stop();
  }
});

test('La subida a un espacio de otro equipo se decide con lo que ese equipo anunció', async () => {
  const cubicle = await createCubicle();

  try {
    await cubicle.memberSpaces.replace(MEMBER_ID, [
      announced(MEMBER_SPACE, { maxFileBytes: 1_000, allowedKinds: ['audio'] }),
    ]);

    const create = (spaceId, filename, size) =>
      fetch(`${cubicle.apiUrl}/uploads`, {
        method: 'POST',
        headers: {
          ...TUS,
          'Upload-Length': String(size),
          'Upload-Metadata': metadata({ spaceId, filename }),
        },
      }).then(async (response) => ({
        status: response.status,
        code: (await response.json().catch(() => null))?.code ?? null,
      }));

    assert.deepEqual(await create(MEMBER_SPACE, 'a.mp3', 2_000), {
      status: 413,
      code: 'file_too_large',
    });
    assert.deepEqual(await create(MEMBER_SPACE, 'a.pdf', 100), {
      status: 415,
      code: 'kind_not_allowed',
    });
    assert.equal((await create(MEMBER_SPACE, 'a.mp3', 100)).status, 201);
    assert.equal(
      cubicle.one(
        "select destination_device_id from transfers where destination_relative_path = 'a.mp3'",
      ).destination_device_id,
      MEMBER_ID,
    );

    // Another computer with a Space of the same id: nobody can tell which.
    await cubicle.memberSpaces.replace('7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21', [
      announced(ROOT_SPACE),
    ]);
    assert.deepEqual(await create(ROOT_SPACE, 'b.mp3', 100), {
      status: 409,
      code: 'space_ambiguous',
    });

    // A computer taken off the cubicle is no destination.
    cubicle.run('update devices set revoked_at = 2 where id = ?', MEMBER_ID);
    assert.deepEqual(await create(MEMBER_SPACE, 'c.mp3', 100), {
      status: 404,
      code: 'space_not_found',
    });
  } finally {
    await cubicle.stop();
  }
});

test('Una entrega conserva su cuota al pasar de reserva a índice', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(80);

  try {
    await cubicle.memberSpaces.replace(MEMBER_ID, [
      announced(MEMBER_SPACE, { maxBytes: 100 }),
    ]);
    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.complete(MEMBER_ID, {
      transferId,
      sha256: sha256(file),
      path: 'Viaje.mp4',
    });

    const response = await fetch(`${cubicle.apiUrl}/uploads`, {
      method: 'POST',
      headers: {
        ...TUS,
        'Upload-Length': '30',
        'Upload-Metadata': metadata({
          spaceId: MEMBER_SPACE,
          filename: 'otro.bin',
        }),
      },
    });

    assert.equal(response.status, 507);
    assert.equal((await response.json()).code, 'quota_exceeded');
    const locationId = cubicle.transfer(transferId).destination_location_id;
    assert.equal(cubicle.files.indexedBytes(locationId), 80);
    await cubicle.files.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'Viaje.mp4', sizeBytes: 80, modifiedAt: Date.now() },
        },
      ],
    });
    assert.equal(
      cubicle.one(
        'select count(*) as total from files where deleted_at is null',
      ).total,
      1,
    );
    assert.ok(
      cubicle.one(
        'select released_at from storage_reservations where transfer_id = ?',
        transferId,
      ).released_at,
    );
  } finally {
    await cubicle.stop();
  }
});

test('Mientras el destino lee el archivo el intento sigue vivo, y uno colgado acaba contando', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(300_000);

  try {
    const silent = await openRaw(cubicle);

    await silent.answer(silent.send('hello', hello([announced()])));

    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(
      () =>
        silent.received.some((message) => message.type === 'file.available'),
      'the offer',
    );

    const offer = silent.received.find(
      (message) => message.type === 'file.available',
    );

    silent.socket.send(JSON.stringify({ type: 'ack', id: offer.id, data: {} }));
    await waitFor(
      () => cubicle.job(transferId).lease_owner !== null,
      'the lease',
    );

    let now = Date.now();

    cubicle.deliveries.clock = () => now;

    const content = await cubicle.deliveries.openContent(
      transferId,
      cubicle.caller,
      'bytes=0-',
    );

    // Two minutes into reading it, the attempt still holds its job.
    now += 2 * MINUTE;

    const chunks = [];

    for await (const chunk of content.stream) chunks.push(chunk);

    assert.equal(sha256(Buffer.concat(chunks)), sha256(file));
    assert.equal(
      cubicle.job(transferId).lease_expires_at,
      now + cubicle.deliveries.leaseMs,
    );

    // It then hangs without a word: once its lease runs out it counts as a
    // failed attempt and waits before the next one.
    now += cubicle.deliveries.leaseMs;
    await cubicle.deliveries.tick(now);

    const job = cubicle.job(transferId);

    assert.equal(job.lease_owner, null);
    assert.equal(job.attempt_count, 1);
    assert.equal(job.last_error, 'attempt_timed_out');
    assert.equal(job.run_at, now + cubicle.deliveries.baseBackoffMs);
    silent.socket.terminate();
  } finally {
    await cubicle.stop();
  }
});

test('Si el equipo reconecta antes de que el Root suelte su canal viejo, el intento se suelta sin contar y un informe viejo no cuenta', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(10_000);

  try {
    const first = await openRaw(cubicle);

    await first.answer(first.send('hello', hello([announced()])));

    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(
      () => first.received.some((message) => message.type === 'file.available'),
      'the first offer',
    );

    const oldOffer = first.received.find(
      (message) => message.type === 'file.available',
    );

    first.socket.send(
      JSON.stringify({ type: 'ack', id: oldOffer.id, data: {} }),
    );
    assert.equal(cubicle.job(transferId).attempt_count, 1);

    // The same computer opens a new channel while the old one still looks
    // alive to the Root: the old one is let go, and so is its attempt, at
    // once and without counting it.
    const second = await openRaw(cubicle);

    assert.deepEqual(await first.closed, { code: 4000, reason: 'replaced' });

    const released = cubicle.job(transferId);

    assert.equal(released.lease_owner, null);
    assert.equal(released.attempt_count, 0);
    assert.equal(released.last_error, 'disconnected');

    // Its hello makes the file due again, as a new attempt.
    await second.answer(second.send('hello', hello([announced()])));
    await waitFor(
      () =>
        second.received.some((message) => message.type === 'file.available'),
      'the second offer',
    );

    const newOffer = second.received.find(
      (message) => message.type === 'file.available',
    );

    second.socket.send(
      JSON.stringify({ type: 'ack', id: newOffer.id, data: {} }),
    );
    assert.notEqual(newOffer.data.attempt, oldOffer.data.attempt);
    assert.ok(
      cubicle.job(transferId).lease_owner.endsWith(`:${newOffer.data.attempt}`),
    );

    // A late report about the first attempt changes nothing.
    const late = await second.answer(
      second.send('file.failed', {
        transferId,
        attempt: oldOffer.data.attempt,
        code: 'name_taken',
        kind: 'permanent',
      }),
    );

    assert.deepEqual(late.data, { finished: false });

    const still = cubicle.job(transferId);

    assert.equal(still.finished_at, null);
    assert.equal(still.attempt_count, 1);
    assert.ok(still.lease_owner.endsWith(`:${newOffer.data.attempt}`));

    // A report without the attempt it is about is not the protocol.
    const unnamed = await second.answer(
      second.send('file.failed', {
        transferId,
        code: 'name_taken',
        kind: 'permanent',
      }),
    );

    assert.equal(unnamed.error.code, 'message_invalid');

    // The one about this attempt does, and the Root says it gave up.
    const current = await second.answer(
      second.send('file.failed', {
        transferId,
        attempt: newOffer.data.attempt,
        code: 'name_taken',
        kind: 'permanent',
      }),
    );

    assert.deepEqual(current.data, { finished: true });
    assert.equal(cubicle.job(transferId).outcome, 'failed');
    // Kept in the mailbox: nothing was delivered.
    assert.equal(cubicle.mailbox().length, 1);
  } finally {
    await cubicle.stop();
  }
});

test('Un equipo que reconecta a mitad de una entrega informa después de su hola, y el informe no se pierde', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(50_000);

  try {
    const member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the hello');

    let openContent;

    cubicle.contentGate = new Promise((resolve) => {
      openContent = resolve;
    });

    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(() => cubicle.contentRanges.length === 1, 'the download');

    // The Root takes its time with the next hello.
    let answerHello;
    const helloGate = new Promise((resolve) => {
      answerHello = resolve;
    });
    const replace = cubicle.memberSpaces.replace.bind(cubicle.memberSpaces);

    cubicle.memberSpaces.replace = async (...args) => {
      await helloGate;
      return replace(...args);
    };

    // The channel drops and the computer opens it again by itself.
    for (const socket of cubicle.sockets) socket.terminate();
    await waitFor(() => !member.connected, 'the drop');
    await waitFor(async () => {
      if (!member.connected) await member.supervise(Date.now() + 1_000);
      return member.connected;
    }, 'the reconnection');

    // The file arrives in full while the new hello is unanswered.
    openContent();
    await waitFor(
      () => cubicle.memberAgent.files().includes('Viaje.mp4'),
      'the file in the Space',
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(cubicle.delivered(transferId), false);

    answerHello();
    await waitFor(() => cubicle.delivered(transferId), 'the delivery');
    await member.idle();

    // Nothing the computer said was refused for coming before its hello.
    assert.deepEqual(cubicle.refused, []);
    // Read from the Root once.
    assert.deepEqual(cubicle.contentRanges, ['bytes=0-']);
    assert.deepEqual(cubicle.memberAgent.files(), ['Viaje.mp4']);
    assert.equal(cubicle.job(transferId).outcome, 'delivered');
  } finally {
    await cubicle.stop();
  }
});

test('Cuando el Root renuncia a un archivo, lo que llegó al destino se borra', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(30_000);
  const partials = (agent) =>
    existsSync(join(agent.folder, INCOMING_FOLDER))
      ? readdirSync(join(agent.folder, INCOMING_FOLDER))
      : [];
  // Every name the file could take is the person's already.
  const fill = (folder) => {
    writeFileSync(join(folder, 'Viaje.mp4'), 'de la persona');
    for (let index = 2; index <= 100; index++) {
      writeFileSync(join(folder, `Viaje (${index}).mp4`), 'de la persona');
    }
  };

  try {
    fill(cubicle.memberAgent.folder);
    fill(cubicle.rootAgent.folder);

    // To another computer: it reads the whole file, the Space cannot name
    // it, the Root gives up, and the computer drops what it kept.
    const member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the hello');

    const forMember = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(
      () => cubicle.job(forMember).outcome === 'failed',
      'the member to give up',
    );
    await member.idle();

    assert.equal(cubicle.job(forMember).last_error, 'name_taken');
    assert.deepEqual(cubicle.contentRanges, ['bytes=0-']);
    assert.deepEqual(partials(cubicle.memberAgent), []);

    // Into a Space of the Root: the same.
    const forRoot = await cubicle.upload(file, { spaceId: ROOT_SPACE });

    await cubicle.deliveries.tick();
    await cubicle.deliveries.idle();

    assert.equal(cubicle.job(forRoot).outcome, 'failed');
    assert.equal(cubicle.job(forRoot).last_error, 'name_taken');
    assert.deepEqual(partials(cubicle.rootAgent), []);

    // Both files stay in the mailbox, and the person's files as they were.
    assert.equal(cubicle.mailbox().length, 2);
    assert.equal(
      readFileSync(join(cubicle.memberAgent.folder, 'Viaje.mp4'), 'utf8'),
      'de la persona',
    );
  } finally {
    await cubicle.stop();
  }
});

test('Tras reiniciar el Root recuerda los espacios de los otros equipos y acepta subidas a uno apagado', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(5_000);
  const path = join(cubicle.base, 'data', 'member-spaces.json');

  try {
    const member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the hello');
    cubicle.stopMember(member);
    await waitFor(() => !cubicle.hub.isConnected(MEMBER_ID), 'the member off');

    // Kept only to its owner.
    assert.equal(statSync(path).mode & 0o777, 0o600);

    // The Root starts again: what it knows of the other computers comes back
    // from the disk alone, with the member still off.
    const reread = await MemberSpacesStore.initialize(path);

    assert.deepEqual(reread.find(MEMBER_SPACE), [
      { deviceId: MEMBER_ID, space: announced(MEMBER_SPACE) },
    ]);

    cubicle.uploads.onModuleDestroy();
    cubicle.uploads = new UploadsService(
      cubicle.database,
      { storageRoot: cubicle.storageRoot },
      { getOwnerId: () => OWNER_ID },
      cubicle.rootSpaces,
      reread,
    );

    const transferId = await cubicle.upload(file);

    assert.equal(cubicle.transfer(transferId).destination_device_id, MEMBER_ID);
    assert.equal(cubicle.job(transferId).attempt_count, 0);

    // A file that cannot be read is started over, and does not stop the Root.
    writeFileSync(path, '{ esto no es');

    const broken = await MemberSpacesStore.initialize(path);

    assert.deepEqual(broken.find(MEMBER_SPACE), []);
  } finally {
    await cubicle.stop();
  }
});

test('Una oferta repetida mientras el equipo aún recibe se responde con el intento nuevo', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(20_000);
  const folder = cubicle.memberAgent.folder;

  try {
    // The Space will not be able to name it: the answer is a failure, and
    // only one about the current attempt ends the delivery.
    writeFileSync(join(folder, 'Viaje.mp4'), 'de la persona');
    for (let index = 2; index <= 100; index++) {
      writeFileSync(join(folder, `Viaje (${index}).mp4`), 'de la persona');
    }

    const member = cubicle.startMember();

    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the hello');

    let openContent;

    cubicle.contentGate = new Promise((resolve) => {
      openContent = resolve;
    });

    const transferId = await cubicle.upload(file);

    await cubicle.deliveries.tick();
    await waitFor(() => cubicle.contentRanges.length === 1, 'the download');

    const firstLease = cubicle.job(transferId).lease_owner;

    // The channel drops while the file is being read. Back on, the Root
    // offers it again as a new attempt; the computer is still on the first.
    for (const socket of cubicle.sockets) socket.terminate();
    await waitFor(() => !member.connected, 'the drop');
    await waitFor(async () => {
      if (!member.connected) await member.supervise(Date.now() + 1_000);
      const lease = cubicle.job(transferId).lease_owner;

      return lease !== null && lease !== firstLease;
    }, 'the second attempt');

    openContent();
    await waitFor(
      () => cubicle.job(transferId).outcome === 'failed',
      'the Root to give up',
    );
    await member.idle();

    const job = cubicle.job(transferId);

    assert.equal(job.last_error, 'name_taken');
    assert.equal(job.attempt_count, 1);
    // Read once, and what arrived is gone with it.
    assert.deepEqual(cubicle.contentRanges, ['bytes=0-']);
    assert.deepEqual(readdirSync(join(folder, INCOMING_FOLDER)), []);
  } finally {
    await cubicle.stop();
  }
});

test('Crear un espacio anuncia hello al Root sin esperar spacesCheckMs', async () => {
  const cubicle = await createCubicle();
  try {
    const member = cubicle.startMember();
    member.spacesCheckMs = 24 * 60 * 60 * 1000;
    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the first hello');

    const added = spaceOf('c47ccc543bb0', 'Documentos');
    cubicle.memberSpaceService.create(added);

    await waitFor(
      () => cubicle.memberSpaces.find(added.id).length === 1,
      'the immediate Space hello',
    );
    assert.equal(
      cubicle.memberSpaces.find(added.id)[0].space.name,
      'Documentos',
    );
  } finally {
    await cubicle.stop();
  }
});

test('Un espacio recién creado llega como listo sin esperar spacesCheckMs', async () => {
  const cubicle = await createCubicle();
  try {
    const member = cubicle.startMember();
    member.spacesCheckMs = 24 * 60 * 60 * 1000;
    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the first hello');

    const added = spaceOf('d58ddd654cc1', 'Videos', { state: 'starting' });
    cubicle.memberSpaceService.create(added);
    await waitFor(
      () => cubicle.memberSpaces.find(added.id)[0]?.space.state === 'starting',
      'the Space announced while it starts',
    );

    // The Space finishes starting on its own: nothing announces that.
    added.state = 'ready';
    await member.supervise();

    await waitFor(
      () => cubicle.memberSpaces.find(added.id)[0]?.space.state === 'ready',
      'the Space announced as ready',
    );
  } finally {
    await cubicle.stop();
  }
});

test('Reintentar una entrega fallida la entrega y deja una sola copia', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(20_000);

  try {
    const transferId = await cubicle.upload(file, {
      spaceId: ROOT_SPACE,
      filename: 'reintento.bin',
    });
    cubicle.run(
      "update jobs set attempt_count = max_attempts, finished_at = ?, outcome = 'failed', last_error = 'incoming_failed' where transfer_id = ?",
      Date.now(),
      transferId,
    );

    await cubicle.deliveries.retry(transferId, { via: 'local' });
    await cubicle.deliveries.idle();
    await waitFor(() => cubicle.delivered(transferId), 'the retried delivery');

    assert.deepEqual(cubicle.rootAgent.files(), ['reintento.bin']);
    assert.deepEqual(cubicle.mailbox(), []);
    assert.equal(cubicle.job(transferId).attempt_count, 1);
  } finally {
    await cubicle.stop();
  }
});

test('Reintentar sin el archivo en el buzón no reactiva el trabajo', async () => {
  const cubicle = await createCubicle();

  try {
    const transferId = await cubicle.upload(randomBytes(1000), {
      spaceId: ROOT_SPACE,
      filename: 'perdido.bin',
    });
    const key = cubicle.transfer(transferId).staging_object_key;
    cubicle.run(
      "update jobs set attempt_count = max_attempts, finished_at = ?, outcome = 'failed', last_error = 'mailbox_missing' where transfer_id = ?",
      Date.now(),
      transferId,
    );
    rmSync(join(cubicle.storageRoot, 'mailbox', key));

    await assert.rejects(
      cubicle.deliveries.retry(transferId, { via: 'local' }),
      { code: 'mailbox_missing' },
    );
    assert.equal(cubicle.job(transferId).outcome, 'failed');
  } finally {
    await cubicle.stop();
  }
});

test('Descartar libera la reserva, borra el buzón y no entrega después', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(4000);

  try {
    cubicle.rootSpaces.list = async () => [
      spaceOf(ROOT_SPACE, 'Fotos', { maxBytes: file.length }),
    ];
    const transferId = await cubicle.upload(file, {
      spaceId: ROOT_SPACE,
      filename: 'descartado.bin',
    });
    cubicle.run(
      "update jobs set attempt_count = max_attempts, finished_at = ?, outcome = 'failed', last_error = 'incoming_failed' where transfer_id = ?",
      Date.now(),
      transferId,
    );
    const createAnother = () =>
      fetch(`${cubicle.apiUrl}/uploads`, {
        method: 'POST',
        headers: {
          ...TUS,
          'Upload-Length': String(file.length),
          'Upload-Metadata': metadata({
            spaceId: ROOT_SPACE,
            filename: 'ahora-cabe.bin',
          }),
        },
      });

    assert.equal((await createAnother()).status, 507);
    await cubicle.deliveries.discard(transferId, { via: 'local' });
    assert.equal((await createAnother()).status, 201);
    await cubicle.deliveries.tick();
    await cubicle.deliveries.idle();

    assert.deepEqual(cubicle.mailbox(), []);
    assert.equal(cubicle.rootAgent.files().includes('descartado.bin'), false);
    assert.ok(cubicle.transfer(transferId).canceled_at);
    assert.ok(
      cubicle.one(
        'select released_at from storage_reservations where transfer_id = ?',
        transferId,
      ).released_at,
    );
  } finally {
    await cubicle.stop();
  }
});

test('Descartar una entrega en curso responde delivery_in_progress', async () => {
  const cubicle = await createCubicle();

  try {
    const transferId = await cubicle.upload(randomBytes(2000), {
      spaceId: ROOT_SPACE,
      filename: 'ocupado.bin',
    });
    const now = Date.now();
    cubicle.run(
      "update jobs set attempt_count = 1, started_at = ?, lease_owner = 'test:attempt', lease_expires_at = ? where transfer_id = ?",
      now,
      now + 60_000,
      transferId,
    );

    await assert.rejects(
      cubicle.deliveries.discard(transferId, { via: 'local' }),
      { code: 'delivery_in_progress' },
    );
    assert.equal(cubicle.transfer(transferId).canceled_at, null);
  } finally {
    await cubicle.stop();
  }
});

test('Un equipo ajeno no ve ni cambia entregas de otros', async () => {
  const cubicle = await createCubicle();
  const strangerId = randomUUID();
  const stranger = { via: 'tailnet', address: '100.64.0.88', login: null };

  try {
    cubicle.run(
      "insert into devices (id, user_id, kind, name, created_at) values (?, ?, 'pc', 'Ajeno', ?)",
      strangerId,
      OWNER_ID,
      Date.now(),
    );
    cubicle.run(
      'insert into device_endpoints (device_id, network_id, address) values (?, 1, ?)',
      strangerId,
      stranger.address,
    );
    const transferId = await cubicle.upload(randomBytes(1000), {
      spaceId: ROOT_SPACE,
      filename: 'privado.bin',
    });
    cubicle.run(
      "update jobs set attempt_count = max_attempts, finished_at = ?, outcome = 'failed', last_error = 'incoming_failed' where transfer_id = ?",
      Date.now(),
      transferId,
    );

    assert.deepEqual(cubicle.deliveries.list(stranger), []);
    await assert.rejects(cubicle.deliveries.retry(transferId, stranger), {
      code: 'transfer_not_found',
    });
    await assert.rejects(cubicle.deliveries.discard(transferId, stranger), {
      code: 'transfer_not_found',
    });
  } finally {
    await cubicle.stop();
  }
});

test('Descartar un pending real con cero intentos termina el trabajo', async () => {
  const cubicle = await createCubicle();
  try {
    const transferId = await cubicle.upload(randomBytes(1200), {
      spaceId: ROOT_SPACE,
      filename: 'pendiente.bin',
    });

    assert.equal(cubicle.job(transferId).attempt_count, 0);
    await cubicle.deliveries.discard(transferId, { via: 'local' });

    assert.equal(cubicle.job(transferId).outcome, 'discarded');
    assert.ok(cubicle.job(transferId).finished_at);
    assert.ok(cubicle.transfer(transferId).canceled_at);
    assert.deepEqual(cubicle.mailbox(), []);
  } finally {
    await cubicle.stop();
  }
});

test('Si lease llega antes del descarte solo la entrega gana', async () => {
  const cubicle = await createCubicle();
  try {
    const transferId = await cubicle.upload(randomBytes(1300), {
      spaceId: ROOT_SPACE,
      filename: 'carrera-lease.bin',
    });
    cubicle.deliveries.beforeDiscardTransition = () => {
      assert.ok(
        cubicle.deliveries.lease(cubicle.job(transferId).id, Date.now()),
      );
    };

    await assert.rejects(
      cubicle.deliveries.discard(transferId, { via: 'local' }),
      { code: 'delivery_in_progress' },
    );
    assert.equal(cubicle.transfer(transferId).canceled_at, null);
    assert.notEqual(cubicle.job(transferId).lease_owner, null);
  } finally {
    await cubicle.stop();
  }
});

test('Un retry que cruza con discard deja el trabajo descartado', async () => {
  const cubicle = await createCubicle();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();

  try {
    const transferId = await cubicle.upload(randomBytes(1400), {
      spaceId: ROOT_SPACE,
      filename: 'carrera-retry.bin',
    });
    cubicle.run(
      "update jobs set attempt_count = max_attempts, finished_at = ?, outcome = 'failed', last_error = 'incoming_failed' where transfer_id = ?",
      Date.now(),
      transferId,
    );
    cubicle.deliveries.beforeRetryTransition = async () => {
      entered.resolve();
      await release.promise;
    };

    const retrying = cubicle.deliveries.retry(transferId, { via: 'local' });
    await entered.promise;
    await cubicle.deliveries.discard(transferId, { via: 'local' });
    release.resolve();

    await assert.rejects(retrying, { code: 'delivery_not_failed' });
    assert.equal(cubicle.job(transferId).outcome, 'discarded');
    assert.ok(cubicle.transfer(transferId).canceled_at);
  } finally {
    release.resolve();
    await cubicle.stop();
  }
});

test('Un file.stored tardío tras descartar no entrega ni indexa', async () => {
  const cubicle = await createCubicle();
  const file = randomBytes(1500);

  try {
    const transferId = await cubicle.upload(file, {
      spaceId: ROOT_SPACE,
      filename: 'tardio.bin',
    });
    const destination = cubicle.transfer(transferId).destination_device_id;

    await cubicle.deliveries.discard(transferId, { via: 'local' });
    await cubicle.deliveries.complete(destination, {
      transferId,
      attempt: randomUUID(),
      sha256: sha256(file),
      path: 'tardio.bin',
    });

    assert.equal(cubicle.transfer(transferId).delivered_at, null);
    assert.equal(cubicle.job(transferId).outcome, 'discarded');
    const indexed = await cubicle.files.list(
      { via: 'local' },
      { spaceId: ROOT_SPACE, page: 1, pageSize: 100 },
    );
    assert.equal(
      indexed.items.some((item) => item.name === 'tardio.bin'),
      false,
    );
  } finally {
    await cubicle.stop();
  }
});

test('Un dispositivo revocado recibe 403 al actuar sobre una entrega', async () => {
  const cubicle = await createCubicle();
  try {
    const transferId = await cubicle.upload(randomBytes(1600), {
      spaceId: ROOT_SPACE,
      filename: 'revocado.bin',
    });
    cubicle.run(
      "update jobs set attempt_count = max_attempts, finished_at = ?, outcome = 'failed', last_error = 'incoming_failed' where transfer_id = ?",
      Date.now(),
      transferId,
    );
    cubicle.revoke(MEMBER_ID);

    await assert.rejects(cubicle.deliveries.retry(transferId, cubicle.caller), {
      code: 'device_not_registered',
      status: 403,
    });
  } finally {
    await cubicle.stop();
  }
});

test('El planificador no toma un trabajo cuyo envío está cancelado', async () => {
  const cubicle = await createCubicle();
  try {
    const transferId = await cubicle.upload(randomBytes(1250), {
      spaceId: ROOT_SPACE,
      filename: 'cancelado.bin',
    });
    cubicle.run(
      'update transfers set canceled_at = ? where id = ?',
      Date.now(),
      transferId,
    );

    assert.equal(
      cubicle.deliveries.lease(cubicle.job(transferId).id, Date.now()),
      null,
    );
    assert.equal(cubicle.job(transferId).attempt_count, 0);
  } finally {
    await cubicle.stop();
  }
});

test('Un espacio miembro ejecuta movimientos y papelera por el canal de control', async () => {
  const cubicle = await createCubicle();
  try {
    writeFileSync(join(cubicle.memberAgent.folder, 'Remoto.txt'), 'remoto');
    const member = cubicle.startMember();
    await waitFor(() => cubicle.hub.isConnected(MEMBER_ID), 'the member hello');
    await waitFor(
      async () =>
        (
          await cubicle.files.list(
            { via: 'local' },
            { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
          )
        ).total === 1,
      'the member index',
    );

    const original = (
      await cubicle.files.list(
        { via: 'local' },
        { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
      )
    ).items[0];
    const moved = await cubicle.files.moveFile(
      original.id,
      { folder: 'Carpeta' },
      { via: 'local' },
    );
    assert.ok(moved.id.includes(':'));
    assert.equal(
      readFileSync(
        join(cubicle.memberAgent.folder, 'Carpeta', 'Remoto.txt'),
        'utf8',
      ),
      'remoto',
    );

    await cubicle.files.trashFile(moved.id, { via: 'local' }, 10_000);
    assert.equal(
      (
        await cubicle.files.list(
          { via: 'local' },
          { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
        )
      ).total,
      0,
    );
    const trash = await cubicle.files.listTrash({ via: 'local' });
    assert.equal(trash.length, 1);
    assert.match(trash[0].id, /^trash:[a-f0-9]{64}$/);

    const restored = await cubicle.files.restoreFile(trash[0].id, {
      via: 'local',
    });
    assert.ok(restored.id.includes(':'));
    assert.equal(restored.folder, 'Carpeta');
    assert.equal(
      readFileSync(
        join(cubicle.memberAgent.folder, 'Carpeta', 'Remoto.txt'),
        'utf8',
      ),
      'remoto',
    );
    await member.idle();
  } finally {
    await cubicle.stop();
  }
});

test('Un dueño con código anterior responde owner_outdated', async () => {
  const cubicle = await createCubicle();
  try {
    const remote = await openRaw(cubicle);
    const helloId = remote.send('hello', hello([announced()]));
    assert.equal((await remote.answer(helloId)).type, 'ack');
    await cubicle.files.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'Antiguo.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    const file = (
      await cubicle.files.list(
        { via: 'local' },
        { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
      )
    ).items[0];
    const moving = cubicle.files.moveFile(
      file.id,
      { name: 'Nuevo.txt' },
      { via: 'local' },
    );
    await waitFor(
      () =>
        remote.received.some((message) => message.type === 'file.operation'),
      'the file operation',
    );
    const operation = remote.received.find(
      (message) => message.type === 'file.operation',
    );
    remote.socket.send(
      JSON.stringify({
        type: 'ack',
        id: operation.id,
        error: { code: 'type_unknown', message: 'refused' },
      }),
    );
    await assert.rejects(moving, (error) => error.code === 'owner_outdated');
  } finally {
    await cubicle.stop();
  }
});
