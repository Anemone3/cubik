import { readdir, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';

import {
  isIndexPath,
  type IndexedFile,
} from '../modules/control/control.protocol';
import { INCOMING_FOLDER } from './incoming';

interface ScanEntry {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

interface ScanIo {
  readdir(path: string): Promise<ScanEntry[]>;
  stat(path: string): Promise<{ size: number; mtimeMs: number }>;
}

const DEFAULT_IO: ScanIo = {
  readdir: (path) => readdir(path, { withFileTypes: true }),
  stat,
};

/**
 * Reads one Space from inside its container. Directory entry types decide
 * where to descend; links, unreadable folders and entries that vanish are
 * skipped so one odd file cannot stop the Space's index.
 */
export async function scanSpace(
  root: string,
  io: ScanIo = DEFAULT_IO,
): Promise<IndexedFile[]> {
  const files: IndexedFile[] = [];

  async function visit(folder: string, relative: string): Promise<void> {
    const entries = await io.readdir(folder).catch(() => [] as ScanEntry[]);

    for (const entry of entries) {
      if (entry.name === INCOMING_FOLDER || entry.isSymbolicLink()) continue;

      const absolute = join(folder, entry.name);
      const path = relative ? posix.join(relative, entry.name) : entry.name;

      if (!isIndexPath(path)) continue;
      if (entry.isDirectory()) {
        await visit(absolute, path);
        continue;
      }
      if (!entry.isFile()) continue;

      const details = await io.stat(absolute).catch(() => null);
      if (!details) continue;

      files.push({
        path,
        sizeBytes: details.size,
        modifiedAt: Math.trunc(details.mtimeMs),
      });
    }
  }

  await visit(root, '');
  return files.sort((left, right) => left.path.localeCompare(right.path));
}
