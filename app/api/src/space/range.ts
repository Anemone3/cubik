import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { isIndexPath } from '../modules/control/control.protocol';

const MAX_RANGE_BYTES = 4 * 1024 * 1024;

export class RangeReadError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface RangeRead {
  bytes: Buffer;
  sha256: string;
}

/** Reads one indexed block without following a link or leaving the Space. */
export async function readSpaceRange(
  root: string,
  input: {
    path: string;
    start: number;
    end: number;
    size: number;
    modifiedAt: number;
  },
): Promise<RangeRead> {
  const length = input.end - input.start;
  if (
    !isIndexPath(input.path) ||
    !Number.isSafeInteger(input.start) ||
    !Number.isSafeInteger(input.end) ||
    input.start < 0 ||
    input.end <= input.start ||
    input.end > input.size ||
    length > MAX_RANGE_BYTES
  ) {
    throw new RangeReadError('range_invalid');
  }

  const canonicalRoot = await realpath(root);
  const segments = input.path.split('/');
  let current = canonicalRoot;
  for (const segment of segments.slice(0, -1)) {
    current = join(current, segment);
    const details = await lstat(current).catch(() => null);
    if (!details) throw new RangeReadError('file_changed');
    if (details.isSymbolicLink()) throw new RangeReadError('path_symlink');
    if (!details.isDirectory()) throw new RangeReadError('path_invalid');
  }
  const path = join(current, segments.at(-1)!);
  const inside = relative(canonicalRoot, path);
  if (inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside)) {
    throw new RangeReadError('path_invalid');
  }

  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new RangeReadError('path_symlink');
    }
    throw new RangeReadError('file_changed');
  }

  try {
    const before = await handle.stat();
    if (
      !before.isFile() ||
      before.size !== input.size ||
      Math.trunc(before.mtimeMs) !== input.modifiedAt
    ) {
      throw new RangeReadError('file_changed');
    }

    const bytes = Buffer.allocUnsafe(length);
    const answer = await handle.read(bytes, 0, length, input.start);
    if (answer.bytesRead !== length) throw new RangeReadError('file_changed');

    const after = await handle.stat();
    if (
      after.size !== before.size ||
      Math.trunc(after.mtimeMs) !== Math.trunc(before.mtimeMs)
    ) {
      throw new RangeReadError('file_changed');
    }
    return {
      bytes,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } finally {
    await handle.close();
  }
}
