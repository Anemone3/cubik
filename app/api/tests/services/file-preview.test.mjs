import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import sharp from 'sharp';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) => pick(await import(`../../dist/${path}`), name);
const createDatabase = await load('db/database.js', 'createDatabase');
const FilePreviewService = await load('modules/files/file-preview.service.js', 'FilePreviewService');
const FilesController = await load('modules/files/files.controller.js', 'FilesController');
const FilesService = await load('modules/files/files.service.js', 'FilesService');
const openSafeFile = await load('space/safe-open.js', 'openSafeFile');
const readSafeFile = await load('space/safe-open.js', 'readSafeFile');
const readAgentBuild = await load('modules/spaces/agent-build.js', 'readAgentBuild');
const FileContentService = await load('modules/files/file-content.service.js', 'FileContentService');
const FilesModule = await load('modules/files/files.module.js', 'FilesModule');
const CallerService = await load('modules/network/caller.service.js', 'CallerService');
const SetupService = await load('modules/setup/setup.service.js', 'SetupService');
const JoinService = await load('modules/setup/join.service.js', 'JoinService');
const createAgentHandler = await load('space/agent.js', 'createAgentHandler');
const generatePreview = await load('space/preview.js', 'generatePreview');

const OWNER = 'owner-1';
const DEVICE = '6f1d2c1e-1b7a-4c47-9d0e-6a1f4f7c2b10';
const ADDRESS = '100.64.0.2';
const SPACE = 'b36bbb432aaf';
const FILE_ID = `${DEVICE}:${SPACE}:foto.png`;
const caller = { via: 'tailnet', address: ADDRESS, login: null };
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function read(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function webp(width = 10, height = 10) {
  return sharp({
    create: { width, height, channels: 3, background: '#cc3366' },
  })
    .webp()
    .toBuffer();
}

function captureRemote(root) {
  let answer;
  const requested = new Promise((resolve) => {
    answer = resolve;
  });
  root.service.attachRemote({
    isConnected: () => true,
    preview: async (_device, request) => answer(request),
  });
  return requested;
}

function putRaw(url, headers, write) {
  return new Promise((resolve) => {
    const request = httpRequest(
      url,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream', ...headers },
      }, (response) => {
      response.resume();
      response.once('end', () =>
        resolve({
          status: response.statusCode,
          connection: response.headers.connection,
        }),
      );
    });
    request.once('error', (error) => resolve({ error }));
    write(request);
  });
}

async function harness({ local = true, content = 'image' } = {}) {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-preview-'));
  const storageRoot = join(base, 'storage');

  const space = join(base, 'space');
  mkdirSync(storageRoot, { recursive: true });
  mkdirSync(space, { recursive: true });
  if (content === 'image') {
    await sharp({ create: { width: 1600, height: 800, channels: 3, background: '#336699' } })
      .png()
      .toFile(join(space, 'foto.png'));
  } else {
    writeFileSync(join(space, 'foto.png'), 'not an image');
  }
  const details = await (await import('node:fs/promises')).stat(join(space, 'foto.png'));
  const indexedModifiedAt = Math.trunc(details.mtimeMs);
  const database = createDatabase({
    databasePath: join(base, 'root.sqlite'),
    migrationsFolder: join(import.meta.dirname, '../../drizzle'),
  });
  const sqlite = database.$client;
  sqlite.prepare('insert into users (id, display_name, created_at) values (?, ?, 1)').run(OWNER, 'Ana');
  sqlite.prepare("insert into network_settings (id, provider, scope, base_url) values (1, 'tailscale', 'test', 'https://root.test/')").run();
  sqlite.prepare("insert into devices (id, user_id, kind, name, created_at) values (?, ?, ?, 'Equipo', 1)").run(DEVICE, OWNER, local ? 'root' : 'pc');
  sqlite.prepare('insert into device_endpoints (device_id, network_id, address) values (?, 1, ?)').run(DEVICE, ADDRESS);
  sqlite.prepare("insert into storage_volumes (id, device_id, volume_key) values ('volume', ?, 'spaces')").run(DEVICE);
  sqlite.prepare("insert into storage_locations (id, volume_id, location_key, name, relative_root, name_policy) values ('location', 'volume', ?, 'Fotos', '.', 'preserve')").run(SPACE);
  sqlite.prepare("insert into files (id, uid, location_id, kind, name, name_key, search_name, extension, modified_at) values (1, ?, 'location', 'images', 'foto.png', 'foto.png', 'foto.png', 'png', ?)").run(FILE_ID, indexedModifiedAt);
  sqlite.prepare("insert into file_versions (id, uid, file_id, version_number, is_current, size_bytes, created_at) values (1, 'version-1', 1, 1, 1, ?, 1)").run(details.size);
  sqlite.prepare("insert into file_locations (version_id, location_id, relative_path, path_key, verified_at) values (1, 'location', 'foto.png', 'foto.png', 1)").run();

  let agent = null;
  if (local) {
    agent = createServer(createAgentHandler({
      token: 'test',
      incoming: {},
      readUsage: async () => ({}),
      readIndex: async () => [],
      generatePreview: (path, variant, size, modifiedAt) =>
        generatePreview(space, path, variant, size, modifiedAt),
    }));
    await new Promise((resolve) => agent.listen(0, '127.0.0.1', resolve));
  }
  const service = new FilePreviewService(database, { storageRoot }, {
    getAgent: async () => ({ url: `http://127.0.0.1:${agent.address().port}`, token: 'test' }),
  });
  await service.onModuleInit();
  return {
    base, storageRoot, space, database, sqlite, service, agent,
    async stop() {
      service.onModuleDestroy();
      if (agent) {
        agent.closeAllConnections();

        await new Promise((resolve) => agent.close(resolve));
      }
      sqlite.close();
      rmSync(base, { recursive: true, force: true });
    },
  };
}

async function httpHarness(root) {
  class PreviewHttpModule {}
  Module({
    controllers: [FilesController],
    providers: [
      { provide: FilesService, useValue: {} },
      { provide: FileContentService, useValue: {} },
      { provide: FilePreviewService, useValue: root.service },
      {
        provide: CallerService,
        useValue: {
          resolve: async (request) => ({
            via: 'tailnet',
            address: request.headers['x-test-address'],
            login: null,
          }),
        },
      },
      { provide: SetupService, useValue: { getState: () => ({ role: 'root' }) } },
      { provide: JoinService, useValue: {} },
    ],
  })(PreviewHttpModule);
  const app = await NestFactory.create(PreviewHttpModule, new FastifyAdapter(), { logger: false });
  new FilesModule({ httpAdapter: app.getHttpAdapter() }).onModuleInit();
  await app.listen(0, '127.0.0.1');
  return {
    base: `http://127.0.0.1:${app.getHttpServer().address().port}`,
    async stop() {
      app.getHttpServer().closeIdleConnections?.();
      app.getHttpServer().closeAllConnections?.();
      await app.close();
    },
  };
}

test('genera WebP una vez y la segunda lectura sale del disco', async () => {
  const root = await harness();
  let generations = 0;
  const generate = root.service.generate.bind(root.service);
  root.service.generate = async (...args) => {
    generations++;
    return generate(...args);
  };
  try {
    const first = await root.service.open(FILE_ID, 'thumb', { via: 'local' });
    const bytes = await read(first.stream);
    assert.equal((await sharp(bytes).metadata()).format, 'webp');
    assert.equal((await sharp(bytes).metadata()).width, 256);
    const second = await root.service.open(FILE_ID, 'thumb', { via: 'local' });
    assert.deepEqual(await read(second.stream), bytes);
    assert.equal(generations, 1);
    assert.match(first.headers.etag, /^"[a-f0-9]{64}"$/);
  } finally { await root.stop(); }
});

test('dos lectores comparten una sola generación', async () => {
  const root = await harness();
  let calls = 0;
  const original = root.service.generate.bind(root.service);
  root.service.generate = async (...args) => { calls++; return original(...args); };
  try {
    const [a, b] = await Promise.all([
      root.service.open(FILE_ID, 'medium', { via: 'local' }),
      root.service.open(FILE_ID, 'medium', { via: 'local' }),
    ]);
    assert.deepEqual(await read(a.stream), await read(b.stream));
    assert.equal(calls, 1);
  } finally { await root.stop(); }
});

test('sin dueño rechaza; con preview almacenada sirve aunque esté apagado', async () => {
  const root = await harness({ local: false });
  root.service.attachRemote({ isConnected: () => false, preview: async () => {} });
  try {
    await assert.rejects(root.service.open(FILE_ID, 'thumb', { via: 'local' }), (e) => e.code === 'owner_offline' && e.getStatus() === 503);
    const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } }).webp().toBuffer();
    mkdirSync(join(root.storageRoot, 'previews'), { recursive: true });
    writeFileSync(join(root.storageRoot, 'previews', 'stored'), bytes);
    root.sqlite.prepare("insert into file_previews (version_id, kind, variant, format, width, height, object_key, size_bytes, checksum_algorithm, checksum, generated_at) values (1, 'image', 'thumb', 'webp', 10, 10, 'stored', ?, 'sha256', ?, 1)").run(bytes.length, sha256(bytes));
    const stored = await root.service.open(FILE_ID, 'thumb', { via: 'local' });
    assert.deepEqual(await read(stored.stream), bytes);
  } finally { await root.stop(); }
});

test('hash remoto incorrecto se rechaza y no se almacena', async () => {
  const root = await harness({ local: false });
  root.service.attachRemote({
    isConnected: () => true,
    preview: async (_device, request) => {
      await root.service.accept(request.requestId, caller, '0'.repeat(64), undefined, '10', '10', '5', Readable.from(Buffer.from('wrong')));
    },
  });
  try {
    await assert.rejects(root.service.open(FILE_ID, 'thumb', { via: 'local' }), (e) => e.code === 'checksum_mismatch');
    assert.equal(root.sqlite.prepare('select count(*) total from file_previews').get().total, 0);
  } finally { await root.stop(); }
});

test('un archivo no imagen se recuerda y no vuelve a generar', async () => {
  const root = await harness({ content: 'text' });
  let calls = 0;
  const original = root.service.generate.bind(root.service);
  root.service.generate = async (...args) => { calls++; return original(...args); };
  try {
    for (let i = 0; i < 2; i++) {
      await assert.rejects(root.service.open(FILE_ID, 'thumb', { via: 'local' }), (e) => e.code === 'not_an_image');
    }
    assert.equal(calls, 1);
  } finally { await root.stop(); }
});

test('el worker vence, mata el proceso y no deja preview', async () => {
  const root = await harness();
  try {
    const version = root.sqlite
      .prepare('select size_bytes as size from file_versions where id = 1')
      .get();
    const file = root.sqlite
      .prepare('select modified_at as modifiedAt from files where id = 1')
      .get();
    let pid = 0;
    await assert.rejects(
      generatePreview(
        root.space,
        'foto.png',
        'thumb',
        version.size,
        file.modifiedAt,
        25,
        (spawned) => {
          pid = spawned;
        },
      ),
      (e) => e.code === 'preview_timeout',
    );
    assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), (error) => error.code === 'ESRCH');
    assert.deepEqual(readdirSync(root.space), ['foto.png']);
    assert.deepEqual(readdirSync(join(root.storageRoot, 'previews')), []);
  } finally { await root.stop(); }
});

test('no sigue enlaces simbólicos y rechaza extraños o revocados', async () => {
  const root = await harness();
  const http = await httpHarness(root);
  symlinkSync(join(root.space, 'foto.png'), join(root.space, 'link.png'));
  try {
    const version = root.sqlite
      .prepare('select size_bytes as size from file_versions where id = 1')
      .get();
    const file = root.sqlite
      .prepare('select modified_at as modifiedAt from files where id = 1')
      .get();
    await assert.rejects(
      generatePreview(
        root.space,
        'link.png',
        'thumb',
        version.size,
        file.modifiedAt,
      ),
      (e) => e.code === 'path_symlink',
    );
    const url = `${http.base}/files/${encodeURIComponent(FILE_ID)}/preview?variant=thumb`;
    const stranger = await fetch(url, {
      headers: { 'x-test-address': '100.64.0.99' },
    });
    assert.equal(stranger.status, 403);
    assert.equal((await stranger.json()).code, 'device_not_registered');
    root.sqlite.prepare('update devices set revoked_at = 2 where id = ?').run(DEVICE);
    const revoked = await fetch(url, {
      headers: { 'x-test-address': ADDRESS },
    });
    assert.equal(revoked.status, 403);
    assert.equal((await revoked.json()).code, 'device_not_registered');
  } finally {
    await http.stop();
    await root.stop();
  }
});

test('al iniciar limpia temporales, huérfanos y filas sin objeto', async () => {
  const root = await harness();
  try {
    const directory = join(root.storageRoot, 'previews');
    writeFileSync(join(directory, `preview.${randomUUID()}.tmp`), 'partial');
    writeFileSync(join(directory, 'orphan'), 'orphan');
    root.sqlite.prepare("insert into file_previews (version_id, kind, variant, format, width, height, object_key, size_bytes, checksum_algorithm, checksum, generated_at) values (1, 'image', 'thumb', 'webp', 1, 1, 'missing', 1, 'sha256', ?, 1)").run(sha256(Buffer.from('x')));
    await root.service.onModuleInit();
    assert.deepEqual(readdirSync(directory), []);
    assert.equal(root.sqlite.prepare('select count(*) total from file_previews').get().total, 0);
  } finally { await root.stop(); }
});


test('HTTP usa la versión para immutable, ETag y 304', async () => {
  const root = await harness();
  const http = await httpHarness(root);
  let generations = 0;
  const generate = root.service.generate.bind(root.service);
  root.service.generate = async (...args) => {
    generations++;
    return generate(...args);
  };
  try {
    const base = `${http.base}/files/${encodeURIComponent(FILE_ID)}/preview?variant=thumb`;
    const current = await fetch(`${base}&v=version-1`, {
      headers: { 'x-test-address': ADDRESS },
    });
    assert.equal(current.status, 200);
    assert.equal(current.headers.get('cache-control'), 'private, max-age=31536000, immutable');
    assert.equal(current.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(current.headers.get('content-security-policy'), "sandbox; default-src 'none'");
    const etag = current.headers.get('etag');
    await current.arrayBuffer();
    const unchanged = await fetch(`${base}&v=version-1`, {
      headers: { 'x-test-address': ADDRESS, 'if-none-match': etag },
    });
    assert.equal(unchanged.status, 304);
    const stale = await fetch(`${base}&v=old-version`, {
      headers: { 'x-test-address': ADDRESS },
    });
    assert.equal(stale.headers.get('cache-control'), 'private, no-cache');
    await stale.arrayBuffer();
    assert.equal(generations, 1);
  } finally {
    await http.stop();
    await root.stop();
  }
});

test('HTTP rechaza Content-Length excesivo antes de leer', async () => {
  const root = await harness({ local: false });
  const http = await httpHarness(root);
  const requested = captureRemote(root);
  const opening = root.service.open(FILE_ID, 'thumb', { via: 'local' });
  try {
    const request = await requested;
    const response = await putRaw(
      `${http.base}/files/previews/${request.requestId}`,
      {
        'x-test-address': ADDRESS,
        'content-length': String(12 * 1024 * 1024 + 1),
        'x-cubik-sha256': '0'.repeat(64),
        'x-cubik-width': '1',
        'x-cubik-height': '1',
      },
      (outgoing) => outgoing.end(),
    );
    assert.equal(response.status, 413);
    // The answer arrives, and the Root reads no more of that connection.
    assert.equal(response.connection, 'close');
    await assert.rejects(opening, (error) => error.code === 'preview_too_large');
  } finally {
    await http.stop();
    await root.stop();
  }
});

test('HTTP solo acepta la respuesta del equipo dueño', async () => {
  const root = await harness({ local: false });
  const http = await httpHarness(root);
  const requested = captureRemote(root);
  const opening = root.service.open(FILE_ID, 'thumb', { via: 'local' });
  try {
    const request = await requested;
    const bytes = await webp();
    const headers = {
      'content-length': String(bytes.length),
      'x-cubik-sha256': sha256(bytes),
      'x-cubik-width': '10',
      'x-cubik-height': '10',
    };
    root.sqlite
      .prepare("insert into devices (id, user_id, kind, name, created_at) values ('7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21', ?, 'pc', 'Atacante', 1)")
      .run(OWNER);
    root.sqlite
      .prepare("insert into device_endpoints (device_id, network_id, address) values ('7a2e3d2f-2c8b-4d58-8e1f-7b2a5a8d3c21', 1, '100.64.0.3')")
      .run();
    const stranger = await putRaw(
      `${http.base}/files/previews/${request.requestId}`,
      { ...headers, 'x-test-address': '100.64.0.3' },
      (outgoing) => outgoing.end(bytes),
    );
    assert.equal(stranger.status, 404);
    const owner = await putRaw(
      `${http.base}/files/previews/${request.requestId}`,
      { ...headers, 'x-test-address': ADDRESS },
      (outgoing) => outgoing.end(bytes),
    );
    assert.equal(owner.status, 204);
    const preview = await opening;
    assert.deepEqual(await read(preview.stream), bytes);
  } finally {
    await http.stop();
    await root.stop();
  }
});

test('un cuerpo remoto que gotea vence, se destruye y limpia el temporal', async () => {
  const root = await harness({ local: false });
  const http = await httpHarness(root);
  root.service.previewTimeoutMs = 40;
  const requested = captureRemote(root);
  const opening = root.service.open(FILE_ID, 'thumb', { via: 'local' });
  try {
    const request = await requested;
    const sending = putRaw(
      `${http.base}/files/previews/${request.requestId}`,
      {
        'x-test-address': ADDRESS,
        'x-cubik-sha256': '0'.repeat(64),
        'x-cubik-width': '10',
        'x-cubik-height': '10',
      },
      (outgoing) => outgoing.write('x'),
    );
    await assert.rejects(opening, (error) => error.code === 'preview_timeout');
    await sending;
    assert.deepEqual(readdirSync(join(root.storageRoot, 'previews')), []);
  } finally {
    await http.stop();
    await root.stop();
  }
});

test('el Root rechaza WebP truncado aunque hash y dimensiones se anuncien', async () => {
  const root = await harness({ local: false });
  const requested = captureRemote(root);
  const opening = root.service.open(FILE_ID, 'thumb', { via: 'local' });
  try {
    const request = await requested;
    const bytes = (await webp()).subarray(0, 24);
    await assert.rejects(
      root.service.accept(
        request.requestId,
        caller,
        sha256(bytes),
        undefined,
        '10',
        '10',
        String(bytes.length),
        Readable.from(bytes),
      ),
      (error) => error.code === 'preview_invalid',
    );
    await assert.rejects(opening, (error) => error.code === 'preview_invalid');
    assert.equal(root.sqlite.prepare('select count(*) total from file_previews').get().total, 0);
  } finally {
    await root.stop();
  }
});

test('una versión que cambia durante la generación no registra el objeto', async () => {
  const root = await harness({ local: false });
  root.service.attachRemote({
    isConnected: () => true,
    preview: async (_device, request) => {
      const bytes = await webp();
      root.sqlite.prepare('update file_versions set is_current = 0 where id = 1').run();
      root.sqlite.prepare("insert into file_versions (id, uid, file_id, version_number, is_current, size_bytes, created_at) values (2, 'version-2', 1, 2, 1, 1, 2)").run();
      await root.service.accept(
        request.requestId,
        caller,
        sha256(bytes),
        undefined,
        '10',
        '10',
        String(bytes.length),
        Readable.from(bytes),
      );
    },
  });
  try {
    await assert.rejects(
      root.service.open(FILE_ID, 'thumb', { via: 'local' }),
      (error) => error.code === 'file_changed',
    );
    assert.equal(root.sqlite.prepare('select count(*) total from file_previews').get().total, 0);
    assert.deepEqual(readdirSync(join(root.storageRoot, 'previews')), []);
  } finally {
    await root.stop();
  }
});

test('si el objeto desaparece entre validar y abrir, regenera una vez', async () => {
  const root = await harness();
  try {
    const first = await root.service.open(FILE_ID, 'thumb', { via: 'local' });
    await read(first.stream);
    const row = root.sqlite.prepare('select object_key from file_previews').get();
    let generations = 0;
    const generate = root.service.generate.bind(root.service);
    root.service.generate = async (...args) => {
      generations++;
      return generate(...args);
    };
    let firstValidation = true;
    root.service.valid = async (...args) => {
      if (firstValidation) {
        firstValidation = false;
        rmSync(join(root.storageRoot, 'previews', row.object_key));
        return true;
      }
      return FilePreviewService.prototype.valid.apply(root.service, args);
    };
    const recovered = await root.service.open(FILE_ID, 'thumb', { via: 'local' });
    await read(recovered.stream);
    assert.equal(generations, 1);
  } finally {
    await root.stop();
  }
});

test('si el lector se va durante la generación, la preview se guarda igual', async () => {
  const root = await harness({ local: false });
  let calls = 0;
  let answer;
  const requested = new Promise((resolve) => {
    answer = resolve;
  });
  root.service.attachRemote({
    isConnected: () => true,
    preview: async (_device, request) => {
      calls++;
      answer(request);
    },
  });
  const reader = new AbortController();
  try {
    const leaving = root.service.open(
      FILE_ID,
      'thumb',
      { via: 'local' },
      undefined,
      undefined,
      reader.signal,
    );
    const request = await requested;
    const { work } = [...root.service.fetching.values()][0];
    reader.abort();
    await assert.rejects(leaving, (error) => error.code === 'preview_cancelled');
    const bytes = await webp();
    await root.service.accept(
      request.requestId,
      caller,
      sha256(bytes),
      undefined,
      '10',
      '10',
      String(bytes.length),
      Readable.from(bytes),
    );
    await work;
    assert.equal(root.sqlite.prepare('select count(*) total from file_previews').get().total, 1);
    const stored = await root.service.open(FILE_ID, 'thumb', { via: 'local' });
    assert.deepEqual(await read(stored.stream), bytes);
    assert.equal(calls, 1);
  } finally {
    await root.stop();
  }
});

test('la cola tiene tope, cancela al lector y fetching se vacía con error', async () => {
  const root = await harness({ content: 'text' });
  root.service.maxGenerationsPerDevice = 0;
  const controllers = Array.from({ length: 32 }, () => new AbortController());
  const queued = controllers.map((controller) =>
    root.service.acquire(DEVICE, controller.signal).catch((error) => error),
  );
  try {
    await assert.rejects(
      root.service.acquire(DEVICE),
      (error) => error.code === 'preview_busy',
    );
    controllers[0].abort();
    assert.equal((await queued[0]).code, 'preview_cancelled');
    assert.equal(root.service.queues.get(DEVICE).length, 31);
    root.service.maxGenerationsPerDevice = 2;
    root.service.queues.clear();
    await assert.rejects(root.service.open(FILE_ID, 'thumb', { via: 'local' }));
    assert.equal(root.service.fetching.size, 0);
    for (let index = 0; index < 5001; index++) {
      root.service.rememberFailure(`failure:${index}`, 'not_an_image');
    }
    assert.equal(root.service.failures.size, 5000);
    assert.equal(root.service.failures.has('failure:0'), false);
  } finally {
    await root.stop();
  }
});

test('el límite RSS mata al hijo y espera su salida', async () => {
  const root = await harness();
  const version = root.sqlite.prepare('select size_bytes size from file_versions where id = 1').get();
  const file = root.sqlite.prepare('select modified_at modifiedAt from files where id = 1').get();
  let pid = 0;
  try {
    await assert.rejects(
      generatePreview(root.space, 'foto.png', 'thumb', version.size, file.modifiedAt, 5000, (value) => { pid = value; }, 1),
      (error) => error.code === 'preview_memory_exceeded',
    );
    assert.throws(() => process.kill(pid, 0), (error) => error.code === 'ESRCH');
  } finally {
    await root.stop();
  }
});

test('el descriptor detecta una carpeta intermedia cambiada por enlace', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-safe-open-'));
  const root = join(base, 'root');
  const outside = join(base, 'outside');
  mkdirSync(join(root, 'folder'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(root, 'folder', 'file.bin'), 'inside');
  writeFileSync(join(outside, 'file.bin'), 'outside');
  try {
    await assert.rejects(
      openSafeFile(root, 'folder/file.bin', async () => {
        renameSync(join(root, 'folder'), join(root, 'old'));
        symlinkSync(outside, join(root, 'folder'));
      }),
      (error) => error.code === 'path_symlink',
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('thumb y medium orientan EXIF y GIF animado produce un cuadro estático', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-preview-formats-'));
  try {
    await sharp({ create: { width: 40, height: 20, channels: 3, background: 'red' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toFile(join(base, 'oriented.jpg'));
    const oriented = statSync(join(base, 'oriented.jpg'));
    const thumb = await generatePreview(base, 'oriented.jpg', 'thumb', oriented.size, Math.trunc(oriented.mtimeMs));
    assert.deepEqual([thumb.width, thumb.height], [20, 40]);

    await sharp({ create: { width: 2000, height: 1000, channels: 3, background: 'blue' } })
      .png()
      .toFile(join(base, 'large.png'));
    const large = statSync(join(base, 'large.png'));
    const medium = await generatePreview(base, 'large.png', 'medium', large.size, Math.trunc(large.mtimeMs));
    assert.deepEqual([medium.width, medium.height], [1280, 640]);

    const stacked = Buffer.concat([
      Buffer.alloc(2 * 2 * 3, 0xff),
      Buffer.alloc(2 * 2 * 3, 0x00),
    ]);
    await sharp(stacked, { raw: { width: 2, height: 4, channels: 3 } })
      .gif({ pageHeight: 2, loop: 0, delay: [10, 10] })
      .toFile(join(base, 'animated.gif'));
    const gif = statSync(join(base, 'animated.gif'));
    const frame = await generatePreview(base, 'animated.gif', 'thumb', gif.size, Math.trunc(gif.mtimeMs));
    const metadata = await sharp(frame.bytes, { animated: true }).metadata();
    assert.equal(metadata.pages ?? 1, 1);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('rechaza una imagen por límite de píxeles', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-preview-pixels-'));
  try {
    await sharp({ create: { width: 7000, height: 6000, channels: 3, background: 'white' } })
      .png({ compressionLevel: 9 })
      .toFile(join(base, 'huge.png'));
    const details = statSync(join(base, 'huge.png'));
    await assert.rejects(
      generatePreview(base, 'huge.png', 'thumb', details.size, Math.trunc(details.mtimeMs)),
      (error) => error.code === 'preview_pixels_exceeded',
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('la huella incluye preview-worker y la versión de sharp', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-agent-hash-'));
  const entry = join(base, 'dist', 'space', 'main.js');
  const worker = join(base, 'dist', 'space', 'preview-worker.js');
  const sharpPackage = join(base, 'node_modules', 'sharp', 'package.json');
  mkdirSync(join(base, 'dist', 'space'), { recursive: true });
  mkdirSync(join(base, 'node_modules', 'sharp'), { recursive: true });
  writeFileSync(entry, "require('./safe-open.js')");
  writeFileSync(join(base, 'dist', 'space', 'safe-open.js'), 'module.exports = {}');
  writeFileSync(worker, 'worker one');
  writeFileSync(sharpPackage, '{"version":"1.0.0"}');
  try {
    const first = await readAgentBuild(entry);
    writeFileSync(worker, 'worker two');
    const second = await readAgentBuild(entry);
    writeFileSync(sharpPackage, '{"version":"2.0.0"}');
    const third = await readAgentBuild(entry);
    assert.notEqual(first, second);
    assert.notEqual(second, third);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});


test('cabeceras inválidas rechazan al lector sin esperar el timeout', async () => {
  for (const invalid of ['checksum', 'dimensions']) {
    const root = await harness({ local: false });
    root.service.previewTimeoutMs = 60_000;
    const requested = captureRemote(root);
    const opening = root.service.open(FILE_ID, 'thumb', { via: 'local' });
    try {
      const request = await requested;
      const accepting = root.service.accept(
        request.requestId,
        caller,
        invalid === 'checksum' ? 'bad' : '0'.repeat(64),
        undefined,
        invalid === 'dimensions' ? '0' : '1',
        '1',
        '0',
        Readable.from([]),
      );
      await assert.rejects(accepting, (error) =>
        invalid === 'checksum'
          ? error.code === 'checksum_invalid'
          : error.code === 'preview_dimensions_invalid',
      );
      await assert.rejects(opening, (error) =>
        invalid === 'checksum'
          ? error.code === 'checksum_invalid'
          : error.code === 'preview_dimensions_invalid',
      );
    } finally {
      await root.stop();
    }
  }
});

test('el timeout destruye el cuerpo remoto antes de rechazar al lector', async () => {
  const root = await harness({ local: false });
  root.service.previewTimeoutMs = 40;
  const requested = captureRemote(root);
  const opening = root.service.open(FILE_ID, 'thumb', { via: 'local' });
  try {
    const request = await requested;
    const body = new (await import('node:stream')).PassThrough();
    const accepting = root.service
      .accept(
        request.requestId,
        caller,
        '0'.repeat(64),
        undefined,
        '1',
        '1',
        undefined,
        body,
      )
      .catch((error) => error);
    body.write('x');
    await assert.rejects(opening, (error) => error.code === 'preview_timeout');
    assert.equal(body.destroyed, true);
    const acceptError = await accepting;
    assert.equal(acceptError.code, 'preview_timeout');
  } finally {
    await root.stop();
  }
});

test('la lectura completa detecta un cambio posterior en el descriptor', async () => {
  const scratch = process.env.KIROCREW_SCRATCH ?? tmpdir();
  const base = mkdtempSync(join(scratch, 'cubik-safe-read-'));
  const path = join(base, 'file.bin');
  writeFileSync(path, 'original');
  try {
    await assert.rejects(
      readSafeFile(base, 'file.bin', 100, async () => {
        writeFileSync(path, 'changed!');
      }),
      (error) => error.code === 'file_changed',
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('si otra generación expulsa la fila recién creada, reintenta una vez', async () => {
  const root = await harness();
  root.service.previewCacheBytes = 1;
  const original = root.service.generate.bind(root.service);
  let displaced = false;
  let thumbGenerations = 0;
  root.service.generate = async (file, variant, signal) => {
    if (variant === 'thumb') thumbGenerations++;
    await original(file, variant, signal);
    if (variant === 'thumb' && !displaced) {
      displaced = true;
      await original(file, 'medium', signal);
    }
  };
  try {
    const preview = await root.service.open(FILE_ID, 'thumb', { via: 'local' });
    assert.equal((await sharp(await read(preview.stream)).metadata()).format, 'webp');
    assert.equal(thumbGenerations, 2);
  } finally {
    await root.stop();
  }
});

test('valida toda la tabla RIFF y exige datos de imagen WebP completos', async () => {
  const root = await harness({ local: false });
  const forged = (type, size) => {
    const bytes = Buffer.alloc(28 + size);
    bytes.write('RIFF', 0);
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WEBP', 8);
    bytes.write(type, 12);
    bytes.writeUInt32LE(size, 16);
    if (type === 'VP8X') {
      bytes.writeUIntLE(9, 24, 3);
      bytes.writeUIntLE(9, 27, 3);
    } else if (type === 'VP8L') {
      bytes[20] = 0x2f;
      bytes.writeUInt32LE((9 << 14) | 9, 21);
    } else {
      bytes[23] = 0x9d;
      bytes[24] = 0x01;
      bytes[25] = 0x2a;
      bytes.writeUInt16LE(10, 26);
      bytes.writeUInt16LE(10, 28);
    }
    bytes.write('JUNK', 20 + size);
    bytes.writeUInt32LE(100, 24 + size);
    return bytes;
  };
  const verify = async (bytes, width, height, name) => {
    const temporary = join(root.storageRoot, 'previews', name);
    writeFileSync(temporary, bytes);
    return root.service.verifyTemporary(
      temporary,
      sha256(bytes),
      width,
      height,
      bytes.length,
      'thumb',
    );
  };
  try {
    for (const [type, size] of [
      ['VP8X', 10],
      ['VP8L', 6],
      ['VP8 ', 10],
    ]) {
      const bytes = forged(type, size);
      await assert.rejects(
        verify(bytes, 10, 10, `false-${type.trim()}`),
        (error) => error.code === 'preview_invalid',
        type,
      );
    }

    const alpha = await sharp({
      create: { width: 12, height: 8, channels: 4, background: '#33669988' },
    })
      .webp()
      .toBuffer();
    const lossless = await sharp({
      create: { width: 9, height: 7, channels: 3, background: 'green' },
    })
      .webp({ lossless: true })
      .toBuffer();
    const frames = Buffer.concat([
      Buffer.alloc(6 * 4 * 4, 0xff),
      Buffer.alloc(6 * 4 * 4, 0x00),
    ]);
    const animated = await sharp(frames, {
      raw: { width: 6, height: 8, channels: 4 },
    })
      .webp({ pageHeight: 4, loop: 0, delay: [10, 10] })
      .toBuffer();

    for (const [name, bytes] of [
      ['alpha', alpha],
      ['lossless', lossless],
      ['animated', animated],
    ]) {
      const metadata = await sharp(bytes, { animated: true }).metadata();
      const answer = await verify(bytes, metadata.width, metadata.pageHeight ?? metadata.height, name);
      assert.deepEqual(
        [answer.width, answer.height],
        [metadata.width, metadata.pageHeight ?? metadata.height],
        name,
      );
    }
  } finally {
    await root.stop();
  }
});

test('HTTP responde 413 y cierra un cuerpo chunked que supera 12 MiB', async () => {
  const root = await harness({ local: false });
  const http = await httpHarness(root);
  const requested = captureRemote(root);
  const opening = root.service.open(FILE_ID, 'thumb', { via: 'local' });
  try {
    const previewRequest = await requested;
    const response = await putRaw(
      `${http.base}/files/previews/${previewRequest.requestId}`,
      {
        'x-test-address': ADDRESS,
        'x-cubik-sha256': '0'.repeat(64),
        'x-cubik-width': '1',
        'x-cubik-height': '1',
      },
      (outgoing) => {
        const chunk = Buffer.alloc(1024 * 1024);
        for (let index = 0; index < 13; index++) outgoing.write(chunk);
        outgoing.end();
      },
    );
    assert.equal(response.status, 413);
    assert.equal(response.connection, 'close');
    await assert.rejects(opening, (error) => error.code === 'preview_too_large');
  } finally {
    await http.stop();
    await root.stop();
  }
});
