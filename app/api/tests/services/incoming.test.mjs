import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const load = async (path, name) =>
  pick(await import(`../../dist/${path}`), name);

const IncomingFiles = await load('space/incoming.js', 'IncomingFiles');
const INCOMING_FOLDER = await load('space/incoming.js', 'INCOMING_FOLDER');
const splitSpacePath = await load('space/incoming.js', 'splitSpacePath');
const PARTIAL_MAX_AGE_MS = await load(
  'space/incoming.js',
  'PARTIAL_MAX_AGE_MS',
);
const createAgentHandler = await load('space/agent.js', 'createAgentHandler');
const SpaceAgentClient = await load(
  'modules/deliveries/space-agent.client.js',
  'SpaceAgentClient',
);

const TOKEN = 'space-secret';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const USAGE = { entries: 0, totalBytes: 1_000, availableBytes: 500 };

/**
 * A Space's agent over a folder of its own, answering HTTP with the very
 * handler its container runs, next to a folder outside it that nothing may
 * ever reach.
 */
async function createSpace({ token = TOKEN } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'cubik-incoming-')));
  const folder = join(base, 'space');
  const outside = join(base, 'outside');

  mkdirSync(folder);
  mkdirSync(outside);

  const incoming = new IncomingFiles(folder);
  const server = createServer(
    createAgentHandler({ token, incoming, readUsage: async () => USAGE }),
  );

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    folder,
    outside,
    incoming,
    url,
    client: new SpaceAgentClient({ url, token: TOKEN }),
    /** What the person sees in the folder: the waiting room left aside. */
    files: () =>
      readdirSync(folder)
        .filter((name) => name !== INCOMING_FOLDER)
        .sort(),
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rmSync(base, { recursive: true, force: true });
    },
  };
}

/** Sends the start of a body and drops the connection, like a network that dies. */
function appendAndCut(space, id, offset, size, sent) {
  return new Promise((resolve) => {
    const outgoing = httpRequest(`${space.url}/incoming/${id}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'x-cubik-offset': String(offset),
        'x-cubik-size': String(size),
        'content-length': String(size - offset),
      },
    });

    outgoing.on('error', () => resolve());
    outgoing.write(sent, () => {
      setTimeout(() => {
        outgoing.destroy();
        resolve();
      }, 150);
    });
  });
}

const offerFor = (file, path) => ({
  path,
  sha256: sha256(file),
  size: file.length,
});

test('Una entrega cortada sigue desde el byte que llegó y queda con su nombre y su hash', async () => {
  const space = await createSpace();
  const file = randomBytes(400_000);
  const id = randomUUID();
  const offer = offerFor(file, 'Viaje a Cusco.mp4');

  try {
    assert.deepEqual(await space.client.status(id, offer), {
      state: 'partial',
      offset: 0,
    });

    await appendAndCut(space, id, 0, file.length, file.subarray(0, 150_000));

    // What arrived before the cut is on disk, and the next try starts there.
    const { offset } = await space.client.status(id, offer);

    assert.ok(offset > 0 && offset <= 150_000, `offset ${offset}`);
    assert.deepEqual(space.files(), []);

    assert.equal(
      await space.client.append(
        id,
        offset,
        file.length,
        Readable.from([file.subarray(offset)]),
      ),
      file.length,
    );
    assert.deepEqual(await space.client.commit(id, offer), {
      path: 'Viaje a Cusco.mp4',
    });

    assert.deepEqual(space.files(), ['Viaje a Cusco.mp4']);
    assert.equal(
      sha256(readFileSync(join(space.folder, 'Viaje a Cusco.mp4'))),
      sha256(file),
    );
    // Nothing is left waiting.
    assert.deepEqual(readdirSync(join(space.folder, INCOMING_FOLDER)), []);
  } finally {
    await space.stop();
  }
});

test('Repetir una entrega no duplica el archivo, y un nombre ocupado por otro no se pisa', async () => {
  const space = await createSpace();
  const file = randomBytes(50_000);
  const offer = offerFor(file, 'Notas.txt');
  const first = randomUUID();

  try {
    await space.client.append(first, 0, file.length, Readable.from([file]));
    await space.client.commit(first, offer);

    // The same delivery again: found by its hash, nothing is written.
    assert.deepEqual(await space.client.status(first, offer), {
      state: 'stored',
      path: 'Notas.txt',
    });
    assert.deepEqual(await space.incoming.commit(first, offer), {
      path: 'Notas.txt',
      alreadyStored: true,
    });

    // The same file under another delivery id: also one file.
    const second = randomUUID();

    assert.deepEqual(await space.client.status(second, offer), {
      state: 'stored',
      path: 'Notas.txt',
    });
    assert.deepEqual(space.files(), ['Notas.txt']);

    // Another file with that name: the person's file is kept, this one is
    // numbered, and repeating it finds the numbered one.
    const other = randomBytes(50_000);
    const otherOffer = offerFor(other, 'Notas.txt');
    const third = randomUUID();

    await space.client.append(third, 0, other.length, Readable.from([other]));
    assert.deepEqual(await space.client.commit(third, otherOffer), {
      path: 'Notas (2).txt',
    });
    assert.deepEqual(await space.client.status(third, otherOffer), {
      state: 'stored',
      path: 'Notas (2).txt',
    });
    assert.deepEqual(space.files(), ['Notas (2).txt', 'Notas.txt']);
    assert.equal(
      sha256(readFileSync(join(space.folder, 'Notas.txt'))),
      sha256(file),
    );
  } finally {
    await space.stop();
  }
});

test('Bytes que no son el archivo se descartan y no quedan con su nombre', async () => {
  const space = await createSpace();
  const file = randomBytes(30_000);
  const wrong = Buffer.from(file);
  const id = randomUUID();

  wrong[1234] ^= 0xff;

  try {
    await space.client.append(id, 0, wrong.length, Readable.from([wrong]));
    await assert.rejects(space.client.commit(id, offerFor(file, 'Foto.jpg')), {
      code: 'checksum_mismatch',
      kind: 'retry',
    });

    // Gone, so the next try starts from zero.
    assert.deepEqual(space.files(), []);
    assert.deepEqual(
      await space.client.status(id, offerFor(file, 'Foto.jpg')),
      { state: 'partial', offset: 0 },
    );
  } finally {
    await space.stop();
  }
});

test('Un trozo que no sigue al anterior o que se pasa del tamaño se rechaza', async () => {
  const space = await createSpace();
  const file = randomBytes(10_000);
  const id = randomUUID();

  try {
    await space.client.append(
      id,
      0,
      file.length,
      Readable.from([file.subarray(0, 4_000)]),
    );

    // Not where the partial file ends.
    await assert.rejects(
      space.client.append(
        id,
        6_000,
        file.length,
        Readable.from([file.subarray(6_000)]),
      ),
      { code: 'offset_mismatch' },
    );
    // Longer than announced: none of it is kept.
    await assert.rejects(
      space.client.append(
        id,
        4_000,
        file.length,
        Readable.from([randomBytes(7_000)]),
      ),
      { code: 'too_large' },
    );
    assert.deepEqual(await space.client.status(id, offerFor(file, 'a.bin')), {
      state: 'partial',
      offset: 4_000,
    });
    // Without the whole file there is nothing to name.
    await assert.rejects(space.client.commit(id, offerFor(file, 'a.bin')), {
      code: 'incomplete',
    });
  } finally {
    await space.stop();
  }
});

test('Una ruta con ../, absoluta o con enlaces simbólicos se rechaza y nada se escribe fuera', async () => {
  const space = await createSpace();
  const file = randomBytes(2_000);
  const id = randomUUID();

  try {
    for (const path of [
      '../fuera.txt',
      'fotos/../../fuera.txt',
      '/etc/passwd',
      '//fuera.txt',
      'C:\\Windows\\fuera.txt',
      'fotos\\fuera.txt',
      'fotos//fuera.txt',
      './fuera.txt',
      'fuera.txt/',
      '',
      'nul\u0000.txt',
    ]) {
      assert.throws(() => splitSpacePath(path), { code: 'path_invalid' }, path);
      await assert.rejects(
        space.client.status(id, offerFor(file, path)),
        { code: 'path_invalid', kind: 'permanent' },
        path,
      );
    }

    await space.client.append(id, 0, file.length, Readable.from([file]));

    // A folder of the path that is a link to somewhere else.
    symlinkSync(space.outside, join(space.folder, 'fotos'));
    await assert.rejects(
      space.client.commit(id, offerFor(file, 'fotos/a.txt')),
      { code: 'path_symlink', kind: 'permanent' },
    );

    // The name itself, a link to a file outside: it is the person's, so it
    // is neither followed nor replaced, and the delivery takes the next name.
    writeFileSync(join(space.outside, 'secreto.txt'), 'no tocar');
    symlinkSync(
      join(space.outside, 'secreto.txt'),
      join(space.folder, 'nota.txt'),
    );
    assert.deepEqual(
      await space.client.status(id, offerFor(file, 'nota.txt')),
      { state: 'partial', offset: file.length },
    );
    assert.deepEqual(
      await space.client.commit(id, offerFor(file, 'nota.txt')),
      {
        path: 'nota (2).txt',
      },
    );
    assert.ok(lstatSync(join(space.folder, 'nota.txt')).isSymbolicLink());
    assert.equal(
      sha256(readFileSync(join(space.folder, 'nota (2).txt'))),
      sha256(file),
    );
    // Delivered again, it is found under its numbered name.
    assert.deepEqual(
      await space.client.status(randomUUID(), offerFor(file, 'nota.txt')),
      { state: 'stored', path: 'nota (2).txt' },
    );

    assert.deepEqual(readdirSync(space.outside), ['secreto.txt']);
    assert.equal(
      readFileSync(join(space.outside, 'secreto.txt'), 'utf8'),
      'no tocar',
    );

    // A real folder on the way is fine, and is created when missing.
    await space.client.append(id, 0, file.length, Readable.from([file]));
    assert.deepEqual(
      await space.client.commit(id, offerFor(file, 'viajes/2026/a.txt')),
      { path: 'viajes/2026/a.txt' },
    );
    assert.ok(existsSync(join(space.folder, 'viajes', '2026', 'a.txt')));
  } finally {
    await space.stop();
  }
});

test('La sala de espera de las entregas no puede ser un enlace', async () => {
  const space = await createSpace();
  const file = randomBytes(1_000);

  try {
    symlinkSync(space.outside, join(space.folder, INCOMING_FOLDER));

    await assert.rejects(
      space.client.append(randomUUID(), 0, file.length, Readable.from([file])),
      { code: 'path_symlink' },
    );
    assert.deepEqual(readdirSync(space.outside), []);
  } finally {
    await space.stop();
  }
});

test('El agente pide su token antes de tocar la carpeta y no lo devuelve en sus respuestas', async () => {
  const space = await createSpace();
  const id = randomUUID();
  const status = `${space.url}/incoming/${id}?path=x.txt&sha256=${'0'.repeat(64)}&size=1`;
  const waitingRoom = join(space.folder, INCOMING_FOLDER);

  try {
    // Liveness says nothing about the folder: no token needed.
    const health = await fetch(`${space.url}/health`);

    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok' });

    for (const authorization of [
      undefined,
      'Bearer nope',
      // Same length as the real one, one character off.
      `Bearer ${TOKEN.slice(0, -1)}X`,
      TOKEN,
      `bearer ${TOKEN}`,
      `Bearer ${TOKEN}x`,
    ]) {
      for (const [method, url] of [
        ['GET', status],
        ['PUT', `${space.url}/incoming/${id}`],
        ['POST', `${space.url}/incoming/${id}/commit`],
        ['DELETE', `${space.url}/incoming/${id}`],
        ['GET', `${space.url}/usage`],
      ]) {
        const answer = await fetch(url, {
          method,
          headers: authorization ? { authorization } : {},
          ...(method === 'PUT' || method === 'POST' ? { body: 'x' } : {}),
        });
        const text = await answer.text();

        assert.equal(answer.status, 401, `${method} ${url} ${authorization}`);
        assert.equal(JSON.parse(text).code, 'unauthorized');
        assert.ok(!text.includes(TOKEN));
      }
    }
    // Refused before the deliveries were reached: the folder is untouched.
    assert.equal(existsSync(waitingRoom), false);

    // The client never puts the token it sent in its errors.
    const wrong = new SpaceAgentClient({
      url: space.url,
      token: 'nope-secret',
    });

    await assert.rejects(
      wrong.status(id, offerFor(Buffer.from('x'), 'x.txt')),
      (error) =>
        error.code === 'unauthorized' &&
        !JSON.stringify({ ...error, message: error.message }).includes(
          'nope-secret',
        ),
    );

    // With the token, through to the deliveries and the usage.
    const answer = await fetch(status, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const text = await answer.text();

    assert.equal(answer.status, 200);
    assert.deepEqual(JSON.parse(text), { state: 'partial', offset: 0 });
    assert.ok(!text.includes(TOKEN));
    assert.equal(existsSync(waitingRoom), true);

    const usage = await fetch(`${space.url}/usage`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    assert.deepEqual(await usage.json(), USAGE);
  } finally {
    await space.stop();
  }

  // An agent started without a token lets nobody in, not even with an
  // empty one.
  const open = await createSpace({ token: '' });

  try {
    for (const authorization of [undefined, 'Bearer ', 'Bearer']) {
      const answer = await fetch(`${open.url}/usage`, {
        headers: authorization === undefined ? {} : { authorization },
      });

      assert.equal(answer.status, 401);
    }
  } finally {
    await open.stop();
  }
});

test('Lo que llegó de una entrega abandonada se borra: al pedirlo, y por antigüedad', async () => {
  const space = await createSpace();
  const file = randomBytes(20_000);
  const waitingRoom = join(space.folder, INCOMING_FOLDER);
  const given = randomUUID();
  const old = randomUUID();
  const fresh = randomUUID();

  try {
    for (const id of [given, old, fresh]) {
      await space.client.append(
        id,
        0,
        file.length,
        Readable.from([file.subarray(0, 5_000)]),
      );
    }

    // The Root gave up on one: it says so, and its bytes go.
    await space.client.discard(given);
    assert.equal(existsSync(join(waitingRoom, `${given}.part`)), false);
    // Saying it again, or for one that never came, is harmless.
    await space.client.discard(given);
    await space.client.discard(randomUUID());
    await assert.rejects(space.client.discard('no-es-un-id'), {
      code: 'transfer_invalid',
    });

    // One nobody wrote to for longer than the limit, next to a recent one
    // and to a file in the waiting room that is not a delivery's.
    const longAgo = new Date(Date.now() - PARTIAL_MAX_AGE_MS - 60_000);

    utimesSync(join(waitingRoom, `${old}.part`), longAgo, longAgo);
    writeFileSync(join(waitingRoom, 'nota.txt'), 'de la persona');
    utimesSync(join(waitingRoom, 'nota.txt'), longAgo, longAgo);

    assert.equal(await space.incoming.sweep(PARTIAL_MAX_AGE_MS), 1);
    assert.deepEqual(readdirSync(waitingRoom).sort(), [
      `${fresh}.part`,
      'nota.txt',
    ]);
    // The recent one goes on from where it was.
    assert.deepEqual(
      await space.client.status(fresh, offerFor(file, 'a.bin')),
      { state: 'partial', offset: 5_000 },
    );
    // A swept one simply starts again.
    assert.deepEqual(await space.client.status(old, offerFor(file, 'a.bin')), {
      state: 'partial',
      offset: 0,
    });

    // A waiting room that is a link is not looked into.
    rmSync(waitingRoom, { recursive: true });
    symlinkSync(space.outside, waitingRoom);
    writeFileSync(join(space.outside, `${old}.part`), 'x');
    utimesSync(join(space.outside, `${old}.part`), longAgo, longAgo);
    assert.equal(await space.incoming.sweep(PARTIAL_MAX_AGE_MS), 0);
    assert.deepEqual(readdirSync(space.outside), [`${old}.part`]);
  } finally {
    await space.stop();
  }
});

test('Un agente anterior a las entregas hace esperar el archivo, sin gastar intentos', async () => {
  // What a Space made before deliveries answers to all of their routes.
  const server = createServer((request, response) => {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'not_found' }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const client = new SpaceAgentClient({
      url: `http://127.0.0.1:${server.address().port}`,
      token: TOKEN,
    });

    await assert.rejects(
      client.status(randomUUID(), offerFor(Buffer.from('x'), 'x.txt')),
      { code: 'space_outdated', kind: 'waiting' },
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
