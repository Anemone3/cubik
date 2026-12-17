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
const cleanFileName = await load(
  'modules/uploads/file-name.js',
  'cleanFileName',
);
const kindOfFile = await load('modules/uploads/file-name.js', 'kindOfFile');

const SPACE_ID = 'a25aaa321ffe';
const OWNER_ID = 'owner-1';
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
