import { createHash } from 'node:crypto';

import { isIndexPath } from '../modules/control/control.protocol';
import { openSafeFile, SafeOpenError } from './safe-open';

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

/** Reads one indexed block from a descriptor proven to remain inside the Space. */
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

  let opened;
  try {
    opened = await openSafeFile(root, input.path);
  } catch (error) {
    throw new RangeReadError(
      error instanceof SafeOpenError ? error.code : 'file_changed',
    );
  }

  try {
    if (opened.size !== input.size || opened.modifiedAt !== input.modifiedAt) {
      throw new RangeReadError('file_changed');
    }
    const bytes = Buffer.allocUnsafe(length);
    const answer = await opened.handle.read(bytes, 0, length, input.start);
    if (answer.bytesRead !== length) throw new RangeReadError('file_changed');
    const after = await opened.handle.stat();
    if (
      after.size !== opened.size ||
      Math.trunc(after.mtimeMs) !== opened.modifiedAt ||
      after.ino !== opened.inode
    ) {
      throw new RangeReadError('file_changed');
    }
    return {
      bytes,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}
