import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/modules/events/${path}`), name);

const EventsService = await load('events.service.js', 'EventsService');
const EventsGateway = await load('events.gateway.js', 'EventsGateway');
const isSameOrigin = await load('events.gateway.js', 'isSameOrigin');
const EventsWatcher = await load('events.watcher.js', 'EventsWatcher');

const LINK = { type: 'root.link', data: { reachable: true } };
const STATUS = {
  type: 'system.status',
  data: { tailscale: 'connected', tailnetHttps: true },
};

/** A socket as the gateway sees it, remembering what it was told. */
function createClient() {
  const client = {
    readyState: 1,
    sent: [],
    closed: null,
    send: (text) => client.sent.push(JSON.parse(text)),
    ping() {},
    terminate() {},
    close: (code) => (client.closed = code),
    on() {},
  };

  return client;
}

const browser = (origin, host = 'localhost') => ({ headers: { origin, host } });

test('Quien llega recibe los estados ya conocidos y luego cada evento', () => {
  const events = new EventsService();
  const demand = [];
  const early = [];
  const late = [];

  events.onDemand((active) => demand.push(active));

  const leave = events.subscribe((event) => early.push(event));

  events.publish(STATUS);
  events.publish({ type: 'spaces.changed' });

  // A notice is of its moment. A state is still true for whoever comes later.
  const leaveLate = events.subscribe((event) => late.push(event));

  assert.deepEqual(early, [STATUS, { type: 'spaces.changed' }]);
  assert.deepEqual(late, [STATUS]);

  leave();
  leave();
  assert.deepEqual(demand, [true]);
  leaveLate();
  assert.deepEqual(demand, [true, false]);

  // With nobody listening the states stop being kept fresh, so they are let go.
  const again = [];

  events.subscribe((event) => again.push(event));
  assert.deepEqual(again, []);
});

test('Solo la propia página del dashboard puede escuchar', () => {
  assert.equal(isSameOrigin(undefined, 'localhost'), true);
  assert.equal(isSameOrigin('http://localhost:8080', 'localhost'), true);
  assert.equal(isSameOrigin('http://localhost:5173', 'localhost:5173'), true);
  assert.equal(
    isSameOrigin('https://pc.tail1234.ts.net', 'pc.tail1234.ts.net'),
    true,
  );
  assert.equal(isSameOrigin('https://evil.example', 'localhost'), false);
  assert.equal(
    isSameOrigin('http://localhost.evil.example', 'localhost'),
    false,
  );
  assert.equal(isSameOrigin('null', 'localhost'), false);
  assert.equal(isSameOrigin('http://localhost', undefined), false);

  const events = new EventsService();
  const gateway = new EventsGateway(events);
  const page = createClient();
  const stranger = createClient();

  gateway.handleConnection(page, browser('http://localhost:8080'));
  gateway.handleConnection(stranger, browser('https://evil.example'));
  events.publish(LINK);

  assert.equal(stranger.closed, 1008);
  assert.deepEqual(stranger.sent, []);
  assert.deepEqual(page.sent, [LINK]);

  // The socket closing is what ends it, for the page and for the stranger.
  gateway.handleDisconnect(stranger);
  gateway.handleDisconnect(page);
  events.publish({ type: 'spaces.changed' });
  assert.deepEqual(page.sent, [LINK]);

  gateway.onModuleDestroy();
});

/** The services the watcher looks at, answering whatever `world` holds. */
function createWatcher(world) {
  const events = new EventsService();
  const watcher = new EventsWatcher(
    events,
    {
      getStatus: async () => ({ ...world.status, database: 'ready' }),
      getReadiness: async () => world.readiness,
    },
    { getState: () => ({ role: world.role }) },
    { list: async () => world.spaces },
    { list: async () => world.devices },
    {
      getLink: async () => world.link,
      requestRoot: async (path) => ({
        body:
          path === '/deliveries/revision'
            ? { revision: world.deliveryRevision ?? 1 }
            : { revision: world.fileRevision ?? 1 },
      }),
    },
    {
      list: async () => {
        if (world.rootSpaces instanceof Error) throw world.rootSpaces;
        return world.rootSpaces;
      },
    },
  );

  watcher.intervals = { local: 5, root: 5 };
  watcher.onModuleInit();

  return { events, watcher };
}

test('El vigilante solo habla cuando algo cambia, y solo si alguien escucha', async () => {
  const world = {
    role: 'member',
    status: { tailscale: 'connected', tailnetHttps: null },
    readiness: { status: 'ready' },
    spaces: [],
    devices: [],
    link: { reachable: true },
    rootSpaces: [{ id: 'a25aaa321ffe', state: 'ready' }],
  };
  let looks = 0;
  const { events, watcher } = createWatcher({
    ...world,
    // Counts the looks without getting in their way.
    get spaces() {
      looks++;
      return world.spaces;
    },
    get status() {
      return world.status;
    },
    get link() {
      return world.link;
    },
    get rootSpaces() {
      return world.rootSpaces;
    },
    get devices() {
      return world.devices;
    },
  });
  const received = [];

  await sleep(30);
  assert.equal(looks, 0, 'nothing is watched for nobody');

  const leave = events.subscribe((event) => received.push(event));

  // States are said once known. Nothing "changed": there was nothing before.
  await sleep(40);
  assert.deepEqual(
    received.toSorted((a, b) => a.type.localeCompare(b.type)),
    [
      { type: 'root.link', data: { reachable: true } },
      {
        type: 'system.status',
        data: { tailscale: 'connected', tailnetHttps: null },
      },
    ],
  );

  received.length = 0;
  world.status = { tailscale: 'needs_login', tailnetHttps: null };
  world.spaces = [{ id: 'b00000000001' }];
  world.devices = [{ id: 'x', online: false }];
  world.link = { reachable: false };
  world.rootSpaces = new Error('root_unreachable');
  await sleep(40);

  assert.deepEqual(
    received.toSorted((a, b) => a.type.localeCompare(b.type)),
    [
      { type: 'root-spaces.changed' },
      { type: 'root.link', data: { reachable: false } },
      { type: 'spaces.changed' },
      {
        type: 'system.status',
        data: { tailscale: 'needs_login', tailnetHttps: null },
      },
    ],
    'a member keeps no devices, so their list is not looked at',
  );

  // The Root answering again is a change too.
  received.length = 0;
  world.rootSpaces = [];
  await sleep(40);
  assert.deepEqual(received, [{ type: 'root-spaces.changed' }]);

  leave();
  await sleep(20);

  const before = looks;

  await sleep(40);
  assert.equal(looks, before, 'the watch ends with the last listener');

  watcher.onModuleDestroy();
});


test('Un miembro publica deliveries.changed al cambiar la revisión del Root', async () => {
  let deliveryRevision = 1;
  const events = new EventsService();
  const watcher = new EventsWatcher(
    events,
    { getStatus: async () => ({}), getReadiness: async () => ({}) },
    { getState: () => ({ role: 'member' }) },
    { list: async () => [] },
    { list: async () => [] },
    {
      getLink: async () => ({ reachable: true }),
      requestRoot: async (path) => ({
        body:
          path === '/deliveries/revision'
            ? { revision: deliveryRevision }
            : { revision: 1 },
      }),
    },
    { list: async () => [] },
  );
  const received = [];
  const leave = events.subscribe((event) => received.push(event));

  await watcher.lookAtTheRoot();
  received.length = 0;
  deliveryRevision = 2;
  await watcher.lookAtTheRoot();

  assert.deepEqual(received, [{ type: 'deliveries.changed' }]);
  leave();
});
