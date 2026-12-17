import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/${path}`), name);

const createDatabase = await load('db/database.js', 'createDatabase');
const FilesService = await load(
  'modules/files/files.service.js',
  'FilesService',
);
const FilesException = await load(
  'modules/files/files.service.js',
  'FilesException',
);
const FilesController = await load(
  'modules/files/files.controller.js',
  'FilesController',
);
const indexDeltaSchema = await load(
  'modules/control/control.protocol.js',
  'indexDeltaSchema',
);
const MemberSpacesStore = await load(
  'modules/deliveries/member-spaces.store.js',
  'MemberSpacesStore',
);
const createAgentHandler = await load('space/agent.js', 'createAgentHandler');
const IncomingFiles = await load('space/incoming.js', 'IncomingFiles');
const scanSpace = await load('space/index.js', 'scanSpace');

const OWNER_ID = 'owner-1';
const MEMBER_ID = '6f1d2c1e-1b7a-4c47-9d0e-6a1f4f7c2b10';
const MEMBER_ADDRESS = '100.64.0.2';
const ROOT_SPACE = 'a25aaa321ffe';
const MEMBER_SPACE = 'b36bbb432aaf';
const TOKEN = 'space-secret';

const announced = (state = 'ready') => ({
  id: MEMBER_SPACE,
  name: 'Música',
  allowedKinds: [],
  maxBytes: 10_000,
  maxFiles: null,
  maxFileBytes: null,
  state,
  availableBytes: 9_000,
});

async function createHarness() {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-files-'));
  const dataDir = join(base, 'data');
  const folder = join(base, 'space');

  mkdirSync(dataDir);
  mkdirSync(folder);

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

  const memberSpaces = await MemberSpacesStore.initialize(
    join(dataDir, 'member-spaces.json'),
  );
  await memberSpaces.replace(MEMBER_ID, [announced()]);

  const incoming = new IncomingFiles(folder);
  const server = createServer(
    createAgentHandler({
      token: TOKEN,
      incoming,
      readUsage: async () => ({
        entries: 0,
        totalBytes: 10_000,
        availableBytes: 9_000,
      }),
      readIndex: () => scanSpace(folder),
    }),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  let rootState = 'ready';
  let connected = true;
  const events = [];
  const spaces = {
    list: async () => [
      {
        id: ROOT_SPACE,
        name: 'Fotos',
        path: '/home/ana/Fotos',
        allowedKinds: [],
        maxBytes: 20_000,
        maxFiles: null,
        maxFileBytes: null,
        createdAt: 1,
        state: rootState,
        usage:
          rootState === 'ready'
            ? { entries: 0, totalBytes: 20_000, availableBytes: 19_000 }
            : null,
      },
    ],
    getAgent: async () => ({
      url: `http://127.0.0.1:${server.address().port}`,
      token: TOKEN,
    }),
  };
  const setup = {
    getOwnerId: () => OWNER_ID,
    getState: () => ({ role: 'root', configuration: 'ready' }),
  };
  const service = new FilesService(
    database,
    { dataDir },
    setup,
    spaces,
    memberSpaces,
    { publish: (event) => events.push(event) },
    { onDelivered: () => undefined, attachIndex: () => undefined },
  );

  service.attachConnectivity({ isConnected: () => connected });

  return {
    base,
    dataDir,
    folder,
    database,
    sqlite,
    service,
    memberSpaces,
    events,
    setConnected(value) {
      connected = value;
    },
    setRootState(value) {
      rootState = value;
    },
    async stop() {
      service.onModuleDestroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      sqlite.close();
      rmSync(base, { recursive: true, force: true });
    },
  };
}

test('El agente no sigue enlaces ni indexa .cubik-incoming', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-scan-'));
  const outside = join(base, 'outside');
  const folder = join(base, 'space');

  mkdirSync(outside);
  mkdirSync(folder);
  mkdirSync(join(folder, '.cubik-incoming'));
  mkdirSync(join(folder, 'anidado'));
  mkdirSync(join(folder, 'anidado', '.cubik-incoming'));
  writeFileSync(join(folder, 'visible.txt'), 'visible');
  writeFileSync(join(folder, 'salto\nde-linea.txt'), 'no');
  writeFileSync(join(folder, '.cubik-incoming', 'partial.part'), 'partial');
  writeFileSync(
    join(folder, 'anidado', '.cubik-incoming', 'otro.part'),
    'partial',
  );
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  symlinkSync(outside, join(folder, 'escape'));
  symlinkSync(join(outside, 'secret.txt'), join(folder, 'linked.txt'));

  try {
    assert.deepEqual(
      (await scanSpace(folder)).map((entry) => entry.path),
      ['visible.txt'],
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('El escaneo omite carpetas ilegibles y entradas que desaparecen sin detener el Space', async () => {
  const entry = (name, kind) => ({
    name,
    isDirectory: () => kind === 'directory',
    isFile: () => kind === 'file',
    isSymbolicLink: () => kind === 'link',
  });
  const io = {
    readdir: async (path) => {
      if (path.endsWith('/ilegible')) throw new Error('EACCES');
      if (path.endsWith('/anidado')) {
        return [
          entry('.cubik-incoming', 'directory'),
          entry('bien.txt', 'file'),
        ];
      }
      return [
        entry('ilegible', 'directory'),
        entry('anidado', 'directory'),
        entry('desaparece.txt', 'file'),
      ];
    },
    stat: async (path) => {
      if (path.endsWith('desaparece.txt')) throw new Error('ENOENT');
      if (path.endsWith('anidado')) {
        assert.fail('directories must use the type from readdir');
      }
      return { size: 4, mtimeMs: 10 };
    },
  };

  assert.deepEqual(await scanSpace('/space', io), [
    { path: 'anidado/bien.txt', sizeBytes: 4, modifiedAt: 10 },
  ]);
});

test('El protocolo y el Root rechazan controles y componentes de más de 255 bytes', async () => {
  const root = await createHarness();
  const invalid = [
    'salto\nde-linea.txt',
    'borrado\u007f.txt',
    `${'á'.repeat(128)}.txt`,
  ];

  try {
    for (const path of invalid) {
      assert.equal(
        indexDeltaSchema.safeParse({
          spaceId: MEMBER_SPACE,
          epoch: randomUUID(),
          cursor: 1,
          full: true,
          changes: [
            {
              kind: 'upsert',
              file: { path, sizeBytes: 1, modifiedAt: 1 },
            },
          ],
        }).success,
        false,
        path,
      );
      await assert.rejects(
        root.service.applyDelta(MEMBER_ID, {
          spaceId: MEMBER_SPACE,
          epoch: randomUUID(),
          cursor: 1,
          full: true,
          changes: [
            {
              kind: 'upsert',
              file: { path, sizeBytes: 1, modifiedAt: 1 },
            },
          ],
        }),
        (error) =>
          error instanceof FilesException && error.code === 'path_invalid',
      );
    }
  } finally {
    await root.stop();
  }
});

test('Un índice grande se parte bajo el límite y reanuda desde el primer cursor sin confirmar', async () => {
  const root = await createHarness();

  try {
    for (let index = 0; index < 1_400; index++) {
      writeFileSync(
        join(
          root.folder,
          `${String(index).padStart(4, '0')}-${'archivo-largo-'.repeat(6)}.txt`,
        ),
        'x',
      );
    }

    await root.service.listStorages({ via: 'local' });
    const rootId = root.sqlite
      .prepare("select id from devices where kind = 'root'")
      .get().id;
    const sent = [];
    let cut = true;

    await assert.rejects(
      root.service.syncLocal(async (delta) => {
        sent.push(delta);
        if (delta.cursor === 2 && cut) {
          cut = false;
          throw new Error('disconnected');
        }
        return root.service.applyDelta(rootId, delta);
      }),
      /disconnected/,
    );

    const resumed = [];

    await root.service.syncLocal(async (delta) => {
      resumed.push(delta);
      return root.service.applyDelta(rootId, delta);
    });

    assert.ok(sent.length >= 2);
    assert.equal(resumed[0].cursor, 2);
    assert.ok(
      [...sent, ...resumed].every(
        (delta) => Buffer.byteLength(JSON.stringify(delta)) < 256 * 1024,
      ),
    );
    assert.equal(resumed.at(-1).complete, true);

    const listed = await root.service.list(
      { via: 'local' },
      { spaceId: ROOT_SPACE, page: 1, pageSize: 1 },
    );

    assert.equal(listed.total, 1_400);
  } finally {
    await root.stop();
  }
});

test('Los errores de cursor descartan lo pendiente y rehacen el Space con un epoch nuevo', async () => {
  for (const code of [
    'index_full_required',
    'index_gap',
    'index_full_in_progress',
  ]) {
    const root = await createHarness();

    try {
      await root.service.syncRoot(1_000);
      writeFileSync(join(root.folder, `${code}.txt`), code);

      const sent = [];
      let refused = false;
      const rootId = root.sqlite
        .prepare("select id from devices where kind = 'root'")
        .get().id;

      await root.service.syncLocal(async (delta) => {
        sent.push(delta);
        if (!delta.full && !refused) {
          refused = true;
          throw Object.assign(new Error(code), { code });
        }
        return root.service.applyDelta(rootId, delta);
      }, 2_000);

      assert.equal(sent.length, 2, `${code}: ${JSON.stringify(sent)}`);
      assert.equal(sent[0].full, false, code);
      assert.equal(sent[1].full, true, code);
      assert.notEqual(sent[1].epoch, sent[0].epoch, code);

      const listed = await root.service.list(
        { via: 'local' },
        { spaceId: ROOT_SPACE, page: 1, pageSize: 100 },
      );

      assert.ok(
        listed.items.some((file) => file.name === `${code}.txt`),
        code,
      );
    } finally {
      await root.stop();
    }
  }
});

test('Un epoch nuevo reemplaza un reescaneo completo anterior que quedó a medias', async () => {
  const root = await createHarness();

  try {
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      complete: false,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'viejo.txt', sizeBytes: 1, modifiedAt: 1 },
        },
      ],
    });
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      complete: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'nuevo.txt', sizeBytes: 2, modifiedAt: 2 },
        },
      ],
    });

    const listed = await root.service.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
    );
    assert.deepEqual(
      listed.items.map((file) => file.name),
      ['nuevo.txt'],
    );
  } finally {
    await root.stop();
  }
});

test('Un límite de archivos pausa el Space hasta el siguiente reescaneo completo', async () => {
  const root = await createHarness();

  try {
    root.service.maxIndexedFiles = 1;
    writeFileSync(join(root.folder, 'uno.txt'), '1');
    writeFileSync(join(root.folder, 'dos.txt'), '2');
    await root.service.listStorages({ via: 'local' });
    const rootId = root.sqlite
      .prepare("select id from devices where kind = 'root'")
      .get().id;
    let sent = 0;
    const send = async (delta) => {
      sent++;
      return root.service.applyDelta(rootId, delta);
    };

    await root.service.syncLocal(send, 1_000);
    assert.equal(sent, 1);
    assert.equal(
      (
        await root.service.list(
          { via: 'local' },
          { spaceId: ROOT_SPACE, page: 1, pageSize: 10 },
        )
      ).total,
      0,
    );
    await root.service.syncLocal(send, 2_000);
    assert.equal(sent, 1, 'no reintenta durante la pausa');
    await root.service.syncLocal(send, 1_000 + root.service.fullRescanMs);
    assert.equal(
      sent,
      2,
      'el siguiente reescaneo completo vuelve a intentarlo',
    );
  } finally {
    await root.stop();
  }
});

test('El cursor reanuda tras reconectar, sin pérdida ni duplicados, y el reescaneo corrige borrados y renombres', async () => {
  const root = await createHarness();
  const epoch = randomUUID();
  const first = {
    spaceId: MEMBER_SPACE,
    epoch,
    cursor: 1,
    full: true,
    changes: [
      {
        kind: 'upsert',
        file: { path: 'Viejo.txt', sizeBytes: 10, modifiedAt: 100 },
      },
    ],
  };

  try {
    assert.deepEqual(await root.service.applyDelta(MEMBER_ID, first), {
      cursor: 1,
    });
    assert.deepEqual(await root.service.applyDelta(MEMBER_ID, first), {
      cursor: 1,
    });

    const second = {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 2,
      full: false,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'Otro.txt', sizeBytes: 20, modifiedAt: 200 },
        },
      ],
    };

    assert.deepEqual(await root.service.applyDelta(MEMBER_ID, second), {
      cursor: 2,
    });

    const reconnected = new FilesService(
      root.database,
      { dataDir: root.dataDir },
      { getOwnerId: () => OWNER_ID, getState: () => ({ role: 'root' }) },
      { list: async () => [] },
      root.memberSpaces,
      { publish: () => undefined },
      { onDelivered: () => undefined, attachIndex: () => undefined },
    );

    assert.deepEqual(await reconnected.applyDelta(MEMBER_ID, second), {
      cursor: 2,
    });

    const rescan = {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 3,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'Renombrado.txt', sizeBytes: 20, modifiedAt: 200 },
        },
      ],
    };

    await reconnected.applyDelta(MEMBER_ID, rescan);
    const listed = await reconnected.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 1, pageSize: 100 },
    );

    assert.equal(listed.total, 1);
    assert.equal(listed.items[0].name, 'Renombrado.txt');
    assert.equal(
      root.sqlite.prepare('select count(*) as total from file_versions').get()
        .total,
      3,
      'replaying a cursor did not create another version',
    );
    await assert.rejects(
      reconnected.applyDelta(MEMBER_ID, { ...rescan, cursor: 5, full: false }),
      (error) => error instanceof FilesException && error.code === 'index_gap',
    );
    reconnected.onModuleDestroy();
  } finally {
    await root.stop();
  }
});

test('El listado pagina en orden estable y conserva el total del filtro', async () => {
  const root = await createHarness();

  try {
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      changes: ['a.txt', 'b.txt', 'c.txt'].map((path) => ({
        kind: 'upsert',
        file: { path, sizeBytes: 1, modifiedAt: 10 },
      })),
    });

    const first = await root.service.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 1, pageSize: 2 },
    );
    const second = await root.service.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 2, pageSize: 2 },
    );

    assert.equal(first.total, 3);
    assert.equal(second.total, 3);
    assert.equal(first.items.length, 2);
    assert.equal(second.items.length, 1);
    assert.equal(
      new Set([...first.items, ...second.items].map((file) => file.id)).size,
      3,
    );
  } finally {
    await root.stop();
  }
});

test('GET /files pagina con ORDER BY, LIMIT y OFFSET en SQLite', () => {
  const source = readFileSync(
    join(import.meta.dirname, '../../src/modules/files/files.service.ts'),
    'utf8',
  );

  assert.match(
    source,
    /\.orderBy\(desc\(files\.modifiedAt\), asc\(files\.id\)\)/,
  );
  assert.match(source, /\.limit\(input\.pageSize\)/);
  assert.match(source, /\.offset\(start\)/);
  assert.doesNotMatch(source, /rows\.slice\(/);
});

test('Un archivo entregado aparece en la lista y sus estados cambian con el equipo y el Space', async () => {
  const root = await createHarness();

  try {
    await root.service.syncRoot(1_000);
    writeFileSync(join(root.folder, 'Entregado.jpg'), 'foto');
    await root.service.syncRoot(2_000);

    let listed = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    const delivered = listed.items.find(
      (entry) => entry.name === 'Entregado.jpg',
    );

    assert.ok(delivered);
    assert.equal(delivered.state, 'live');
    assert.equal(delivered.kind, 'images');

    const epoch = randomUUID();
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'Canción.flac', sizeBytes: 30, modifiedAt: 300 },
        },
      ],
    });

    listed = await root.service.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 1, pageSize: 1 },
    );
    assert.equal(listed.total, 1);
    assert.equal(listed.items[0].state, 'live');

    root.setConnected(false);
    listed = await root.service.list(
      { via: 'local' },
      { spaceId: MEMBER_SPACE, page: 1, pageSize: 1 },
    );
    assert.equal(listed.items[0].state, 'unavailable');

    root.setRootState('stopped');
    listed = await root.service.list(
      { via: 'local' },
      { spaceId: ROOT_SPACE, page: 1, pageSize: 100 },
    );
    assert.equal(listed.items[0].state, 'unavailable');
    assert.ok(root.events.some((event) => event.type === 'files.changed'));
  } finally {
    await root.stop();
  }
});

test('Un miembro no puede escribir, reemplazar ni borrar el índice de otro equipo ni del Root', async () => {
  const root = await createHarness();
  const otherId = '7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21';
  const otherSpace = 'c47ccc543bb0';

  try {
    root.sqlite
      .prepare(
        "insert into devices (id, user_id, kind, name, created_at) values (?, ?, 'pc', 'Otra', 1)",
      )
      .run(otherId, OWNER_ID);
    await root.memberSpaces.replace(otherId, [
      { ...announced(), id: otherSpace, name: 'Otra carpeta' },
    ]);
    await root.service.applyDelta(otherId, {
      spaceId: otherSpace,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'ajeno.txt', sizeBytes: 5, modifiedAt: 1 },
        },
      ],
    });

    for (const [spaceId, changes] of [
      [otherSpace, [{ kind: 'delete', path: 'ajeno.txt' }]],
      [
        ROOT_SPACE,
        [
          {
            kind: 'upsert',
            file: { path: 'root.txt', sizeBytes: 1, modifiedAt: 1 },
          },
        ],
      ],
    ]) {
      await assert.rejects(
        root.service.applyDelta(MEMBER_ID, {
          spaceId,
          epoch: randomUUID(),
          cursor: 1,
          full: true,
          changes,
        }),
        (error) =>
          error instanceof FilesException && error.code === 'space_not_found',
      );
    }

    const listed = await root.service.list(
      { via: 'local' },
      { spaceId: otherSpace, page: 1, pageSize: 100 },
    );
    assert.deepEqual(
      listed.items.map((file) => file.name),
      ['ajeno.txt'],
    );
  } finally {
    await root.stop();
  }
});

test('En un miembro, el dashboard lee archivos y almacenamientos a través de su Root', async () => {
  const paths = [];
  const controller = new FilesController(
    {
      list: () => assert.fail('the member must not read a local Root index'),
      listStorages: () =>
        assert.fail('the member must not list local storages'),
    },
    { resolve: async (request) => request.caller },
    { getState: () => ({ role: 'member' }) },
    {
      requestRoot: async (path) => {
        paths.push(path);
        return {
          status: 200,
          body: path.startsWith('/files?') ? { items: [] } : [],
        };
      },
    },
  );

  assert.deepEqual(await controller.list({ caller: { via: 'local' } }, {}), {
    items: [],
  });
  assert.deepEqual(await controller.storages({ caller: { via: 'local' } }), []);
  assert.deepEqual(await controller.revision({ caller: { via: 'local' } }), []);
  assert.deepEqual(paths, [
    '/files?page=1&pageSize=100',
    '/files/storages',
    '/files/revision',
  ]);

  await assert.rejects(
    controller.list(
      {
        caller: { via: 'tailnet', address: MEMBER_ADDRESS, login: null },
      },
      {},
    ),
    (error) => error instanceof FilesException && error.code === 'local_only',
  );
});

test('El listado acepta solo llamadas locales o dispositivos registrados del cubículo', async () => {
  const root = await createHarness();

  try {
    await root.service.listStorages({ via: 'local' });
    await root.service.listStorages({
      via: 'tailnet',
      address: MEMBER_ADDRESS,
      login: null,
    });

    for (const address of ['100.64.0.99', null]) {
      await assert.rejects(
        root.service.listStorages({ via: 'tailnet', address, login: null }),
        (error) =>
          error instanceof FilesException &&
          error.code === 'device_not_registered' &&
          error.getStatus() === 403,
      );
    }
  } finally {
    await root.stop();
  }
});

test('GET /files agrupa los bytes cacheados de toda la página en una consulta', () => {
  const source = readFileSync(
    join(import.meta.dirname, '../../src/modules/files/files.service.ts'),
    'utf8',
  );

  assert.match(source, /\.groupBy\(cacheEntries\.versionId\)/);
  const state = source.slice(source.indexOf('private fileState('));
  assert.doesNotMatch(state, /\.from\(cacheEntries\)/);
});

test('Borrar un archivo del índice invalida y quita sus bloques de caché', async () => {
  const root = await createHarness();
  const epoch = randomUUID();
  const cacheDir = join(root.dataDir, 'cache');
  mkdirSync(cacheDir);
  try {
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 1,
      full: true,
      complete: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'borrable.bin', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    const versionId = root.sqlite
      .prepare('select id from file_versions where is_current = 1')
      .get().id;
    writeFileSync(join(cacheDir, 'cachedblock'), 'data');
    root.sqlite
      .prepare(
        "insert into cache_entries (version_id, offset_bytes, size_bytes, object_key, checksum_algorithm, checksum, created_at, last_accessed_at) values (?, 0, 4, 'cachedblock', 'sha256', ?, 1, 1)",
      )
      .run(versionId, '0'.repeat(64));

    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 2,
      full: true,
      complete: true,
      changes: [],
    });

    assert.notEqual(
      root.sqlite.prepare('select invalidated_at from cache_entries').get()
        .invalidated_at,
      null,
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.throws(() => readFileSync(join(cacheDir, 'cachedblock')));
  } finally {
    await root.stop();
  }
});


test('Los almacenamientos distinguen los del Root y exponen límites de miembros', async () => {
  const root = await createHarness();

  try {
    await root.memberSpaces.replace(MEMBER_ID, [
      { ...announced(), maxFiles: 120, maxFileBytes: 2_000 },
    ]);
    const storages = await root.service.listStorages({ via: 'local' });
    const own = storages.find((storage) => storage.spaceId === ROOT_SPACE);
    const member = storages.find((storage) => storage.spaceId === MEMBER_SPACE);

    assert.equal(own.local, true);
    assert.equal(member.local, false);
    assert.equal(member.deviceName, 'Laptop de Ana');
    assert.equal(member.maxFiles, 120);
    assert.equal(member.maxFileBytes, 2_000);
  } finally {
    await root.stop();
  }
});
