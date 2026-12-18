import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import fsPromises from 'node:fs/promises';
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
const FileContentService = await load(
  'modules/files/file-content.service.js',
  'FileContentService',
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
      fileOperations: new SpaceFileOperations(folder),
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
    spaces,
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

test('Renombrar actualiza al instante y el escaneo posterior no duplica', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'antes.txt'), 'mismos bytes');
    await root.service.syncRoot(1_000);
    const before = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];

    const moved = await root.service.moveFile(
      before.id,
      { name: 'después.txt' },
      { via: 'local' },
    );
    assert.equal(moved.name, 'después.txt');
    assert.equal(
      readFileSync(join(root.folder, 'después.txt'), 'utf8'),
      'mismos bytes',
    );
    assert.equal(existsSync(join(root.folder, 'antes.txt')), false);

    await root.service.syncRoot(2_000);
    const after = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(after.total, 1);
    assert.equal(after.items[0].name, 'después.txt');
  } finally {
    await root.stop();
  }
});

test('Mover crea carpetas, no sobrescribe y rechaza nombres y rutas internas', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'origen.txt'), 'origen');
    writeFileSync(join(root.folder, 'ocupado.txt'), 'ocupado');
    await root.service.syncRoot(1_000);
    const files = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    const source = files.items.find((file) => file.name === 'origen.txt');

    await assert.rejects(
      root.service.moveFile(
        source.id,
        { name: 'ocupado.txt' },
        { via: 'local' },
      ),
      (error) => error.code === 'name_taken',
    );
    assert.equal(
      readFileSync(join(root.folder, 'origen.txt'), 'utf8'),
      'origen',
    );
    assert.equal(
      readFileSync(join(root.folder, 'ocupado.txt'), 'utf8'),
      'ocupado',
    );

    for (const input of [
      { name: '../escape.txt' },
      { name: '.cubik-secreto' },
      { name: '.cubik-incoming' },
      { name: '.cubik-trash' },
      { name: '.cubik-staging' },
      { folder: '../fuera' },
      { folder: '.cubik-incoming' },
      { folder: '.cubik-trash' },
      { folder: '.cubik-staging' },
    ]) {
      await assert.rejects(
        root.service.moveFile(source.id, input, { via: 'local' }),
        (error) => ['filename_invalid', 'path_invalid'].includes(error.code),
      );
    }

    await root.service.moveFile(
      source.id,
      { folder: 'nueva/profunda' },
      { via: 'local' },
    );
    assert.equal(
      readFileSync(join(root.folder, 'nueva/profunda/origen.txt'), 'utf8'),
      'origen',
    );
  } finally {
    await root.stop();
  }
});

test('La papelera no suelta la última copia si el archivo deja su sitio a medio camino', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-trash-last-'));
  const key = 'a'.repeat(64);
  writeFileSync(join(base, 'foto.bin'), 'único');
  const operations = new SpaceFileOperations(base, {
    afterDestinationLinked: async () => {
      await fsPromises.unlink(join(base, 'foto.bin'));
    },
  });
  try {
    await operations.trash('foto.bin', key, Date.now());
    assert.equal(
      readFileSync(join(base, '.cubik-trash', key, 'file'), 'utf8'),
      'único',
    );
    assert.equal(existsSync(join(base, 'foto.bin')), false);

    writeFileSync(join(base, 'mover.bin'), 'última');
    const moving = new SpaceFileOperations(base, {
      afterDestinationLinked: async () => {
        await fsPromises.unlink(join(base, 'mover.bin'));
      },
    });
    await moving.move('mover.bin', '', 'movido.bin');
    assert.equal(readFileSync(join(base, 'movido.bin'), 'utf8'), 'última');
    assert.equal(existsSync(join(base, 'mover.bin')), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('El agente rechaza una carpeta intermedia que es enlace simbólico', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-operation-link-'));
  const space = join(base, 'space');
  const outside = join(base, 'outside');
  mkdirSync(space);
  mkdirSync(outside);
  mkdirSync(join(space, 'carpeta-objetivo'));
  writeFileSync(join(space, 'archivo.txt'), 'dato');
  symlinkSync(outside, join(space, 'salida'));
  try {
    await assert.rejects(
      new SpaceFileOperations(space).move(
        'archivo.txt',
        'salida',
        'archivo.txt',
      ),
      (error) => error.code === 'path_symlink',
    );
    await assert.rejects(
      new SpaceFileOperations(space).move('carpeta-objetivo', '', 'otro'),
      (error) => error.code === 'target_not_file',
    );
    assert.equal(readFileSync(join(space, 'archivo.txt'), 'utf8'), 'dato');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Papelera oculta, invalida caché, cuenta cuota y restaura bytes y ruta', async () => {
  const root = await createHarness();
  const cacheDir = join(root.dataDir, 'cache');
  mkdirSync(cacheDir);
  try {
    mkdirSync(join(root.folder, 'carpeta'));
    writeFileSync(join(root.folder, 'carpeta', 'archivo.bin'), 'datos');
    await root.service.syncRoot(1_000);
    const listed = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    const file = listed.items[0];
    const locationId = file.storageId;
    const versionId = root.sqlite
      .prepare('select id from file_versions where is_current = 1')
      .get().id;
    writeFileSync(join(cacheDir, 'trashblock'), 'datos');
    root.sqlite
      .prepare(
        "insert into cache_entries (version_id, offset_bytes, size_bytes, object_key, checksum_algorithm, checksum, created_at, last_accessed_at) values (?, 0, 5, 'trashblock', 'sha256', ?, 1, 1)",
      )
      .run(versionId, '0'.repeat(64));

    await root.service.trashFile(file.id, { via: 'local' }, 5_000);
    assert.equal(
      (await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 }))
        .total,
      0,
    );
    const trashEntries = await root.service.listTrash({ via: 'local' });
    assert.equal(trashEntries[0].folder, 'carpeta');
    const content = new FileContentService(
      root.database,
      { storageRoot: root.dataDir },
      root.spaces,
    );
    await assert.rejects(
      content.open(file.id, { via: 'local' }),
      (error) => error.code === 'file_not_found' && error.getStatus() === 404,
    );
    content.onModuleDestroy();
    assert.equal(root.service.indexedBytes(locationId), 5);
    assert.notEqual(
      root.sqlite.prepare('select invalidated_at from cache_entries').get()
        .invalidated_at,
      null,
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(existsSync(join(cacheDir, 'trashblock')), false);
    const restored = await root.service.restoreFile(trashEntries[0].id, {
      via: 'local',
    });
    assert.equal(restored.folder, 'carpeta');
    assert.equal(
      readFileSync(join(root.folder, 'carpeta', 'archivo.bin'), 'utf8'),
      'datos',
    );
    assert.equal((await root.service.listTrash({ via: 'local' })).length, 0);
  } finally {
    await root.stop();
  }
});

test('Restaurar con la ruta ocupada usa un nombre numerado sin perder bytes', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'Informe.txt'), 'borrado');
    await root.service.syncRoot(1_000);
    const file = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await root.service.trashFile(file.id, { via: 'local' }, 5_000);
    const trashId = (await root.service.listTrash({ via: 'local' }))[0].id;
    writeFileSync(join(root.folder, 'Informe.txt'), 'nuevo');

    const restored = await root.service.restoreFile(trashId, { via: 'local' });
    assert.equal(restored.name, 'Informe (2).txt');
    assert.equal(
      readFileSync(join(root.folder, 'Informe.txt'), 'utf8'),
      'nuevo',
    );
    assert.equal(
      readFileSync(join(root.folder, 'Informe (2).txt'), 'utf8'),
      'borrado',
    );
  } finally {
    await root.stop();
  }
});

test('Dueño apagado devuelve 503 sin cambiar el índice', async () => {
  const root = await createHarness();
  try {
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'remoto.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    root.setConnected(false);
    const file = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await assert.rejects(
      root.service.moveFile(file.id, { name: 'otro.txt' }, { via: 'local' }),
      (error) => error.code === 'owner_offline' && error.getStatus() === 503,
    );
    const after = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(after.items[0].name, 'remoto.txt');
  } finally {
    await root.stop();
  }
});

test('Un miembro releva las cuatro rutas de archivos al Root solo desde local', async () => {
  const calls = [];
  const controller = new FilesController(
    {
      moveFile: () => assert.fail('member must relay'),
      trashFile: () => assert.fail('member must relay'),
      listTrash: () => assert.fail('member must relay'),
      restoreFile: () => assert.fail('member must relay'),
    },
    { resolve: async (request) => request.caller },
    { getState: () => ({ role: 'member' }) },
    {
      requestRoot: async (path, init = {}) => {
        calls.push({ path, ...init });
        return { status: 200, body: { ok: true } };
      },
    },
  );
  const local = { caller: { via: 'local' } };

  await controller.move(local, 'id remoto', { name: 'Nuevo.txt' });
  await controller.remove(local, 'id remoto');
  await controller.trash(local);
  await controller.restore(local, 'id remoto');
  assert.deepEqual(calls, [
    {
      path: '/files/id%20remoto',
      method: 'PATCH',
      body: { name: 'Nuevo.txt' },
    },
    { path: '/files/id%20remoto', method: 'DELETE', body: undefined },
    { path: '/files/trash', method: 'GET', body: undefined },
    {
      path: '/files/trash/id%20remoto/restore',
      method: 'POST',
      body: undefined,
    },
  ]);

  await assert.rejects(
    controller.remove(
      { caller: { via: 'tailnet', address: MEMBER_ADDRESS, login: null } },
      'id',
    ),
    (error) => error.code === 'local_only',
  );
});

test('Un equipo no registrado recibe 403 al intentar modificar archivos', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'privado.txt'), 'dato');
    await root.service.syncRoot(1_000);
    const file = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await assert.rejects(
      root.service.moveFile(
        file.id,
        { name: 'otro.txt' },
        { via: 'tailnet', address: '100.64.0.99', login: null },
      ),
      (error) =>
        error.code === 'device_not_registered' && error.getStatus() === 403,
    );
    assert.equal(existsSync(join(root.folder, 'privado.txt')), true);
  } finally {
    await root.stop();
  }
});

test('Ninguna operación quita un nombre visible donde está ni renombra encima de uno', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-private-only-'));
  const key = 'c'.repeat(64);
  const { unlink, rename } = fsPromises;
  const unlinked = [];
  const renamedTo = [];

  writeFileSync(join(base, 'a.txt'), 'uno');
  writeFileSync(join(base, 'ocupado.txt'), 'otro');
  fsPromises.unlink = (path) => {
    unlinked.push(String(path));
    return unlink(path);
  };
  fsPromises.rename = (from, to) => {
    renamedTo.push(String(to));
    return rename(from, to);
  };
  try {
    const operations = new SpaceFileOperations(base);

    await operations.move('a.txt', 'sub', 'b.txt');
    await assert.rejects(
      operations.move('sub/b.txt', '', 'ocupado.txt'),
      (error) => error.code === 'name_taken',
    );
    await operations.trash('sub/b.txt', key, Date.now());
    await operations.restore(key);

    assert.equal(readFileSync(join(base, 'sub', 'b.txt'), 'utf8'), 'uno');
    assert.equal(readFileSync(join(base, 'ocupado.txt'), 'utf8'), 'otro');
    // What is let go is always inside a folder only Cubik writes.
    const own = (path) =>
      path.startsWith(join(base, '.cubik-staging')) ||
      path === join(base, '.cubik-trash', key, 'metadata.json');
    assert.deepEqual(
      unlinked.filter((path) => !own(path)),
      [],
    );
    assert.deepEqual(
      renamedTo.filter(
        (path) => !path.startsWith(join(base, '.cubik-staging')),
      ),
      [],
    );
  } finally {
    fsPromises.unlink = unlink;
    fsPromises.rename = rename;
    rmSync(base, { recursive: true, force: true });
  }
});

test('Si el nombre nuevo desaparece justo al soltar el viejo, el contenido vuelve', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-last-name-'));
  const origin = join(base, 'origen.txt');
  const destination = join(base, 'destino.txt');
  const { unlink } = fsPromises;
  let injected = false;

  writeFileSync(origin, 'unica copia');
  // The owner deletes the new name between the look at the file set aside
  // and letting it go: what is let go was then its last name.
  fsPromises.unlink = async (path) => {
    if (!injected && String(path).endsWith(join('', 'file'))) {
      injected = true;
      await unlink(destination);
    }
    return unlink(path);
  };
  try {
    await assert.rejects(
      new SpaceFileOperations(base).move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(injected, true);
    assert.equal(readFileSync(origin, 'utf8'), 'unica copia');
    assert.equal(existsSync(destination), false);
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    fsPromises.unlink = unlink;
    rmSync(base, { recursive: true, force: true });
  }
});

test('El contenido que vuelve es idéntico aunque cada escritura entre a medias, con sus permisos y su fecha', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-rewrite-'));
  const origin = join(base, 'grande.bin');
  const destination = join(base, 'destino.bin');
  const content = Buffer.alloc(3 * 1024 * 1024 + 17);
  for (let index = 0; index < content.length; index++) {
    content[index] = (index * 31 + (index >> 9)) & 0xff;
  }
  const modified = new Date('2020-01-02T03:04:05.000Z');
  const { unlink } = fsPromises;
  const probe = await fsPromises.open(base);
  const handles = Object.getPrototypeOf(probe);
  const write = handles.write;
  let injected = false;

  await probe.close();
  writeFileSync(origin, content);
  await fsPromises.chmod(origin, 0o640);
  await fsPromises.utimes(origin, modified, modified);
  fsPromises.unlink = async (path) => {
    if (!injected && String(path).endsWith('file')) {
      injected = true;
      await unlink(destination);
    }
    return unlink(path);
  };
  // The disk takes only part of what each call gives it.
  handles.write = function (buffer, offset, length, position) {
    return write.call(this, buffer, offset, Math.min(length, 70_001), position);
  };
  try {
    await assert.rejects(
      new SpaceFileOperations(base).move('grande.bin', '', 'destino.bin'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(injected, true);
    assert.equal(readFileSync(origin).equals(content), true);

    const details = await fsPromises.lstat(origin);
    assert.equal(details.mode & 0o777, 0o640);
    assert.equal(details.mtime.toISOString(), modified.toISOString());
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    fsPromises.unlink = unlink;
    handles.write = write;
    rmSync(base, { recursive: true, force: true });
  }
});

test('Lo apartado vuelve a la raíz del espacio si su carpeta desaparece a medio camino', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-folder-gone-'));
  const { link } = fsPromises;
  let removed = false;

  mkdirSync(join(base, 'fotos'));
  writeFileSync(join(base, 'fotos', 'a.jpg'), 'foto');
  try {
    await assert.rejects(
      new SpaceFileOperations(base, {
        afterDestinationLinked: async () => {
          // The new name goes away, so what is set aside has to go back,
          // and its folder is removed just before it does.
          await fsPromises.unlink(join(base, 'b.jpg'));
          fsPromises.link = async (from, to) => {
            if (!removed && String(to) === join(base, 'fotos', 'a.jpg')) {
              removed = true;
              await fsPromises.rmdir(join(base, 'fotos'));
            }
            return link(from, to);
          };
        },
      }).move('fotos/a.jpg', '', 'b.jpg'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(removed, true);
    assert.equal(readFileSync(join(base, 'a.jpg'), 'utf8'), 'foto');
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    fsPromises.link = link;
    rmSync(base, { recursive: true, force: true });
  }
});

test('Devolver una carpeta apartada no ocupa una carpeta vacía que apareció', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-folder-back-'));
  const origin = join(base, 'origen.txt');
  const { rename } = fsPromises;
  let theirs;

  writeFileSync(origin, 'original');
  fsPromises.rename = async (from, to) => {
    await rename(from, to);
    // Right after the old name is set aside, the owner makes a folder there.
    if (from === origin && theirs === undefined) {
      mkdirSync(origin);
      theirs = (await fsPromises.lstat(origin)).ino;
    }
  };
  try {
    await assert.rejects(
      new SpaceFileOperations(base, {
        afterDestinationLinked: async () => {
          await fsPromises.unlink(origin);
          await fsPromises.mkdir(origin);
          await fsPromises.writeFile(join(origin, 'dentro'), 'x');
        },
      }).move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'file_changed',
    );
    assert.equal((await fsPromises.lstat(origin)).ino, theirs);
    assert.deepEqual(readdirSync(origin), []);
    assert.equal(
      readFileSync(join(base, 'origen (2).txt', 'dentro'), 'utf8'),
      'x',
    );
    assert.equal(readFileSync(join(base, 'destino.txt'), 'utf8'), 'original');
  } finally {
    fsPromises.rename = rename;
    rmSync(base, { recursive: true, force: true });
  }
});

test('Deshacer un nombre nuevo no borra el archivo que tomó su lugar', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-take-back-'));
  const origin = join(base, 'origen.txt');
  const destination = join(base, 'destino.txt');
  const { rename } = fsPromises;

  writeFileSync(origin, 'original');
  // The old name cannot be taken, and by then a program has saved a file of
  // its own over the new name.
  fsPromises.rename = async (from, to) => {
    if (from !== origin) return rename(from, to);
    await fsPromises.unlink(destination);
    await fsPromises.writeFile(destination, 'reemplazo-unico');
    throw Object.assign(new Error('denied'), { code: 'EACCES' });
  };
  try {
    await assert.rejects(
      new SpaceFileOperations(base).move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'EACCES',
    );
    assert.equal(readFileSync(origin, 'utf8'), 'original');
    assert.equal(readFileSync(destination, 'utf8'), 'reemplazo-unico');
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    fsPromises.rename = rename;
    rmSync(base, { recursive: true, force: true });
  }
});

test('Devolver un enlace apartado no pisa un archivo que apareció en su nombre', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-link-back-'));
  const origin = join(base, 'origen.txt');
  const { rename } = fsPromises;

  writeFileSync(origin, 'original');
  writeFileSync(join(base, 'otro.txt'), 'otro');
  fsPromises.rename = async (from, to) => {
    await rename(from, to);
    // Right after the old name is set aside, a new file takes it.
    if (from === origin) await fsPromises.writeFile(origin, 'nuevo');
  };
  try {
    await assert.rejects(
      new SpaceFileOperations(base, {
        afterDestinationLinked: async () => {
          await fsPromises.unlink(origin);
          await fsPromises.symlink('otro.txt', origin);
        },
      }).move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(readFileSync(origin, 'utf8'), 'nuevo');
    assert.equal(readFileSync(join(base, 'destino.txt'), 'utf8'), 'original');
    assert.equal(
      await fsPromises.readlink(join(base, 'origen (2).txt')),
      'otro.txt',
    );
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    fsPromises.rename = rename;
    rmSync(base, { recursive: true, force: true });
  }
});

test('La recuperación devuelve lo apartado aunque falte su nota o su carpeta, y nunca impide arrancar', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-recover-more-'));
  const staging = join(base, '.cubik-staging');
  const entry = (name) => {
    mkdirSync(join(staging, name), { recursive: true });
    return join(staging, name);
  };

  try {
    // Set aside with nothing to say where it was.
    writeFileSync(join(entry('11111111-sin-nota'), 'file'), 'sin nota');
    // Set aside from a folder that no longer exists.
    const lost = entry('22222222-sin-carpeta');
    writeFileSync(join(lost, 'file'), 'sin carpeta');
    writeFileSync(
      join(lost, 'origin.json'),
      JSON.stringify({ path: 'fotos/viaje/a.jpg', destination: 'b.jpg' }),
    );
    // Stopped between the new name and the old one: the file has both.
    const half = entry('33333333-a-medias');
    writeFileSync(join(base, 'viejo.txt'), 'a medias');
    await fsPromises.link(join(base, 'viejo.txt'), join(base, 'nuevo.txt'));
    writeFileSync(
      join(half, 'origin.json'),
      JSON.stringify({ path: 'viejo.txt', destination: 'nuevo.txt' }),
    );

    await new SpaceFileOperations(base).recover();

    assert.equal(
      readFileSync(join(base, 'recuperado-11111111'), 'utf8'),
      'sin nota',
    );
    assert.equal(
      readFileSync(join(base, 'fotos', 'viaje', 'a.jpg'), 'utf8'),
      'sin carpeta',
    );
    assert.equal(readFileSync(join(base, 'viejo.txt'), 'utf8'), 'a medias');
    assert.equal(existsSync(join(base, 'nuevo.txt')), false);
    assert.deepEqual(readdirSync(staging), []);

    // A file where the folder should be: nothing to recover, and no error.
    const broken = mkdtempSync(join(scratch, 'cubik-recover-file-'));
    writeFileSync(join(broken, '.cubik-staging'), 'no es una carpeta');
    await new SpaceFileOperations(broken).recover();
    rmSync(broken, { recursive: true, force: true });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Mover no deja un segundo nombre si el origen cambió antes de enlazar', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-move-early-'));
  const origin = join(base, 'origen.txt');
  const link = fsPromises.link;

  writeFileSync(origin, 'original');
  // Somebody saves the file between the look at it and its second name.
  fsPromises.link = async (from, to) => {
    if (from === origin) {
      await fsPromises.unlink(origin);
      await fsPromises.writeFile(origin, 'reemplazo');
    }
    return link(from, to);
  };
  try {
    await assert.rejects(
      new SpaceFileOperations(base).move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(readFileSync(origin, 'utf8'), 'reemplazo');
    assert.equal(existsSync(join(base, 'destino.txt')), false);
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    fsPromises.link = link;
    rmSync(base, { recursive: true, force: true });
  }
});

test('Mover devuelve el archivo a su sitio si el nombre nuevo desaparece a medio camino', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-move-lost-'));

  writeFileSync(join(base, 'origen.txt'), 'unico');
  try {
    await assert.rejects(
      new SpaceFileOperations(base, {
        // Somebody removes the new name before the old one is let go.
        afterDestinationLinked: () =>
          fsPromises.unlink(join(base, 'destino.txt')),
      }).move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(readFileSync(join(base, 'origen.txt'), 'utf8'), 'unico');
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Mover devuelve una carpeta que tomó el nombre a medio camino', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-move-folder-'));

  writeFileSync(join(base, 'origen.txt'), 'original');
  try {
    await assert.rejects(
      new SpaceFileOperations(base, {
        afterDestinationLinked: async () => {
          await fsPromises.unlink(join(base, 'origen.txt'));
          await fsPromises.mkdir(join(base, 'origen.txt'));
          await fsPromises.writeFile(join(base, 'origen.txt', 'dentro'), 'x');
        },
      }).move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(readFileSync(join(base, 'destino.txt'), 'utf8'), 'original');
    assert.equal(readFileSync(join(base, 'origen.txt', 'dentro'), 'utf8'), 'x');
    assert.deepEqual(readdirSync(join(base, '.cubik-staging')), []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Mover conserva ambos contenidos si el origen es reemplazado tras enlazar', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-move-replaced-'));
  writeFileSync(join(base, 'origen.txt'), 'original');
  const operations = new SpaceFileOperations(base, {
    afterDestinationLinked: async () => {
      await fsPromises.unlink(join(base, 'origen.txt'));
      await fsPromises.writeFile(join(base, 'origen.txt'), 'reemplazo');
    },
  });
  try {
    await assert.rejects(
      operations.move('origen.txt', '', 'destino.txt'),
      (error) => error.code === 'file_changed',
    );
    assert.equal(readFileSync(join(base, 'destino.txt'), 'utf8'), 'original');
    assert.equal(readFileSync(join(base, 'origen.txt'), 'utf8'), 'reemplazo');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Papelera conserva ambos contenidos si el origen es reemplazado tras enlazar', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-trash-replaced-'));
  const key = 'c'.repeat(64);
  writeFileSync(join(base, 'origen.txt'), 'original');
  const operations = new SpaceFileOperations(base, {
    afterDestinationLinked: async () => {
      await fsPromises.unlink(join(base, 'origen.txt'));
      await fsPromises.writeFile(join(base, 'origen.txt'), 'reemplazo');
    },
  });
  try {
    await assert.rejects(
      operations.trash('origen.txt', key, Date.now()),
      (error) => error.code === 'file_changed',
    );
    assert.equal(
      readFileSync(join(base, '.cubik-trash', key, 'file'), 'utf8'),
      'original',
    );
    assert.equal(readFileSync(join(base, 'origen.txt'), 'utf8'), 'reemplazo');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Una entrada de papelera simbólica se rechaza sin tocar la carpeta ajena', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-trash-link-'));
  const trash = join(base, '.cubik-trash');
  const victim = join(base, 'victim');
  const key = 'd'.repeat(64);
  mkdirSync(trash);
  mkdirSync(victim);
  writeFileSync(join(victim, 'file'), 'ajeno');
  writeFileSync(
    join(victim, 'metadata.json'),
    JSON.stringify({
      version: 1,
      originalPath: 'restaurado.txt',
      deletedAt: 1,
    }),
  );
  symlinkSync(victim, join(trash, key));
  try {
    await assert.rejects(
      new SpaceFileOperations(base).restore(key),
      (error) => error.code === 'path_symlink',
    );
    assert.equal(readFileSync(join(victim, 'file'), 'utf8'), 'ajeno');
    assert.equal(existsSync(join(base, 'restaurado.txt')), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Restaurar no borra un archivo ajeno añadido a la entrada', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-trash-foreign-'));
  const key = 'e'.repeat(64);
  const operations = new SpaceFileOperations(base);
  writeFileSync(join(base, 'archivo.txt'), 'dato');
  try {
    await operations.trash('archivo.txt', key, Date.now());
    const entry = join(base, '.cubik-trash', key);
    writeFileSync(join(entry, 'ajeno.txt'), 'no tocar');
    await operations.restore(key);
    assert.equal(readFileSync(join(base, 'archivo.txt'), 'utf8'), 'dato');
    assert.equal(readFileSync(join(entry, 'ajeno.txt'), 'utf8'), 'no tocar');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Dos movimientos simultáneos dejan un solo destino', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-move-queue-'));
  let releaseFirst;
  let firstEntered;
  let entries = 0;
  const firstAtHook = new Promise((resolve) => {
    firstEntered = resolve;
  });
  const release = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const operations = new SpaceFileOperations(base, {
    afterDestinationLinked: async () => {
      entries++;
      if (entries === 1) {
        firstEntered();
        await release;
      }
    },
  });
  writeFileSync(join(base, 'origen.txt'), 'dato');
  try {
    const first = operations.move('origen.txt', '', 'uno.txt');
    const second = operations.move('origen.txt', '', 'dos.txt');
    await firstAtHook;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(entries, 1, 'la segunda operación sigue en la cola');
    releaseFirst();
    const results = await Promise.allSettled([first, second]);
    assert.equal(
      results.filter((result) => result.status === 'fulfilled').length,
      1,
    );
    const rejected = results.find((result) => result.status === 'rejected');
    assert.equal(rejected.reason.code, 'file_not_found');
    assert.equal(
      Number(existsSync(join(base, 'uno.txt'))) +
        Number(existsSync(join(base, 'dos.txt'))),
      1,
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Dos restauraciones simultáneas dejan un solo destino y ningún enlace huérfano', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-restore-queue-'));
  const key = 'f'.repeat(64);
  const hooks = {};
  const operations = new SpaceFileOperations(base, hooks);
  writeFileSync(join(base, 'archivo.txt'), 'dato');
  try {
    await operations.trash('archivo.txt', key, Date.now());
    let releaseFirst;
    let firstEntered;
    let entries = 0;
    const firstAtHook = new Promise((resolve) => {
      firstEntered = resolve;
    });
    const release = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    hooks.afterDestinationLinked = async () => {
      entries++;
      if (entries === 1) {
        firstEntered();
        await release;
      }
    };
    const first = operations.restore(key);
    const second = operations.restore(key);
    await firstAtHook;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(entries, 1, 'la segunda restauración sigue en la cola');
    releaseFirst();
    const results = await Promise.allSettled([first, second]);
    assert.equal(
      results.filter((result) => result.status === 'fulfilled').length,
      1,
    );
    const rejected = results.find((result) => result.status === 'rejected');
    assert.equal(rejected.reason.code, 'trash_not_found');
    assert.equal(readFileSync(join(base, 'archivo.txt'), 'utf8'), 'dato');
    assert.equal(existsSync(join(base, '.cubik-trash', key, 'file')), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('La recuperación resuelve todos los estados de .cubik-staging sin borrar ajenos', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-staging-recovery-'));
  const staging = join(base, '.cubik-staging');
  mkdirSync(staging);
  const make = (name, origin) => {
    const folder = join(staging, name);
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'origin.json'),
      JSON.stringify({ path: origin }),
    );
    return folder;
  };
  const linked = make('linked', 'viejo.txt');
  writeFileSync(join(base, 'nuevo.txt'), 'enlazado');
  linkSync(join(base, 'nuevo.txt'), join(linked, 'file'));
  const only = make('only', 'devuelto.txt');
  writeFileSync(join(only, 'file'), 'único');
  make('empty', 'vacío.txt');
  const foreign = make('foreign', 'ajeno.txt');
  writeFileSync(join(foreign, 'otro.txt'), 'conservar');
  try {
    await new SpaceFileOperations(base).recover();
    assert.equal(existsSync(join(linked, 'file')), false);
    assert.equal(readFileSync(join(base, 'nuevo.txt'), 'utf8'), 'enlazado');
    assert.equal(readFileSync(join(base, 'devuelto.txt'), 'utf8'), 'único');
    assert.equal(existsSync(only), false);
    assert.equal(existsSync(join(staging, 'empty')), false);
    assert.equal(readFileSync(join(foreign, 'otro.txt'), 'utf8'), 'conservar');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Restaurar una entrada cuyo archivo ya no existe responde trash_not_found', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-trash-missing-'));
  const key = '1'.repeat(64);
  const entry = join(base, '.cubik-trash', key);
  mkdirSync(entry, { recursive: true });
  writeFileSync(
    join(entry, 'metadata.json'),
    JSON.stringify({ version: 1, originalPath: 'archivo.txt', deletedAt: 1 }),
  );
  try {
    await assert.rejects(
      new SpaceFileOperations(base).restore(key),
      (error) => error.code === 'trash_not_found',
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Un delta viejo puede verse un momento, pero el siguiente escaneo converge a una sola ruta real', async () => {
  const root = await createHarness();
  const epoch = randomUUID();
  try {
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'viejo.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    root.service.attachConnectivity({
      isConnected: () => true,
      operate: async () => ({ path: 'nuevo.txt', sizeBytes: 4, modifiedAt: 1 }),
    });
    const original = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await root.service.moveFile(
      original.id,
      { name: 'nuevo.txt' },
      { via: 'local' },
    );

    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 2,
      full: false,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'viejo.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    const transient = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(transient.total, 2);
    assert.deepEqual(transient.items.map((entry) => entry.name).sort(), [
      'nuevo.txt',
      'viejo.txt',
    ]);

    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 3,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'nuevo.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    const converged = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(converged.total, 1);
    assert.equal(converged.items[0].name, 'nuevo.txt');
  } finally {
    await root.stop();
  }
});

test('Un acuse perdido deja que el escaneo recupere el archivo con id nuevo', async () => {
  const root = await createHarness();
  const epoch = randomUUID();
  try {
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'viejo.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    const oldId = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0].id;
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch,
      cursor: 2,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'nuevo.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    const recovered = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(recovered.total, 1);
    assert.equal(recovered.items[0].name, 'nuevo.txt');
    assert.notEqual(recovered.items[0].id, oldId);
  } finally {
    await root.stop();
  }
});

test('Un cambio concurrente del archivo responde file_changed con 409', async () => {
  const root = await createHarness();
  try {
    await root.service.applyDelta(MEMBER_ID, {
      spaceId: MEMBER_SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      changes: [
        {
          kind: 'upsert',
          file: { path: 'concurrente.txt', sizeBytes: 4, modifiedAt: 1 },
        },
      ],
    });
    root.service.attachConnectivity({
      isConnected: () => true,
      operate: async () => {
        throw Object.assign(new Error('changed'), { code: 'file_changed' });
      },
    });
    const file = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await assert.rejects(
      root.service.moveFile(file.id, { name: 'nuevo.txt' }, { via: 'local' }),
      (error) => error.code === 'file_changed' && error.getStatus() === 409,
    );
  } finally {
    await root.stop();
  }
});

test('Dos archivos con el mismo nombre conservan dos entradas de papelera y se restauran', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'a.txt'), 'primero');
    await root.service.syncRoot(1_000);
    const first = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await root.service.trashFile(first.id, { via: 'local' }, 2_000);

    writeFileSync(join(root.folder, 'a.txt'), 'segundo distinto');
    await root.service.syncRoot(3_000);
    const second = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await root.service.trashFile(second.id, { via: 'local' }, 4_000);

    const trash = await root.service.listTrash({ via: 'local' });
    assert.equal(trash.length, 2);
    assert.ok(trash.every((entry) => entry.id.startsWith('trash:')));
    assert.notEqual(trash[0].id, trash[1].id);
    for (const entry of trash) {
      await root.service.restoreFile(entry.id, { via: 'local' });
    }
    const restored = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.deepEqual(restored.items.map((entry) => entry.name).sort(), [
      'a (2).txt',
      'a.txt',
    ]);
    assert.deepEqual(
      [
        readFileSync(join(root.folder, 'a.txt'), 'utf8'),
        readFileSync(join(root.folder, 'a (2).txt'), 'utf8'),
      ].sort(),
      ['primero', 'segundo distinto'].sort(),
    );
    await root.service.syncRoot(5_000);
    await root.service.syncRoot(5_000 + root.service.fullRescanMs);
    const rescanned = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(rescanned.total, 2);
    assert.deepEqual(rescanned.items.map((entry) => entry.name).sort(), [
      'a (2).txt',
      'a.txt',
    ]);
  } finally {
    await root.stop();
  }
});

test('Un archivo desaparecido por escaneo no aparece en la papelera', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'externo.txt'), 'dato');
    await root.service.syncRoot(1_000);
    const indexed = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    const locationId = indexed.items[0].storageId;
    await fsPromises.unlink(join(root.folder, 'externo.txt'));
    await root.service.syncRoot(2_000);
    assert.equal((await root.service.listTrash({ via: 'local' })).length, 0);
    assert.equal(root.service.indexedBytes(locationId), 0);
  } finally {
    await root.stop();
  }
});

test('Mover a a b libera a para un archivo nuevo y b conserva su id', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'a.txt'), 'contenido de b');
    await root.service.syncRoot(1_000);
    const original = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    const moved = await root.service.moveFile(
      original.id,
      { name: 'b.txt' },
      { via: 'local' },
    );
    writeFileSync(join(root.folder, 'a.txt'), 'contenido nuevo de a');
    await root.service.syncRoot(2_000);

    const listed = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(listed.total, 2);
    const a = listed.items.find((entry) => entry.name === 'a.txt');
    const b = listed.items.find((entry) => entry.name === 'b.txt');
    assert.equal(b.id, moved.id);
    assert.notEqual(a.id, b.id);
    assert.ok(
      root.sqlite
        .prepare(
          'select file_versions.uid from file_versions join files on files.id = file_versions.file_id where files.uid = ? and file_versions.is_current = 1',
        )
        .get(b.id)
        .uid.startsWith(`${b.id}:`),
    );
    assert.equal(
      readFileSync(join(root.folder, 'a.txt'), 'utf8'),
      'contenido nuevo de a',
    );
    assert.equal(
      readFileSync(join(root.folder, 'b.txt'), 'utf8'),
      'contenido de b',
    );

    await root.service.syncRoot(3_000);
    await root.service.syncRoot(3_000 + root.service.fullRescanMs);
    const rescanned = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(rescanned.total, 2);
    assert.equal(
      rescanned.items.find((entry) => entry.name === 'b.txt').id,
      moved.id,
    );
  } finally {
    await root.stop();
  }
});

test('Restaurar libera un uid ocupado por una fila no viva', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'a.txt'), 'papelera');
    await root.service.syncRoot(1_000);
    const original = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await root.service.trashFile(original.id, { via: 'local' }, 2_000);
    const trashId = (await root.service.listTrash({ via: 'local' }))[0].id;
    assert.match(trashId, /^trash:[a-f0-9]{64}$/);

    writeFileSync(join(root.folder, 'a.txt'), 'temporal');
    await root.service.syncRoot(3_000);
    await fsPromises.unlink(join(root.folder, 'a.txt'));
    await root.service.syncRoot(4_000);

    const restored = await root.service.restoreFile(trashId, { via: 'local' });
    assert.equal(restored.name, 'a.txt');
    assert.equal(readFileSync(join(root.folder, 'a.txt'), 'utf8'), 'papelera');
    assert.equal((await root.service.listTrash({ via: 'local' })).length, 0);
  } finally {
    await root.stop();
  }
});

test('Restaurar desplaza una fila viva atrasada que ocupa el uid de la ruta', async () => {
  const root = await createHarness();
  try {
    writeFileSync(join(root.folder, 'a.txt'), 'papelera');
    await root.service.syncRoot(1_000);
    const original = (
      await root.service.list({ via: 'local' }, { page: 1, pageSize: 100 })
    ).items[0];
    await root.service.trashFile(original.id, { via: 'local' }, 2_000);
    const trashId = (await root.service.listTrash({ via: 'local' }))[0].id;
    assert.match(trashId, /^trash:[a-f0-9]{64}$/);

    writeFileSync(join(root.folder, 'a.txt'), 'fila atrasada');
    await root.service.syncRoot(3_000);
    await fsPromises.unlink(join(root.folder, 'a.txt'));

    const restored = await root.service.restoreFile(trashId, { via: 'local' });
    assert.equal(restored.name, 'a.txt');
    assert.equal(readFileSync(join(root.folder, 'a.txt'), 'utf8'), 'papelera');
    const listed = await root.service.list(
      { via: 'local' },
      { page: 1, pageSize: 100 },
    );
    assert.equal(listed.total, 1);
    assert.equal(listed.items[0].id, restored.id);
  } finally {
    await root.stop();
  }
});
