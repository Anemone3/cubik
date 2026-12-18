import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/${path}`), name);

const createDatabase = await load('db/database.js', 'createDatabase');
const UploadsService = await load(
  'modules/uploads/uploads.service.js',
  'UploadsService',
);
const UploadsController = await load(
  'modules/uploads/uploads.controller.js',
  'UploadsController',
);
const JoinService = await load('modules/setup/join.service.js', 'JoinService');
const cleanFileName = await load(
  'modules/uploads/file-name.js',
  'cleanFileName',
);
const kindOfFile = await load('modules/uploads/file-name.js', 'kindOfFile');

const SPACE_ID = 'a25aaa321ffe';
const OWNER_ID = 'owner-1';
const MEMBER_ID = '6f1d2c1e-1b7a-4c47-9d0e-6a1f4f7c2b10';
const MEMBER_ADDRESS = '100.64.0.2';
const TUS = { 'Tus-Resumable': '1.0.0' };
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const metadata = (fields) =>
  Object.entries(fields)
    .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
    .join(',');

/**
 * A Root with a real database, a storage folder of its own and one Space,
 * answering tus over HTTP the way its controller does.
 */
async function createRoot() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'cubik-uploads-')));
  const storageRoot = join(folder, 'storage');

  for (const name of ['uploads', 'mailbox']) {
    mkdirSync(join(storageRoot, name), { recursive: true });
  }

  const database = createDatabase({
    databasePath: join(folder, 'root.sqlite'),
    migrationsFolder: join(import.meta.dirname, '../../drizzle'),
  });
  const sqlite = database.$client;

  sqlite
    .prepare(
      'insert into users (id, display_name, created_at) values (?, ?, ?)',
    )
    .run(OWNER_ID, 'Ana', Date.now());

  const root = {
    storageRoot,
    /** What the Space says about itself. Tests change it between uploads. */
    space: {
      id: SPACE_ID,
      name: 'Fotos',
      allowedKinds: [],
      maxBytes: null,
      maxFileBytes: null,
      usage: null,
    },
    ownerId: OWNER_ID,
    indexedBytes: 0,
    caller: { via: 'local' },
    one: (query, ...values) => sqlite.prepare(query).get(...values),
    run: (query, ...values) => sqlite.prepare(query).run(...values),
    files: (name) => readdirSync(join(storageRoot, name)),
  };
  const uploads = new UploadsService(
    database,
    { storageRoot },
    { getOwnerId: () => root.ownerId },
    { list: async () => [root.space] },
    undefined,
    { indexedBytes: () => root.indexedBytes },
  );
  const server = createServer((request, response) => {
    void uploads.handle(request, response, root.caller);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  return Object.assign(root, {
    uploads,
    port,
    apiUrl: base,
    /** Creates an upload. Answers the status, the problem and where it lives. */
    async create(size, fields) {
      const response = await fetch(`${base}/uploads`, {
        method: 'POST',
        headers: {
          ...TUS,
          ...(size === null
            ? { 'Upload-Defer-Length': '1' }
            : { 'Upload-Length': String(size) }),
          'Upload-Metadata': metadata({ spaceId: SPACE_ID, ...fields }),
        },
      });
      const location = response.headers.get('location');

      return {
        status: response.status,
        code: (await response.json().catch(() => null))?.code ?? null,
        // Relative to where it was created, as a client resolves it.
        url: location ? new URL(location, `${base}/uploads`).href : null,
      };
    },
    patch: (url, offset, bytes) =>
      fetch(url, {
        method: 'PATCH',
        headers: {
          ...TUS,
          'Upload-Offset': String(offset),
          'Content-Type': 'application/offset+octet-stream',
        },
        body: bytes,
      }),
    async offsetOf(url) {
      const response = await fetch(url, { method: 'HEAD', headers: TUS });

      return {
        status: response.status,
        offset: Number(response.headers.get('upload-offset')),
      };
    },
    async stop() {
      uploads.onModuleDestroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      sqlite.close();
      rmSync(folder, { recursive: true, force: true });
    },
  });
}

async function createMember(root, { unreachable = false, relayTimeouts } = {}) {
  root.run(
    "insert into network_settings (id, provider, scope, base_url) values (1, 'tailscale', 'test', 'https://root.test/')",
  );
  root.run(
    "insert into devices (id, user_id, kind, name, created_at) values (?, ?, 'pc', 'Laptop', ?)",
    MEMBER_ID,
    OWNER_ID,
    Date.now(),
  );
  root.run(
    'insert into device_endpoints (device_id, network_id, address) values (?, 1, ?)',
    MEMBER_ID,
    MEMBER_ADDRESS,
  );
  root.caller = { via: 'tailnet', address: MEMBER_ADDRESS, login: null };

  const relay = new JoinService(
    {},
    {},
    {
      openTunnel: (url) =>
        unreachable
          ? Promise.reject(new Error('Root is offline'))
          : new Promise((resolve, reject) => {
              const socket = connect(Number(url.port), url.hostname, () =>
                resolve(socket),
              );

              socket.once('error', reject);
            }),
    },
    { get: () => ({ apiUrl: root.apiUrl }) },
    relayTimeouts,
  );
  const controller = new UploadsController(
    { handle: () => assert.fail('a member must not receive uploads locally') },
    {
      resolve: async (request) =>
        request.headers['x-test-tailnet']
          ? { via: 'tailnet', address: '100.64.0.99', login: null }
          : { via: 'local' },
    },
    { getState: () => ({ role: 'member' }) },
    relay,
  );
  const server = createServer((request, response) => {
    const wrapped = {
      raw: request,
      socket: request.socket,
      headers: request.headers,
    };
    const reply = { raw: response, hijack: () => undefined };
    const method = request.url === '/uploads' ? 'create' : 'continue';

    void controller[method](wrapped, reply);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    base,
    async create(size, fields, headers = {}) {
      const response = await fetch(`${base}/uploads`, {
        method: 'POST',
        headers: {
          ...TUS,
          'Upload-Length': String(size),
          'Upload-Metadata': metadata({ spaceId: SPACE_ID, ...fields }),
          ...headers,
        },
      });
      const location = response.headers.get('location');

      return {
        response,
        status: response.status,
        code:
          (
            await response
              .clone()
              .json()
              .catch(() => null)
          )?.code ?? null,
        location,
        url: location ? new URL(location, `${base}/uploads`).href : null,
      };
    },
    patch: (url, offset, bytes) =>
      fetch(url, {
        method: 'PATCH',
        headers: {
          ...TUS,
          'Upload-Offset': String(offset),
          'Content-Type': 'application/offset+octet-stream',
        },
        body: bytes,
      }),
    async offsetOf(url) {
      const response = await fetch(url, { method: 'HEAD', headers: TUS });

      return Number(response.headers.get('upload-offset'));
    },
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Sends the start of a piece and drops the connection, like a network that dies. */
function sendAndCut(root, url, offset, declared, sent) {
  return new Promise((resolve) => {
    const outgoing = httpRequest(url, {
      method: 'PATCH',
      headers: {
        ...TUS,
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
        'Content-Length': String(declared),
      },
    });

    outgoing.on('error', () => resolve());
    outgoing.write(sent, () => {
      // Long enough for what was written to reach the Root's disk.
      setTimeout(() => {
        outgoing.destroy();
        resolve();
      }, 150);
    });
  });
}

async function createRelay(rootHandler, relayTimeouts = undefined) {
  const rootServer = createServer(rootHandler);
  await new Promise((resolve) => rootServer.listen(0, '127.0.0.1', resolve));
  const rootUrl = `http://127.0.0.1:${rootServer.address().port}`;
  const relay = new JoinService(
    {},
    {},
    {
      openTunnel: (url) =>
        new Promise((resolve, reject) => {
          const socket = connect(Number(url.port), url.hostname, () =>
            resolve(socket),
          );
          socket.once('error', reject);
        }),
    },
    { get: () => ({ apiUrl: rootUrl }) },
    relayTimeouts,
  );
  let completed = 0;
  const memberServer = createServer((incoming, outgoing) => {
    void relay.relayUpload(incoming, outgoing).then(() => {
      completed += 1;
    });
  });
  await new Promise((resolve) => memberServer.listen(0, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${memberServer.address().port}/uploads`,
    completed: () => completed,
    async stop() {
      memberServer.closeAllConnections();
      rootServer.closeAllConnections();
      await Promise.all([
        new Promise((resolve) => memberServer.close(resolve)),
        new Promise((resolve) => rootServer.close(resolve)),
      ]);
    },
  };
}

async function waitUntil(predicate, timeout = 1000) {
  const deadline = Date.now() + timeout;

  while (!predicate()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  return true;
}

test('Una subida cortada se reanuda y llega al buzón con el mismo hash', async () => {
  const root = await createRoot();
  const file = randomBytes(300_000);

  try {
    const { status, url } = await root.create(file.length, {
      filename: 'Viaje a Cusco.mp4',
      sha256: sha256(file),
    });

    assert.equal(status, 201);
    assert.match(url, /\/uploads\/[a-f0-9]{32}$/);

    // The first piece arrives whole. The second dies halfway.
    assert.equal(
      (await root.patch(url, 0, file.subarray(0, 100_000))).status,
      204,
    );
    await sendAndCut(
      root,
      url,
      100_000,
      200_000,
      file.subarray(100_000, 180_000),
    );

    // The sender asks how far it got and goes on from there.
    const { offset } = await root.offsetOf(url);

    assert.ok(offset >= 100_000 && offset <= 180_000, `offset ${offset}`);
    assert.deepEqual(root.files('mailbox'), []);

    const last = await root.patch(url, offset, file.subarray(offset));

    assert.equal(last.status, 204);
    assert.equal(last.headers.get('x-cubik-sha256'), sha256(file));

    // Whole in the mailbox, under a key of the Root's and not under its name.
    const [key, ...others] = root.files('mailbox');

    assert.deepEqual(others, []);
    assert.match(key, /^[a-f0-9]{32}$/);
    assert.equal(
      sha256(readFileSync(join(root.storageRoot, 'mailbox', key))),
      sha256(file),
    );
    assert.deepEqual(root.files('uploads'), []);

    const transfer = root.one('select * from transfers');

    assert.equal(transfer.id, last.headers.get('x-cubik-transfer'));
    assert.equal(transfer.destination_relative_path, 'Viaje a Cusco.mp4');
    assert.equal(transfer.expected_size_bytes, file.length);
    assert.equal(transfer.checksum, sha256(file));
    assert.equal(transfer.staging_object_key, key);
    assert.ok(transfer.staged_at >= transfer.created_at);
    assert.equal(transfer.delivered_at, null);

    const session = root.one('select * from upload_sessions');

    assert.equal(session.protocol, 'tus');
    assert.equal(session.committed_offset, file.length);
    assert.ok(session.completed_at);

    // Its room stays held until it is delivered, and the Root is its sender.
    assert.equal(
      root.one('select released_at from storage_reservations').released_at,
      null,
    );
    assert.equal(
      root.one(
        'select kind from devices where id = ?',
        transfer.source_device_id,
      ).kind,
      'root',
    );
  } finally {
    await root.stop();
  }
});

test('Lo que no cabe o no se admite se rechaza antes del primer byte', async () => {
  const root = await createRoot();
  const attempt = async (size, fields) => {
    const { status, code } = await root.create(size, fields);

    return `${status} ${code}`;
  };

  try {
    root.space = {
      ...root.space,
      allowedKinds: ['images'],
      maxFileBytes: 1000,
    };

    assert.equal(
      await attempt(2000, { filename: 'a.jpg' }),
      '413 file_too_large',
    );
    assert.equal(
      await attempt(500, { filename: 'a.pdf' }),
      '415 kind_not_allowed',
    );
    assert.equal(
      await attempt(null, { filename: 'a.jpg' }),
      '400 length_required',
    );
    assert.equal(
      await attempt(500, { filename: 'a.jpg', sha256: 'abc' }),
      '400 checksum_invalid',
    );
    // A name is one name. Nothing that could walk out of a folder.
    for (const filename of [
      '../a.jpg',
      'fotos/a.jpg',
      'a\\b.jpg',
      '..',
      ' ',
      'a.jpg.',
    ]) {
      assert.equal(
        await attempt(500, { filename }),
        '400 filename_invalid',
        filename,
      );
    }
    assert.equal(
      await attempt(500, { filename: 'a.jpg', spaceId: 'ffffffffffff' }),
      '404 space_not_found',
    );
    assert.equal(
      await attempt(500, { filename: 'a.jpg', spaceId: '../etc' }),
      '400 space_required',
    );

    // The disk of the Space is a limit too.
    root.space = { ...root.space, usage: { availableBytes: 400 } };
    assert.equal(await attempt(500, { filename: 'a.jpg' }), '507 no_space');
    root.space = { ...root.space, usage: null };

    // Only a device of the cubicle uploads from the private network, and only
    // a Root has a mailbox.
    root.caller = { via: 'tailnet', address: '100.64.0.9', login: null };
    assert.equal(
      await attempt(500, { filename: 'a.jpg' }),
      '403 device_not_registered',
    );
    root.caller = { via: 'local' };
    root.ownerId = null;
    assert.equal(await attempt(500, { filename: 'a.jpg' }), '409 not_a_root');

    // Not one byte was written and nothing was promised.
    assert.deepEqual(root.files('uploads'), []);
    assert.deepEqual(root.files('mailbox'), []);
    assert.equal(root.one('select count(*) as total from transfers').total, 0);
    assert.equal(
      root.one('select count(*) as total from storage_reservations').total,
      0,
    );
  } finally {
    await root.stop();
  }
});

test('Dos subidas a la vez no superan la cuota, y lo que se suelta vuelve a caber', async () => {
  const root = await createRoot();
  const held = () =>
    root.one(
      'select coalesce(sum(size_bytes), 0) as bytes from storage_reservations where released_at is null',
    ).bytes;

  try {
    root.space = { ...root.space, maxBytes: 1000 };

    const results = await Promise.all([
      root.create(600, { filename: 'a.bin' }),
      root.create(600, { filename: 'b.bin' }),
    ]);

    assert.deepEqual(
      results.map((result) => `${result.status} ${result.code}`).sort(),
      ['201 null', '507 quota_exceeded'],
    );
    assert.equal(held(), 600);
    assert.equal(
      (await root.create(400, { filename: 'c.bin' })).status,
      201,
      'what is left still fits',
    );
    assert.equal(
      (await root.create(1, { filename: 'd.bin' })).code,
      'quota_exceeded',
    );

    // Giving an upload up frees its room.
    const { url } = results.find((result) => result.status === 201);

    assert.equal(
      (await fetch(url, { method: 'DELETE', headers: TUS })).status,
      204,
    );
    assert.equal(held(), 400);
    assert.equal((await root.create(600, { filename: 'e.bin' })).status, 201);

    // So does being abandoned: nobody came back for these in two days.
    assert.equal(await root.uploads.cleanUp(Date.now() + 49 * 3_600_000), 2);
    assert.equal(held(), 0);
    assert.deepEqual(root.files('uploads'), []);
    assert.equal(
      root.one(
        'select count(*) as total from transfers where canceled_at is null',
      ).total,
      0,
    );
  } finally {
    await root.stop();
  }
});

test('La cuota cuenta lo indexado además de lo reservado y el buzón', async () => {
  const root = await createRoot();

  try {
    root.space = { ...root.space, maxBytes: 1000 };
    root.indexedBytes = 700;

    assert.equal(
      (await root.create(300, { filename: 'cabe.bin' })).status,
      201,
    );
    assert.deepEqual(await root.create(1, { filename: 'no-cabe.bin' }), {
      status: 507,
      code: 'quota_exceeded',
      url: null,
    });
  } finally {
    await root.stop();
  }
});

test('Una subida solo la sigue quien la empezó, y lo que llega tiene que ser lo anunciado', async () => {
  const root = await createRoot();
  const file = randomBytes(50_000);

  try {
    const { url } = await root.create(file.length, {
      filename: 'nota.txt',
      sha256: sha256(Buffer.from('otra cosa')),
    });

    // Another device of the private network cannot touch it.
    root.caller = { via: 'tailnet', address: '100.64.0.9', login: null };
    assert.equal((await root.offsetOf(url)).status, 403);
    assert.equal((await root.patch(url, 0, file)).status, 403);
    root.caller = { via: 'local' };

    // The file is not what its sender said it was: it does not get in.
    const response = await root.patch(url, 0, file);

    assert.equal(response.status, 460);
    assert.equal((await response.json()).code, 'checksum_mismatch');
    assert.deepEqual(root.files('mailbox'), []);
    assert.deepEqual(root.files('uploads'), []);
    assert.ok(root.one('select canceled_at from transfers').canceled_at);
    assert.ok(
      root.one('select released_at from storage_reservations').released_at,
    );
  } finally {
    await root.stop();
  }
});

test('El nombre de un archivo es un nombre, y su tipo sale de su extensión', () => {
  assert.equal(cleanFileName('  Canción.MP3 '), 'Canción.MP3');
  // The same letters written two ways are one name.
  assert.equal(cleanFileName('Cancio\u0301n.mp3'), 'Canci\u00f3n.mp3');
  for (const name of [
    '',
    '.',
    '..',
    'a/b',
    'a\\b',
    'a:b',
    'a\u0000b',
    'x'.repeat(256),
    null,
  ]) {
    assert.equal(cleanFileName(name), null, String(name));
  }

  assert.equal(kindOfFile('foto.HEIC'), 'images');
  assert.equal(kindOfFile('clase.mkv'), 'videos');
  assert.equal(kindOfFile('respaldo.tar.gz'), 'archives');
  assert.equal(kindOfFile('LEEME'), 'other');
  assert.equal(kindOfFile('.gitignore'), 'other');
});

test('Un miembro releva una subida completa y el Root recibe el mismo hash', async () => {
  const root = await createRoot();
  const member = await createMember(root);
  const file = randomBytes(240_000);

  try {
    const created = await member.create(file.length, {
      filename: 'relevo.bin',
    });

    assert.equal(created.status, 201);
    assert.match(created.location, /^uploads\/[a-f0-9]{32}$/);
    assert.ok(created.url.startsWith(member.base));

    const completed = await member.patch(created.url, 0, file);

    assert.equal(completed.status, 204);
    assert.equal(completed.headers.get('x-cubik-sha256'), sha256(file));
    const [key] = root.files('mailbox');
    assert.equal(
      sha256(readFileSync(join(root.storageRoot, 'mailbox', key))),
      sha256(file),
    );
  } finally {
    await member.stop();
    await root.stop();
  }
});

test('Una subida cortada a través del miembro reanuda desde el offset del Root', async () => {
  const root = await createRoot();
  const member = await createMember(root);
  const file = randomBytes(300_000);

  try {
    const { url } = await member.create(file.length, {
      filename: 'reanuda.bin',
    });

    assert.equal(
      (await member.patch(url, 0, file.subarray(0, 80_000))).status,
      204,
    );
    await sendAndCut(
      member,
      url,
      80_000,
      220_000,
      file.subarray(80_000, 150_000),
    );

    const offset = await member.offsetOf(url);
    assert.ok(offset >= 80_000 && offset <= 150_000, `offset ${offset}`);
    const completed = await member.patch(url, offset, file.subarray(offset));

    assert.equal(completed.status, 204);
    assert.equal(completed.headers.get('x-cubik-sha256'), sha256(file));
    const [key] = root.files('mailbox');
    assert.equal(
      sha256(readFileSync(join(root.storageRoot, 'mailbox', key))),
      sha256(file),
    );
  } finally {
    await member.stop();
    await root.stop();
  }
});

test('El miembro conserva los rechazos de cuota y tipo del Root', async () => {
  const root = await createRoot();
  const member = await createMember(root);

  try {
    root.space = { ...root.space, allowedKinds: ['images'] };
    const kind = await member.create(100, { filename: 'documento.pdf' });
    assert.equal(kind.status, 415);
    assert.equal(kind.code, 'kind_not_allowed');

    root.space = { ...root.space, allowedKinds: [], maxBytes: 50 };
    const quota = await member.create(100, { filename: 'grande.bin' });
    assert.equal(quota.status, 507);
    assert.equal(quota.code, 'quota_exceeded');
  } finally {
    await member.stop();
    await root.stop();
  }
});

test('Un miembro rechaza una subida no local antes de llamar al Root', async () => {
  const root = await createRoot();
  const member = await createMember(root);

  try {
    const refused = await member.create(
      100,
      { filename: 'ajeno.bin' },
      { 'x-test-tailnet': '1' },
    );

    assert.equal(refused.status, 403);
    assert.equal(refused.code, 'local_only');

    assert.deepEqual(root.files('uploads'), []);
  } finally {
    await member.stop();
    await root.stop();
  }
});

test('Un HEAD recupera una subida completada sin duplicar su transferencia', async () => {
  const root = await createRoot();
  const file = randomBytes(120_000);

  try {
    const first = await root.create(file.length, {
      filename: 'respuesta-perdida.bin',
    });
    await root.patch(first.url, 0, file); // Its answer is deliberately ignored.

    const recovered = await fetch(first.url, { method: 'HEAD', headers: TUS });
    if (recovered.status === 404) {
      const duplicate = await root.create(file.length, {
        filename: 'respuesta-perdida.bin',
      });
      await root.patch(duplicate.url, 0, file);
    }

    assert.equal(recovered.status, 200);
    assert.equal(recovered.headers.get('upload-offset'), String(file.length));
    assert.equal(recovered.headers.get('upload-length'), String(file.length));
    assert.equal(recovered.headers.get('tus-resumable'), '1.0.0');
    assert.equal(recovered.headers.get('cache-control'), 'no-store');
    assert.match(recovered.headers.get('x-cubik-transfer'), /^[0-9a-f-]{36}$/);
    assert.equal(recovered.headers.get('x-cubik-sha256'), sha256(file));

    const repeated = await root.patch(first.url, file.length, Buffer.alloc(0));
    assert.equal(repeated.status, 409);
    assert.equal((await repeated.json()).code, 'upload_completed');
    assert.equal(root.one('select count(*) as total from transfers').total, 1);
    assert.equal(root.one('select count(*) as total from jobs').total, 1);
    assert.equal(root.files('mailbox').length, 1);

    root.caller = { via: 'tailnet', address: '100.64.0.9', login: null };
    assert.equal(
      (await fetch(first.url, { method: 'HEAD', headers: TUS })).status,
      403,
    );
  } finally {
    await root.stop();
  }
});

test('El relevo espera la respuesta del Root después de enviar el cuerpo', async () => {
  const relay = await createRelay(
    (incoming, outgoing) => {
      incoming.resume();
      incoming.once('end', () => {
        setTimeout(() => {
          outgoing.writeHead(204);
          outgoing.end();
        }, 80);
      });
    },
    { bodyIdleMs: 20, answerMs: 200 },
  );

  try {
    const response = await fetch(relay.url, {
      method: 'PATCH',
      headers: { 'content-type': 'application/offset+octet-stream' },
      body: randomBytes(20_000),
    });

    assert.equal(response.status, 204);
  } finally {
    await relay.stop();
  }
});

test('Cerrar la salida del navegador cierra el relevo completo y resuelve', async () => {
  let rootClosed = false;
  const relay = await createRelay((incoming, outgoing) => {
    incoming.resume();
    incoming.once('end', () => {
      outgoing.writeHead(200, { 'content-type': 'application/octet-stream' });
      outgoing.write('parte');
    });
    outgoing.once('close', () => {
      rootClosed = true;
    });
  });

  try {
    await new Promise((resolve) => {
      const browser = httpRequest(relay.url, { method: 'GET' });
      browser.on('response', (response) => {
        response.once('data', () => {
          response.destroy();
          browser.destroy();
          resolve();
        });
      });
      browser.end();
    });

    assert.equal(await waitUntil(() => rootClosed), true);
    assert.equal(await waitUntil(() => relay.completed() === 1), true);
  } finally {
    await relay.stop();
  }
});

test('El relevo no entrega al Root cabeceras de entrada, proxy ni Tailscale', async () => {
  let received;
  const relay = await createRelay((incoming, outgoing) => {
    received = incoming.headers;
    incoming.resume();
    incoming.once('end', () => {
      outgoing.writeHead(204);
      outgoing.end();
    });
  });

  try {
    const response = await fetch(relay.url, {
      method: 'POST',
      headers: {
        'x-cubik-entry': 'tailnet',
        'x-forwarded-for': '203.0.113.1',
        'x-forwarded-host': 'attacker.invalid',
        forwarded: 'for=203.0.113.1',
        'x-real-ip': '203.0.113.1',
        'tailscale-user-login': 'attacker@example.com',
        'x-safe': 'kept',
      },
      body: 'body',
    });

    assert.equal(response.status, 204);
    assert.equal(received['x-safe'], 'kept');
    for (const name of [
      'x-cubik-entry',
      'x-forwarded-for',
      'x-forwarded-host',
      'forwarded',
      'x-real-ip',
      'tailscale-user-login',
    ]) {
      assert.equal(received[name], undefined, name);
    }
  } finally {
    await relay.stop();
  }
});

test('El relevo convierte un Location inválido del Root en 502', async () => {
  const relay = await createRelay((incoming, outgoing) => {
    incoming.resume();
    incoming.once('end', () => {
      outgoing.writeHead(201, { location: 'uploads/not-an-upload-id' });
      outgoing.end();
    });
  });

  try {
    const response = await fetch(relay.url, { method: 'POST' });

    assert.equal(response.status, 502);
    assert.equal(response.headers.get('location'), null);
    assert.equal((await response.json()).code, 'root_answer_invalid');
  } finally {
    await relay.stop();
  }
});

test('Un miembro responde 503 cuando su Root no es alcanzable', async () => {
  const root = await createRoot();
  const member = await createMember(root, { unreachable: true });

  try {
    const unavailable = await member.create(100, { filename: 'espera.bin' });

    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.code, 'root_unreachable');
  } finally {
    await member.stop();
    await root.stop();
  }
});

test('Un HEAD que llega mientras el archivo pasa al buzón espera a que termine', async () => {
  const root = await createRoot();
  const file = randomBytes(90_000);
  const staging = Promise.withResolvers();
  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  const stage = root.uploads.stage.bind(root.uploads);
  const handle = root.uploads.handle.bind(root.uploads);

  // The last piece is in and the file has not reached the mailbox yet.
  root.uploads.stage = async (upload) => {
    staging.resolve();
    await release.promise;

    return stage(upload);
  };
  root.uploads.handle = (request, response, caller) => {
    const handled = handle(request, response, caller);

    if (request.method === 'HEAD') asked.resolve();

    return handled;
  };

  try {
    const { url } = await root.create(file.length, {
      filename: 'en-camino.bin',
    });
    const last = root.patch(url, 0, file);

    await staging.promise;

    const head = fetch(url, { method: 'HEAD', headers: TUS });

    await asked.promise;
    release.resolve();

    const answer = await head;

    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get('upload-offset'), String(file.length));
    assert.equal(answer.headers.get('x-cubik-sha256'), sha256(file));
    assert.equal((await last).status, 204);
    assert.equal(root.one('select count(*) as total from transfers').total, 1);
    assert.equal(root.files('mailbox').length, 1);
  } finally {
    release.resolve();
    await root.stop();
  }
});


test('DELETE de una subida completa responde upload_completed y conserva su entrega', async () => {
  const root = await createRoot();
  const file = randomBytes(1700);

  try {
    const { url } = await root.create(file.length, {
      filename: 'completa.bin',
    });
    assert.equal((await root.patch(url, 0, file)).status, 204);

    const deleted = await fetch(url, { method: 'DELETE', headers: TUS });

    assert.equal(deleted.status, 409);
    assert.equal((await deleted.json()).code, 'upload_completed');
    assert.equal(root.one('select count(*) as total from transfers').total, 1);
    assert.equal(root.one('select count(*) as total from jobs').total, 1);
    assert.equal(root.files('mailbox').length, 1);
    assert.equal(root.one('select canceled_at from transfers').canceled_at, null);
  } finally {
    await root.stop();
  }
});

test('Un DELETE que llega mientras el archivo pasa al buzón no cancela lo que llegó', async () => {
  const root = await createRoot();
  const file = randomBytes(90_000);
  const staging = Promise.withResolvers();
  const asked = Promise.withResolvers();
  const release = Promise.withResolvers();
  const stage = root.uploads.stage.bind(root.uploads);
  const handle = root.uploads.handle.bind(root.uploads);

  // The last piece is in and the file has not reached the mailbox yet.
  root.uploads.stage = async (upload) => {
    staging.resolve();
    await release.promise;

    return stage(upload);
  };
  root.uploads.handle = (request, response, caller) => {
    const handled = handle(request, response, caller);

    if (request.method === 'DELETE') asked.resolve();

    return handled;
  };

  try {
    const { url } = await root.create(file.length, {
      filename: 'casi-cancelada.bin',
    });
    const last = root.patch(url, 0, file);

    await staging.promise;

    const giveUp = fetch(url, { method: 'DELETE', headers: TUS });

    await asked.promise;
    release.resolve();

    const answer = await giveUp;

    assert.equal(answer.status, 409);
    assert.equal((await answer.json()).code, 'upload_completed');
    assert.equal((await last).status, 204);
    assert.equal(
      root.one('select count(*) as total from transfers where canceled_at is null')
        .total,
      1,
    );
    assert.equal(root.files('mailbox').length, 1);
  } finally {
    release.resolve();
    await root.stop();
  }
});
