import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, get as httpGet } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/${path}`), name);

const createDatabase = await load('db/database.js', 'createDatabase');
const FileContentService = await load(
  'modules/files/file-content.service.js',
  'FileContentService',
);
const FilePreviewService = await load(
  'modules/files/file-preview.service.js',
  'FilePreviewService',
);
const FilesException = await load(
  'modules/files/files.service.js',
  'FilesException',
);
const FilesService = await load(
  'modules/files/files.service.js',
  'FilesService',
);
const FilesController = await load(
  'modules/files/files.controller.js',
  'FilesController',
);
const FilesModule = await load('modules/files/files.module.js', 'FilesModule');
const CallerService = await load(
  'modules/network/caller.service.js',
  'CallerService',
);
const SetupService = await load(
  'modules/setup/setup.service.js',
  'SetupService',
);
const JoinService = await load('modules/setup/join.service.js', 'JoinService');
const ControlClient = await load(
  'modules/control/control.client.js',
  'ControlClient',
);
const readSpaceRange = await load('space/range.js', 'readSpaceRange');

const OWNER = 'owner-1';
const MEMBER = '6f1d2c1e-1b7a-4c47-9d0e-6a1f4f7c2b10';
const ADDRESS = '100.64.0.2';
const SPACE = 'b36bbb432aaf';
const FILE_ID = `${MEMBER}:${SPACE}:Viaje.mp4`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const caller = { via: 'tailnet', address: ADDRESS, login: null };

async function read(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function createHarness({
  bytes = randomBytes(10 * 1024 * 1024),
  limit = null,
  spaces = {},
} = {}) {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-content-'));
  const storageRoot = join(base, 'storage');
  mkdirSync(join(storageRoot, 'cache'), { recursive: true });
  const database = createDatabase({
    databasePath: join(base, 'root.sqlite'),
    migrationsFolder: join(import.meta.dirname, '../../drizzle'),
  });
  const sqlite = database.$client;
  sqlite
    .prepare(
      'insert into users (id, display_name, created_at) values (?, ?, 1)',
    )
    .run(OWNER, 'Ana');
  sqlite
    .prepare(
      "insert into network_settings (id, provider, scope, base_url) values (1, 'tailscale', 'test', 'https://root.test/')",
    )
    .run();
  sqlite
    .prepare(
      "insert into devices (id, user_id, kind, name, created_at) values (?, ?, 'pc', 'Laptop', 1)",
    )
    .run(MEMBER, OWNER);
  sqlite
    .prepare(
      'insert into device_endpoints (device_id, network_id, address) values (?, 1, ?)',
    )
    .run(MEMBER, ADDRESS);
  sqlite
    .prepare(
      "insert into storage_volumes (id, device_id, volume_key) values ('volume', ?, 'spaces')",
    )
    .run(MEMBER);
  sqlite
    .prepare(
      "insert into storage_locations (id, volume_id, location_key, name, relative_root, name_policy) values ('location', 'volume', ?, 'Música', '.', 'preserve')",
    )
    .run(SPACE);
  sqlite
    .prepare(
      "insert into files (id, uid, location_id, kind, name, name_key, search_name, extension, modified_at) values (1, ?, 'location', 'videos', 'Viaje.mp4', 'viaje.mp4', 'viaje.mp4', 'mp4', 100)",
    )
    .run(FILE_ID);
  sqlite
    .prepare(
      "insert into file_versions (id, uid, file_id, version_number, is_current, size_bytes, created_at) values (1, 'version-1', 1, 1, 1, ?, 1)",
    )
    .run(bytes.length);
  sqlite
    .prepare(
      "insert into file_locations (version_id, location_id, relative_path, path_key, verified_at) values (1, 'location', 'Viaje.mp4', 'viaje.mp4', 1)",
    )
    .run();
  if (limit !== null)
    sqlite
      .prepare('insert into settings (id, cache_limit_bytes) values (1, ?)')
      .run(limit);

  const service = new FileContentService(database, { storageRoot }, spaces);
  let online = true;
  let pulls = 0;
  let cut = false;
  let wrongHash = false;
  let responder = null;
  const requested = [];
  service.attachRemote({
    isConnected: () => online,
    pull: async (_deviceId, pull) => {
      pulls++;
      requested.push([pull.start, pull.end]);
      if (responder) return responder(pull);
      const block = bytes.subarray(pull.start, pull.end);
      const sent =
        cut && pulls === 1
          ? block.subarray(0, Math.floor(block.length / 2))
          : block;
      await service.acceptPull(
        pull.pullId,
        caller,
        wrongHash ? '0'.repeat(64) : sha256(block),
        Readable.from(sent),
      );
    },
  });

  return {
    bytes,
    base,
    storageRoot,
    database,
    service,
    sqlite,
    requested,
    pulls: () => pulls,
    setOnline: (value) => (online = value),
    setCut: (value) => (cut = value),
    setWrongHash: (value) => (wrongHash = value),
    setResponder: (value) => (responder = value),
    stop() {
      service.onModuleDestroy();
      sqlite.close();
      rmSync(base, { recursive: true, force: true });
    },
  };
}

async function createHttpHarness(root) {
  class HttpTestModule {}
  Module({
    controllers: [FilesController],
    providers: [
      { provide: FilesService, useValue: {} },
      { provide: FileContentService, useValue: root.service },
      { provide: FilePreviewService, useValue: {} },
      { provide: CallerService, useValue: { resolve: async () => caller } },
      {
        provide: SetupService,
        useValue: { getState: () => ({ role: 'root' }) },
      },
      { provide: JoinService, useValue: {} },
    ],
  })(HttpTestModule);
  const app = await NestFactory.create(HttpTestModule, new FastifyAdapter(), {
    logger: false,
  });
  new FilesModule({ httpAdapter: app.getHttpAdapter() }).onModuleInit();
  await app.listen(0, '127.0.0.1');
  const port = app.getHttpServer().address().port;
  return {
    app,
    base: `http://127.0.0.1:${port}`,
    async stop() {
      app.getHttpServer().closeIdleConnections?.();
      app.getHttpServer().closeAllConnections?.();
      await app.close();
    },
  };
}

test('Una lectura central pide solo los bloques que toca y responde 206', async () => {
  const root = createHarness();
  try {
    const start = 5 * 1024 * 1024;
    const end = start + 200_000;
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      `bytes=${start}-${end - 1}`,
    );
    assert.equal(content.status, 206);
    assert.equal(
      content.headers['content-range'],
      `bytes ${start}-${end - 1}/${root.bytes.length}`,
    );
    assert.equal(content.headers['accept-ranges'], 'bytes');
    assert.equal(content.headers['content-type'], 'video/mp4');
    assert.deepEqual(
      await read(content.stream),
      root.bytes.subarray(start, end),
    );
    assert.deepEqual(root.requested, [[4 * 1024 * 1024, 8 * 1024 * 1024]]);
  } finally {
    root.stop();
  }
});

test('Dos lectores del mismo bloque producen un pull y un corte se reintenta', async () => {
  const root = createHarness();
  root.setCut(true);
  try {
    const [left, right] = await Promise.all([
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=10-9999'),
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=20-8999'),
    ]);
    const [a, b] = await Promise.all([read(left.stream), read(right.stream)]);
    assert.deepEqual(a, root.bytes.subarray(10, 10_000));
    assert.deepEqual(b, root.bytes.subarray(20, 9_000));
    assert.equal(
      root.pulls(),
      2,
      'un intento cortado y un solo reintento compartido',
    );
  } finally {
    root.stop();
  }
});

test('Con el dueño apagado sirve bloques en caché y rechaza los que faltan', async () => {
  const root = createHarness();
  try {
    const cached = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-1023',
    );
    assert.deepEqual(await read(cached.stream), root.bytes.subarray(0, 1024));
    root.setOnline(false);
    const again = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=100-199',
    );
    assert.deepEqual(await read(again.stream), root.bytes.subarray(100, 200));
    await assert.rejects(
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=5000000-5000100'),
      (error) => error.code === 'owner_offline' && error.getStatus() === 503,
    );
  } finally {
    root.stop();
  }
});

test('Un hash incorrecto no se guarda y los rangos inválidos responden con código estable', async () => {
  const root = createHarness();
  root.setWrongHash(true);
  try {
    await assert.rejects(
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=0-99'),
      (error) => error.code === 'checksum_mismatch',
    );
    assert.equal(
      root.sqlite.prepare('select count(*) as total from cache_entries').get()
        .total,
      0,
    );
    for (const range of ['bytes=99999999-', 'bytes=5-1', 'items=0-']) {
      await assert.rejects(
        root.service.open(FILE_ID, { via: 'local' }, range),
        (error) =>
          error instanceof FilesException &&
          error.code === 'range_invalid' &&
          error.getStatus() === 416,
      );
    }
  } finally {
    root.stop();
  }
});

test('Un extraño y un dispositivo revocado no leen contenido', async () => {
  const root = createHarness();
  try {
    await assert.rejects(
      root.service.open(FILE_ID, {
        via: 'tailnet',
        address: '100.64.0.99',
        login: null,
      }),
      (error) => error.code === 'device_not_registered',
    );
    root.sqlite
      .prepare('update devices set revoked_at = 2 where id = ?')
      .run(MEMBER);
    await assert.rejects(
      root.service.open(FILE_ID, caller),
      (error) => error.code === 'device_not_registered',
    );
  } finally {
    root.stop();
  }
});

test('El lector del agente rechaza enlaces y cambios desde el índice', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-range-'));
  const space = join(base, 'space');
  const outside = join(base, 'outside');
  mkdirSync(space);
  mkdirSync(outside);
  writeFileSync(join(space, 'bien.bin'), '0123456789');
  writeFileSync(join(outside, 'secreto.bin'), 'secret');
  symlinkSync(join(outside, 'secreto.bin'), join(space, 'enlace.bin'));
  try {
    const details = (await import('node:fs/promises')).stat(
      join(space, 'bien.bin'),
    );
    const indexed = await details;
    assert.deepEqual(
      (
        await readSpaceRange(space, {
          path: 'bien.bin',
          start: 2,
          end: 6,
          size: 10,
          modifiedAt: Math.trunc(indexed.mtimeMs),
        })
      ).bytes,
      Buffer.from('2345'),
    );
    await assert.rejects(
      readSpaceRange(space, {
        path: 'enlace.bin',
        start: 0,
        end: 1,
        size: 6,
        modifiedAt: 1,
      }),
      (error) => error.code === 'path_symlink',
    );
    await assert.rejects(
      readSpaceRange(space, {
        path: '../outside/secreto.bin',
        start: 0,
        end: 1,
        size: 6,
        modifiedAt: 1,
      }),
      (error) => error.code === 'range_invalid',
    );
    await assert.rejects(
      readSpaceRange(space, {
        path: 'bien.bin',
        start: 0,
        end: 1,
        size: 11,
        modifiedAt: Math.trunc(indexed.mtimeMs),
      }),
      (error) => error.code === 'file_changed',
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('La expulsión LRU respeta el límite y no expulsa un bloque en uso', async () => {
  const root = createHarness({ limit: 4 * 1024 * 1024 });
  try {
    const held = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-4194303',
    );
    const heldReader = held.stream[Symbol.asyncIterator]();
    await heldReader.next();
    const other = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=4194304-8388607',
    );
    await read(other.stream);
    await new Promise((resolve) => setImmediate(resolve));
    const active = root.sqlite
      .prepare(
        'select offset_bytes, size_bytes from cache_entries where invalidated_at is null order by offset_bytes',
      )
      .all();
    assert.deepEqual(active, [
      { offset_bytes: 4 * 1024 * 1024, size_bytes: 4 * 1024 * 1024 },
    ]);
    assert.ok(
      active.reduce((total, entry) => total + entry.size_bytes, 0) <=
        4 * 1024 * 1024,
    );
    await heldReader.return();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    root.stop();
  }
});

test('Una versión nueva invalida y quita los bloques de la anterior', async () => {
  const root = createHarness();
  try {
    const cached = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    await read(cached.stream);
    const key = root.sqlite
      .prepare(
        'select object_key from cache_entries where invalidated_at is null',
      )
      .get().object_key;
    mkdirSync(join(root.storageRoot, 'previews'), { recursive: true });
    writeFileSync(join(root.storageRoot, 'previews', 'old-preview'), 'preview');
    root.sqlite
      .prepare(
        "insert into file_previews (version_id, kind, variant, format, width, height, object_key, size_bytes, checksum_algorithm, checksum, generated_at) values (1, 'image', 'thumb', 'webp', 1, 1, 'old-preview', 7, 'sha256', ?, 1)",
      )
      .run(sha256(Buffer.from('preview')));
    mkdirSync(join(root.base, 'data'));
    const files = new FilesService(
      root.database,
      { dataDir: join(root.base, 'data'), storageRoot: root.storageRoot },
      { getOwnerId: () => OWNER, getState: () => ({ role: 'root' }) },
      { list: async () => [] },
      {
        find: () => [
          {
            deviceId: MEMBER,
            space: { id: SPACE, name: 'Música', maxBytes: null },
          },
        ],
        all: () => [],
      },
      { publish: () => undefined },
      { onDelivered: () => undefined, attachIndex: () => undefined },
    );
    await files.applyDelta(MEMBER, {
      spaceId: SPACE,
      epoch: randomUUID(),
      cursor: 1,
      full: true,
      complete: true,
      changes: [
        {
          kind: 'upsert',
          file: {
            path: 'Viaje.mp4',
            sizeBytes: root.bytes.length,
            modifiedAt: 101,
          },
        },
      ],
    });
    assert.equal(
      root.sqlite.prepare('select invalidated_at from cache_entries').get()
        .invalidated_at !== null,
      true,
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.throws(() => readFileSync(join(root.storageRoot, 'cache', key)));
    assert.equal(
      root.sqlite.prepare('select count(*) as total from file_previews').get()
        .total,
      0,
    );
    assert.throws(() =>
      readFileSync(join(root.storageRoot, 'previews', 'old-preview')),
    );
    files.onModuleDestroy();
  } finally {
    root.stop();
  }
});

test('Solo el equipo dueño puede contestar el pull solicitado', async () => {
  const root = createHarness();
  try {
    root.sqlite
      .prepare(
        "insert into devices (id, user_id, kind, name, created_at) values ('7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21', ?, 'pc', 'Otra', 1)",
      )
      .run(OWNER);
    root.sqlite
      .prepare(
        "insert into device_endpoints (device_id, network_id, address) values ('7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21', 1, '100.64.0.3')",
      )
      .run();
    let wrongRefused = false;
    root.setResponder(async (pull) => {
      const block = root.bytes.subarray(pull.start, pull.end);
      await assert.rejects(
        root.service.acceptPull(
          pull.pullId,
          { via: 'tailnet', address: '100.64.0.3', login: null },
          sha256(block),
          Readable.from(block),
        ),
        (error) => error.code === 'pull_not_found',
      );
      wrongRefused = true;
      root.sqlite
        .prepare('update devices set revoked_at = 2 where id = ?')
        .run(MEMBER);
      await assert.rejects(
        root.service.acceptPull(
          pull.pullId,
          caller,
          sha256(block),
          Readable.from(block),
        ),
        (error) => error.code === 'pull_not_found',
      );
      root.sqlite
        .prepare('update devices set revoked_at = null where id = ?')
        .run(MEMBER);
      await root.service.acceptPull(
        pull.pullId,
        caller,
        sha256(block),
        Readable.from(block),
      );
    });
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    assert.deepEqual(await read(content.stream), root.bytes.subarray(0, 100));
    assert.equal(wrongRefused, true);
  } finally {
    root.stop();
  }
});

test('Un pull vencido libera al lector con pull_timeout', async () => {
  const root = createHarness();
  root.service.pullTimeoutMs = 20;
  root.setResponder(async () => undefined);
  try {
    await assert.rejects(
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=0-99'),
      (error) => error.code === 'pull_timeout' && error.getStatus() === 503,
    );
  } finally {
    root.stop();
  }
});

test('Un miembro pasa Range a su Root como stream y solo desde su dashboard local', async () => {
  const calls = [];
  const response = Readable.from(Buffer.from('rango'));
  response.statusCode = 206;
  response.headers = {
    'content-range': 'bytes 5-9/10',
    'content-type': 'video/mp4',
    'content-length': '5',
    'content-disposition': 'inline; filename="video.mp4"',
    'content-security-policy': "sandbox; default-src 'none'",
    'x-content-type-options': 'nosniff',
  };
  const controller = new FilesController(
    {},
    { resolve: async (request) => request.caller },
    { getState: () => ({ role: 'member' }) },
    {
      openRootContent: async (path, range) => {
        calls.push([path, range]);
        return response;
      },
    },
    {},
  );
  const sent = {};
  const reply = {
    code(status) {
      sent.status = status;
      return this;
    },
    headers(headers) {
      sent.headers = headers;
      return this;
    },
    send(stream) {
      sent.stream = stream;
      return this;
    },
  };
  await controller.fileContent(
    { caller: { via: 'local' }, headers: { range: 'bytes=5-9' } },
    reply,
    FILE_ID,
  );
  assert.deepEqual(calls, [
    [`/files/${encodeURIComponent(FILE_ID)}/content`, 'bytes=5-9'],
  ]);
  assert.equal(sent.status, 206);
  assert.equal(sent.stream, response);
  for (const name of [
    'content-length',
    'content-disposition',
    'content-security-policy',
    'x-content-type-options',
  ]) {
    assert.equal(sent.headers[name], response.headers[name], name);
  }
  await assert.rejects(
    controller.fileContent(
      { caller: { via: 'tailnet', address: ADDRESS }, headers: {} },
      reply,
      FILE_ID,
    ),
    (error) => error.code === 'local_only',
  );
});

test('Range abierto obtiene bloques bajo demanda y se detiene con el lector', async () => {
  const root = createHarness({ bytes: randomBytes(20 * 1024 * 1024) });
  try {
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-',
    );
    const reader = content.stream[Symbol.asyncIterator]();
    let received = 0;
    while (received < 4 * 1024 * 1024) {
      const chunk = await reader.next();
      assert.equal(chunk.done, false);
      received += chunk.value.length;
    }
    await reader.return();
    await new Promise((resolve) => setImmediate(resolve));
    const stoppedAt = root.requested.length;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(root.requested.length, stoppedAt);
    assert.ok(stoppedAt <= 2, JSON.stringify(root.requested));
    assert.deepEqual(root.requested[0], [0, 4 * 1024 * 1024]);
  } finally {
    root.stop();
  }
});

test('Acepta rangos abiertos, sufijos y el primero de varios; limita el final y trata vacíos', async () => {
  const root = createHarness({ bytes: Buffer.from('0123456789') });
  try {
    for (const [range, expected, contentRange] of [
      ['bytes=4-', '456789', 'bytes 4-9/10'],
      ['bytes=-3', '789', 'bytes 7-9/10'],
      ['bytes=7-99', '789', 'bytes 7-9/10'],
      ['bytes=1-2,7-8', '12', 'bytes 1-2/10'],
    ]) {
      const content = await root.service.open(FILE_ID, { via: 'local' }, range);
      assert.equal(String(await read(content.stream)), expected);
      assert.equal(content.headers['content-range'], contentRange);
    }
  } finally {
    root.stop();
  }

  const empty = createHarness({ bytes: Buffer.alloc(0) });
  try {
    const whole = await empty.service.open(FILE_ID, { via: 'local' });
    assert.equal(whole.status, 200);
    assert.equal((await read(whole.stream)).length, 0);
    await assert.rejects(
      empty.service.open(FILE_ID, { via: 'local' }, 'bytes=0-'),
      (error) => error.code === 'range_invalid',
    );
  } finally {
    empty.stop();
  }
});

test('Solo medios seguros van inline y toda respuesta queda aislada', async () => {
  const root = createHarness({ bytes: Buffer.from('contenido') });
  try {
    for (const [name, kind, extension, disposition, type] of [
      ['vector.svg', 'images', 'svg', 'attachment', 'application/octet-stream'],
      [
        'pagina.html',
        'documents',
        'html',
        'attachment',
        'application/octet-stream',
      ],
      ['foto.jpg', 'images', 'jpg', 'inline', 'image/jpeg'],
      ['mal"\r\nnombre.jpg', 'images', 'jpg', 'inline', 'image/jpeg'],
    ]) {
      root.sqlite
        .prepare(
          'update files set name = ?, kind = ?, extension = ? where id = 1',
        )
        .run(name, kind, extension);
      const content = await root.service.open(FILE_ID, { via: 'local' });
      assert.equal(content.headers['content-type'], type);
      assert.match(
        content.headers['content-disposition'],
        new RegExp(`^${disposition};`),
      );
      assert.doesNotMatch(content.headers['content-disposition'], /[\r\n]/);
      assert.equal(content.headers['x-content-type-options'], 'nosniff');
      assert.equal(
        content.headers['content-security-policy'],
        "sandbox; default-src 'none'",
      );
    }
  } finally {
    root.stop();
  }
});

test('Rechaza Content-Length incorrecto y una segunda respuesta al mismo pull', async () => {
  const root = createHarness();
  let checked = false;
  root.setResponder(async (pull) => {
    const block = root.bytes.subarray(pull.start, pull.end);
    await assert.rejects(
      root.service.acceptPull(
        pull.pullId,
        caller,
        sha256(block),
        Readable.from(block),
        String(block.length + 1),
      ),
      (error) => error.code === 'pull_size_mismatch',
    );
    const first = new PassThrough();
    const receiving = root.service.acceptPull(
      pull.pullId,
      caller,
      sha256(block),
      first,
      String(block.length),
    );
    await assert.rejects(
      root.service.acceptPull(
        pull.pullId,
        caller,
        sha256(block),
        Readable.from(block),
        String(block.length),
      ),
      (error) => error.code === 'pull_not_found',
    );
    first.end(block);
    await receiving;
    checked = true;
  });
  try {
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    await read(content.stream);
    assert.equal(checked, true);
  } finally {
    root.stop();
  }
});

test('Un cuerpo que no termina vence, cierra y limpia su temporal', async () => {
  const root = createHarness();
  root.service.pullTimeoutMs = 30;
  root.setResponder(async (pull) => {
    const body = new PassThrough();
    await root.service
      .acceptPull(pull.pullId, caller, '0'.repeat(64), body)
      .catch(() => undefined);
  });
  try {
    await assert.rejects(
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=0-99'),
      (error) => error.code === 'pull_timeout',
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(readdirSync(join(root.storageRoot, 'cache')), []);
  } finally {
    root.stop();
  }
});

test('El tercer bloque espera un turno por computadora', async () => {
  const root = createHarness();
  root.service.pullTimeoutMs = 500;
  const pending = [];
  let requestedTwo;
  let requestedThree;
  const twoRequested = new Promise((resolve) => (requestedTwo = resolve));
  const threeRequested = new Promise((resolve) => (requestedThree = resolve));
  root.setResponder(async (pull) => {
    pending.push(pull);
    if (pending.length === 2) requestedTwo();
    if (root.requested.length === 3) requestedThree();
  });
  try {
    const openings = [0, 4 * 1024 * 1024, 8 * 1024 * 1024].map((start) =>
      root.service.open(
        FILE_ID,
        { via: 'local' },
        `bytes=${start}-${start + 9}`,
      ),
    );
    await twoRequested;
    assert.equal(root.requested.length, 2);
    const first = pending.shift();
    const firstBytes = root.bytes.subarray(first.start, first.end);
    await root.service.acceptPull(
      first.pullId,
      caller,
      sha256(firstBytes),
      Readable.from(firstBytes),
    );
    await threeRequested;
    assert.equal(root.requested.length, 3);
    for (const pull of pending.splice(0)) {
      const bytes = root.bytes.subarray(pull.start, pull.end);
      await root.service.acceptPull(
        pull.pullId,
        caller,
        sha256(bytes),
        Readable.from(bytes),
      );
    }
    const contents = await Promise.all(openings);
    await Promise.all(contents.map((content) => read(content.stream)));
    assert.equal(root.service.slotWaiters.size, 0);
    assert.equal(root.service.devicePulls.size, 0);
  } finally {
    root.stop();
  }
});

test('Verifica el hash del bloque en disco y vuelve a obtenerlo si cambió', async () => {
  const root = createHarness();
  try {
    const first = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    await read(first.stream);
    const key = root.sqlite
      .prepare(
        'select object_key from cache_entries where invalidated_at is null',
      )
      .get().object_key;
    writeFileSync(
      join(root.storageRoot, 'cache', key),
      Buffer.alloc(4 * 1024 * 1024, 7),
    );
    const second = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    assert.deepEqual(await read(second.stream), root.bytes.subarray(0, 100));
    assert.equal(root.pulls(), 2);
  } finally {
    root.stop();
  }
});

test('Al iniciar limpia archivos huérfanos y filas sin archivo', async () => {
  const root = createHarness();
  try {
    const cache = join(root.storageRoot, 'cache');
    writeFileSync(join(cache, 'orphan'), 'x');
    writeFileSync(
      join(cache, 'abc.12345678-1234-1234-1234-123456789abc.tmp'),
      'partial',
    );
    writeFileSync(join(cache, 'invalidated'), 'old');
    root.sqlite
      .prepare(
        "insert into cache_entries (version_id, offset_bytes, size_bytes, object_key, checksum_algorithm, checksum, created_at, last_accessed_at, invalidated_at) values (1, 1, 1, 'invalidated', 'sha256', ?, 1, 1, 2)",
      )
      .run(sha256(Buffer.from('x')));
    root.sqlite
      .prepare(
        "insert into cache_entries (version_id, offset_bytes, size_bytes, object_key, checksum_algorithm, checksum, created_at, last_accessed_at) values (1, 0, 1, 'missing', 'sha256', ?, 1, 1)",
      )
      .run(sha256(Buffer.from('x')));
    await root.service.onModuleInit();
    assert.deepEqual(readdirSync(cache), []);
    assert.equal(
      root.sqlite.prepare('select count(*) as total from cache_entries').get()
        .total,
      0,
    );
  } finally {
    root.stop();
  }
});

test('El agente limita un bloque y rechaza enlaces finales e intermedios', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-range-links-'));
  const space = join(base, 'space');
  const outside = join(base, 'outside');
  mkdirSync(space);
  mkdirSync(outside);
  writeFileSync(join(outside, 'file.bin'), 'secret');
  symlinkSync(join(outside, 'file.bin'), join(space, 'final.bin'));
  symlinkSync(outside, join(space, 'middle'));
  try {
    await assert.rejects(
      readSpaceRange(space, {
        path: 'final.bin',
        start: 0,
        end: 1,
        size: 6,
        modifiedAt: 1,
      }),
      (error) => error.code === 'path_symlink',
    );
    await assert.rejects(
      readSpaceRange(space, {
        path: 'middle/file.bin',
        start: 0,
        end: 1,
        size: 6,
        modifiedAt: 1,
      }),
      (error) => error.code === 'path_symlink',
    );
    await assert.rejects(
      readSpaceRange(space, {
        path: 'file.bin',
        start: 0,
        end: 4 * 1024 * 1024 + 1,
        size: 5 * 1024 * 1024,
        modifiedAt: 1,
      }),
      (error) => error.code === 'range_invalid',
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Fastify recibe el bloque crudo que envía un ControlClient real', async () => {
  const root = createHarness({ bytes: randomBytes(5 * 1024 * 1024) });
  const http = await createHttpHarness(root);
  const agent = createServer((request, response) => {
    const url = new URL(request.url, 'http://space');
    const start = Number(url.searchParams.get('start'));
    const end = Number(url.searchParams.get('end'));
    const bytes = root.bytes.subarray(start, end);
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(bytes.length),
      'x-cubik-sha256': sha256(bytes),
    });
    response.end(bytes);
  });
  await new Promise((resolve) => agent.listen(0, '127.0.0.1', resolve));
  const client = new ControlClient(
    { get: () => ({ apiUrl: http.base }) },
    {
      openTunnel: (url) =>
        new Promise((resolve, reject) => {
          const socket = connect(Number(url.port), url.hostname, () =>
            resolve(socket),
          );
          socket.once('error', reject);
        }),
    },
    {
      getAgent: async () => ({
        url: `http://127.0.0.1:${agent.address().port}`,
        token: 'test',
      }),
    },
    {},
  );
  root.service.attachRemote({
    isConnected: () => true,
    pull: async (_deviceId, pull) => {
      await client.handle({ type: 'file.pull', data: pull });
    },
  });
  try {
    const response = await fetch(
      `${http.base}/files/${encodeURIComponent(FILE_ID)}/content`,
      {
        headers: { range: 'bytes=10-99' },
      },
    );
    assert.equal(response.status, 206);
    assert.deepEqual(
      Buffer.from(await response.arrayBuffer()),
      root.bytes.subarray(10, 100),
    );
    assert.equal(
      root.sqlite
        .prepare(
          'select count(*) as total from cache_entries where invalidated_at is null',
        )
        .get().total,
      1,
    );
  } finally {
    client.onModuleDestroy();
    agent.closeAllConnections();
    await new Promise((resolve) => agent.close(resolve));
    await http.stop();
    root.stop();
  }
});

test('Fastify no inicia otro pull después de observar el cierre del lector', async () => {
  const root = createHarness({ bytes: randomBytes(20 * 1024 * 1024) });
  const http = await createHttpHarness(root);
  try {
    await new Promise((resolve, reject) => {
      const request = httpGet(
        `${http.base}/files/${encodeURIComponent(FILE_ID)}/content`,
        { headers: { range: 'bytes=0-' } },
        (response) => {
          let bytes = 0;
          response.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes >= 4 * 1024 * 1024) {
              response.once('close', resolve);
              response.destroy();
            }
          });
        },
      );
      request.once('error', reject);
    });
    await new Promise((resolve) => setImmediate(resolve));
    const stoppedAt = root.requested.length;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(root.requested.length, stoppedAt);
    assert.ok(stoppedAt <= 2, JSON.stringify(root.requested));
    assert.deepEqual(root.requested[0], [0, 4 * 1024 * 1024]);
  } finally {
    await http.stop();
    root.stop();
  }
});

test('Fastify aísla SVG y HTML y solo sirve JPEG inline', async () => {
  const root = createHarness({ bytes: Buffer.from('contenido') });
  const http = await createHttpHarness(root);
  try {
    for (const [name, kind, extension, disposition, type] of [
      ['vector.svg', 'images', 'svg', 'attachment', 'application/octet-stream'],
      [
        'pagina.html',
        'documents',
        'html',
        'attachment',
        'application/octet-stream',
      ],
      ['foto.jpg', 'images', 'jpg', 'inline', 'image/jpeg'],
      ['mal"\r\nnombre.jpg', 'images', 'jpg', 'inline', 'image/jpeg'],
    ]) {
      root.sqlite
        .prepare(
          'update files set name = ?, kind = ?, extension = ? where id = 1',
        )
        .run(name, kind, extension);
      const response = await fetch(
        `${http.base}/files/${encodeURIComponent(FILE_ID)}/content`,
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), type);
      assert.match(
        response.headers.get('content-disposition'),
        new RegExp(`^${disposition};`),
      );
      assert.doesNotMatch(
        response.headers.get('content-disposition'),
        /[\r\n]/,
      );
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(
        response.headers.get('content-security-policy'),
        "sandbox; default-src 'none'",
      );
      await response.arrayBuffer();
    }
  } finally {
    await http.stop();
    root.stop();
  }
});

test('Un cuerpo más largo que el bloque se rechaza mientras llega y se reintenta', async () => {
  const root = createHarness();
  root.setResponder(async (pull) => {
    const block = root.bytes.subarray(pull.start, pull.end);
    const sent =
      root.pulls() === 1 ? Buffer.concat([block, Buffer.from('extra')]) : block;
    await root.service.acceptPull(
      pull.pullId,
      caller,
      sha256(block),
      Readable.from(sent),
    );
  });
  try {
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    assert.deepEqual(await read(content.stream), root.bytes.subarray(0, 100));
    assert.equal(root.pulls(), 2);
    assert.equal(
      root.sqlite
        .prepare(
          'select count(*) as total from cache_entries where invalidated_at is null',
        )
        .get().total,
      1,
    );
  } finally {
    root.stop();
  }
});

test('La expulsión no entra entre localizar un bloque y empezar a leerlo', async () => {
  const root = createHarness();
  try {
    const first = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    await read(first.stream);
    root.sqlite
      .prepare('insert into settings (id, cache_limit_bytes) values (1, 0)')
      .run();
    const original = root.service.validCacheFile.bind(root.service);
    let entered;
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const started = new Promise((resolve) => (entered = resolve));
    root.service.validCacheFile = async (...args) => {
      entered();
      await held;
      return original(...args);
    };
    const secondOpening = root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    await started;
    await root.service.evict();
    assert.equal(
      root.sqlite
        .prepare(
          'select count(*) as total from cache_entries where invalidated_at is null',
        )
        .get().total,
      1,
    );
    release();
    const second = await secondOpening;
    assert.deepEqual(await read(second.stream), root.bytes.subarray(0, 100));
  } finally {
    root.stop();
  }
});

test('Dos bloques concurrentes conservan su hold antes de hacerse visibles al LRU', async () => {
  const root = createHarness({ limit: 4 * 1024 * 1024 });
  const pulls = [];
  let twoPulls;
  const bothRequested = new Promise((resolve) => (twoPulls = resolve));
  root.setResponder(async (pull) => {
    pulls.push(pull);
    if (pulls.length === 2) twoPulls();
  });

  let releaseFirstEviction;
  let firstEvictionEntered;
  let secondEvictionFinished;
  const firstEviction = new Promise(
    (resolve) => (firstEvictionEntered = resolve),
  );
  const secondEviction = new Promise(
    (resolve) => (secondEvictionFinished = resolve),
  );
  const evictionGate = new Promise(
    (resolve) => (releaseFirstEviction = resolve),
  );
  const originalEvict = root.service.evict.bind(root.service);
  let evictions = 0;
  root.service.evict = async (...args) => {
    evictions++;
    if (evictions === 1) {
      firstEvictionEntered();
      await evictionGate;
    }
    const result = await originalEvict(...args);
    if (evictions === 2) secondEvictionFinished();
    return result;
  };

  try {
    const openings = [0, 4 * 1024 * 1024].map((start) =>
      root.service.open(
        FILE_ID,
        { via: 'local' },
        `bytes=${start}-${start + 9}`,
      ),
    );
    await bothRequested;
    const [first, second] = pulls;
    const firstBytes = root.bytes.subarray(first.start, first.end);
    const firstAnswer = root.service.acceptPull(
      first.pullId,
      caller,
      sha256(firstBytes),
      Readable.from(firstBytes),
    );
    await firstEviction;
    const secondBytes = root.bytes.subarray(second.start, second.end);
    await root.service.acceptPull(
      second.pullId,
      caller,
      sha256(secondBytes),
      Readable.from(secondBytes),
    );
    await secondEviction;
    releaseFirstEviction();
    await firstAnswer;
    const contents = await Promise.all(openings);
    assert.equal(
      root.sqlite
        .prepare(
          'select count(*) as total from cache_entries where invalidated_at is null',
        )
        .get().total,
      2,
    );
    await Promise.all(contents.map((content) => read(content.stream)));
  } finally {
    root.stop();
  }
});

test('Un corte del agente local elimina su temporal', async () => {
  const bytes = randomBytes(4 * 1024 * 1024);
  const agent = createServer((_request, response) => {
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'x-cubik-sha256': sha256(bytes),
    });
    response.flushHeaders();
    response.write(bytes.subarray(0, 100));
    setImmediate(() => response.socket.destroy());
  });
  await new Promise((resolve) => agent.listen(0, '127.0.0.1', resolve));
  const root = createHarness({
    bytes,
    spaces: {
      getAgent: async () => ({
        url: `http://127.0.0.1:${agent.address().port}`,
        token: 'test',
      }),
    },
  });
  root.sqlite
    .prepare("update devices set kind = 'root' where id = ?")
    .run(MEMBER);
  try {
    await assert.rejects(
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=0-99'),
    );
    assert.deepEqual(readdirSync(join(root.storageRoot, 'cache')), []);
  } finally {
    agent.closeAllConnections();
    await new Promise((resolve) => agent.close(resolve));
    root.stop();
  }
});

test('Si no puede abrir el temporal del pull rechaza al lector sin esperar timeout', async () => {
  const root = createHarness();
  root.service.pullTimeoutMs = 5_000;
  root.setResponder(async (pull) => {
    const pending = root.service.pulls.get(pull.pullId);
    mkdirSync(pending.temporary);
    await root.service.acceptPull(
      pull.pullId,
      caller,
      sha256(root.bytes.subarray(pull.start, pull.end)),
      Readable.from(root.bytes.subarray(pull.start, pull.end)),
    );
  });
  try {
    await assert.rejects(
      root.service.open(FILE_ID, { via: 'local' }, 'bytes=0-99'),
      (error) => error.code !== 'pull_timeout',
    );
  } finally {
    root.stop();
  }
});

test('Una expulsión desprendida rechazada se registra sin unhandled rejection', async () => {
  const root = createHarness();
  const warnings = [];
  root.service.logger.warn = (message) => warnings.push(message);
  try {
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    root.service.evict = async () => {
      throw new Error('eviction failed');
    };
    await read(content.stream);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(warnings, ['eviction failed']);
  } finally {
    root.stop();
  }
});

test('Una señal abortada no inicia un bloque nuevo', async () => {
  const root = createHarness();
  try {
    const file = root.service.find(FILE_ID);
    const abort = new AbortController();
    abort.abort();
    const chunks = root.service.rangeChunks(
      file,
      0,
      root.bytes.length,
      abort.signal,
      { block: null },
    );
    assert.equal((await chunks.next()).done, true);
    assert.deepEqual(root.requested, []);
  } finally {
    root.stop();
  }
});

test('Un lector que se va antes de leer devuelve el primer bloque', async () => {
  const root = createHarness();
  try {
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    assert.equal(root.service.readers.size, 1, 'open sostiene el bloque');

    const closed = once(content.stream, 'close');
    content.stream.destroy();
    await closed;

    assert.equal(
      root.service.readers.size,
      0,
      'un bloque sostenido para siempre no se puede expulsar',
    );
  } finally {
    root.stop();
  }
});

test('El stream reutiliza el primer bloque que open dejó sostenido', async () => {
  const root = createHarness();
  const original = root.service.validCacheFile.bind(root.service);
  let validations = 0;
  root.service.validCacheFile = async (...args) => {
    validations++;
    return original(...args);
  };
  try {
    const content = await root.service.open(
      FILE_ID,
      { via: 'local' },
      'bytes=0-99',
    );
    await read(content.stream);
    assert.equal(
      validations,
      0,
      'el bloque recién traído no se localiza ni valida otra vez',
    );
  } finally {
    root.stop();
  }
});
