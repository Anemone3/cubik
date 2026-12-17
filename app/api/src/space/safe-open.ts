import { constants } from 'node:fs';
import { open, readlink, realpath, type FileHandle } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { isIndexPath } from '../modules/control/control.protocol';

export class SafeOpenError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface SafeOpenFile {
  handle: FileHandle;
  size: number;
  modifiedAt: number;
  inode: number;
}

/** Opens one indexed file and verifies the opened descriptor stayed in root. */
export async function openSafeFile(
  root: string,
  path: string,
  beforeOpen?: () => Promise<void>,
): Promise<SafeOpenFile> {
  if (!isIndexPath(path) || isAbsolute(path)) {
    throw new SafeOpenError('path_invalid');
  }
  const canonicalRoot = await realpath(root);
  let handle: FileHandle;
  try {
    await beforeOpen?.();
    handle = await open(
      join(canonicalRoot, ...path.split('/')),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new SafeOpenError('path_symlink');
    }
    throw new SafeOpenError('file_changed');
  }

  try {
    const target = await readlink(`/proc/self/fd/${handle.fd}`);
    const inside = relative(canonicalRoot, target);
    if (
      target.endsWith(' (deleted)') ||
      inside === '..' ||
      inside.startsWith(`..${sep}`) ||
      isAbsolute(inside)
    ) {
      throw new SafeOpenError('path_symlink');
    }
    const details = await handle.stat();
    if (!details.isFile()) throw new SafeOpenError('file_changed');
    return {
      handle,
      size: details.size,
      modifiedAt: Math.trunc(details.mtimeMs),
      inode: details.ino,
    };
  } catch (error) {
    await handle.close().catch(() => undefined);
    if (error instanceof SafeOpenError) throw error;
    throw new SafeOpenError('file_changed');
  }
}

export async function readSafeFile(
  root: string,
  path: string,
  maxBytes: number,
  afterRead?: () => Promise<void>,
): Promise<{ bytes: Buffer; size: number; modifiedAt: number }> {
  const opened = await openSafeFile(root, path);
  try {
    if (opened.size > maxBytes) {
      throw new SafeOpenError('preview_input_too_large');
    }
    const bytes = Buffer.allocUnsafe(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const answer = await opened.handle.read(
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (answer.bytesRead === 0) throw new SafeOpenError('file_changed');
      offset += answer.bytesRead;
    }
    await afterRead?.();
    const after = await opened.handle.stat();
    if (
      after.size !== opened.size ||
      Math.trunc(after.mtimeMs) !== opened.modifiedAt ||
      after.ino !== opened.inode
    ) {
      throw new SafeOpenError('file_changed');
    }
    return { bytes, size: opened.size, modifiedAt: opened.modifiedAt };
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}
