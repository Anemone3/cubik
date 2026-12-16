/**
 * The process inside a Cubik Space container. It owns one folder of the
 * machine, mounted at /space, and is the only part of Cubik that touches it.
 *
 * Everything it prints is what the user reads while the Space is created, so
 * the lines are written for a person, in Spanish.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readdir, rm, statfs, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

import { becomeOwnerOf } from './owner';

const MOUNT = '/space';
const PORT = 7000;

const name = process.env.SPACE_NAME ?? 'Espacio';
const hostPath = process.env.SPACE_HOST_PATH ?? MOUNT;
const token = process.env.SPACE_TOKEN ?? '';
const hostOs = process.env.SPACE_HOST_OS ?? 'linux';
const folderCreated = process.env.SPACE_FOLDER_CREATED === '1';

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function fail(line: string): never {
  say(`Error: ${line}`);
  process.exit(1);
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }

  return `${value.toFixed(unit > 0 && value < 10 ? 1 : 0)} ${units[unit]}`;
}

async function becomeFolderOwner(): Promise<void> {
  const owner = await becomeOwnerOf(MOUNT).catch(() =>
    fail('no se pudo abrir la carpeta.'),
  );

  // Only Linux shows the real owner. On the other systems Docker shares the
  // folder as root's whoever it belongs to, so there is nothing true to say.
  if (hostOs !== 'linux') return;

  say(
    owner === 'person'
      ? 'Los archivos se guardarán con el mismo usuario dueño de la carpeta.'
      : 'Aviso: la carpeta pertenece al administrador del equipo. Los archivos se guardarán como administrador.',
  );
}

async function checkWritable(): Promise<void> {
  const probe = join(MOUNT, `.cubik-${randomUUID()}.tmp`);

  try {
    await writeFile(probe, '', { flag: 'wx' });
    await rm(probe);
  } catch {
    fail('Cubik no tiene permiso para escribir en la carpeta.');
  }

  say('Permiso de escritura: correcto.');
}

async function readUsage() {
  const [entries, filesystem] = await Promise.all([
    readdir(MOUNT),
    statfs(MOUNT),
  ]);

  return {
    entries: entries.length,
    totalBytes: filesystem.blocks * filesystem.bsize,
    availableBytes: filesystem.bavail * filesystem.bsize,
  };
}

function isAuthorized(header: string | undefined): boolean {
  const expected = Buffer.from(`Bearer ${token}`);
  const received = Buffer.from(header ?? '');

  return (
    token.length > 0 &&
    received.length === expected.length &&
    timingSafeEqual(received, expected)
  );
}

async function main(): Promise<void> {
  say(`Preparando el espacio «${name}».`);
  say(`Carpeta: ${hostPath}`);
  if (folderCreated) say('La carpeta no existía. Cubik la creó.');

  await becomeFolderOwner();
  await checkWritable();

  const usage = await readUsage();

  say(
    usage.entries === 0
      ? 'La carpeta está vacía.'
      : `La carpeta ya tiene ${usage.entries} elemento(s). Cubik no los importa ni los sincroniza.`,
  );
  say(
    `Espacio libre en el disco: ${formatBytes(usage.availableBytes)} de ${formatBytes(usage.totalBytes)}.`,
  );

  const server = createServer((request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      response.end(JSON.stringify(body));
    };

    if (request.method !== 'GET') return send(405, { error: 'method' });
    // Liveness only: it says nothing about the folder, so it needs no token.
    if (request.url === '/health') return send(200, { status: 'ok' });
    if (!isAuthorized(request.headers.authorization)) {
      return send(401, { error: 'unauthorized' });
    }
    if (request.url === '/usage') {
      return void readUsage().then(
        (current) => send(200, current),
        () => send(500, { error: 'usage' }),
      );
    }

    return send(404, { error: 'not_found' });
  });

  server.listen(PORT, '0.0.0.0', () => say('Espacio listo.'));

  // Docker stops containers with SIGTERM; closing promptly avoids the 10 s kill.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => server.close(() => process.exit(0)));
  }
}

void main().catch((error: unknown) =>
  fail(error instanceof Error ? error.message : String(error)),
);
