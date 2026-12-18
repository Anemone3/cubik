/**
 * The process inside a Cubik Space container. It owns one folder of the
 * machine, mounted at /space, and is the only part of Cubik that touches it.
 *
 * Everything it prints is what the user reads while the Space is created, so
 * the lines are written for a person, in Spanish.
 */
import { randomUUID } from 'node:crypto';
import { readdir, rm, statfs, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

import { createAgentHandler } from './agent';
import { SpaceFileOperations } from './file-operations';
import { scanSpace } from './index';
import { IncomingFiles, PARTIAL_MAX_AGE_MS } from './incoming';
import { becomeOwnerOf } from './owner';
import { readSpaceRange } from './range';
import { generatePreview } from './preview';

const MOUNT = '/space';
const PORT = 7000;
/** How often partial deliveries nobody finished are looked for. */
const SWEEP_MS = 60 * 60 * 1000;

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

  const incoming = new IncomingFiles(MOUNT);
  const fileOperations = new SpaceFileOperations(MOUNT);
  await fileOperations.recover();
  const server = createServer(
    createAgentHandler({
      token,
      incoming,
      readUsage,
      readIndex: () => scanSpace(MOUNT),
      readRange: (input) => readSpaceRange(MOUNT, input),
      generatePreview: (path, variant, size, modifiedAt) =>
        generatePreview(MOUNT, path, variant, size, modifiedAt),
      fileOperations,
    }),
  );
  const sweep = () =>
    void incoming.sweep(PARTIAL_MAX_AGE_MS).then(
      (dropped) => {
        if (dropped > 0) {
          say(
            `Se borraron ${dropped} archivo(s) a medio recibir y abandonados.`,
          );
        }
      },
      () => say('Aviso: no se pudo revisar la carpeta .cubik-incoming.'),
    );

  sweep();
  setInterval(sweep, SWEEP_MS).unref();

  // A delivery can take longer than the five minutes Node gives a whole
  // request. What is cut instead is a connection that goes quiet.
  server.requestTimeout = 0;
  server.setTimeout(120_000);
  server.listen(PORT, '0.0.0.0', () => say('Espacio listo.'));

  // Docker stops containers with SIGTERM; closing promptly avoids the 10 s kill.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => server.close(() => process.exit(0)));
  }
}

void main().catch((error: unknown) =>
  fail(error instanceof Error ? error.message : String(error)),
);
