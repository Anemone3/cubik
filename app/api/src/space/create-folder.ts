/**
 * Creates the folder of a Space that does not exist yet, then exits.
 *
 * It runs in a container of its own that lives for a moment: the closest
 * folder that does exist is mounted at /base, and the missing ones are created
 * below it as the user who owns that folder. Created by Docker itself they
 * would belong to root, and the person could not manage their own folder.
 */
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { becomeOwnerOf } from './owner';

const BASE = '/base';

function fail(reason: string): never {
  process.stdout.write(`Error: ${reason}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const relative = process.env.SPACE_CREATE_PATH ?? '';
  const segments = relative.split('/');

  // The Root sends an already resolved path. Anything else is not from it.
  if (
    relative === '' ||
    isAbsolute(relative) ||
    segments.some((segment) => segment === '' || segment === '..')
  ) {
    fail('la carpeta que se pidió crear no es válida.');
  }

  await becomeOwnerOf(BASE);
  await mkdir(join(BASE, relative), { recursive: true });
}

void main().catch((error: unknown) =>
  fail(error instanceof Error ? error.message : String(error)),
);
