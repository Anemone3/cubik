import { randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  rename,
  rmdir,
  symlink,
  unlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';

import { isIndexPath } from '../modules/control/control.protocol';
import { cleanFileName } from '../modules/uploads/file-name';

export const TRASH_FOLDER = '.cubik-trash';
export const STAGING_FOLDER = '.cubik-staging';

/** The one place inside the trash a file is taken from or brought to. */
const TRASH_FILE = /^\.cubik-trash\/[a-f0-9]{64}\/file$/;

/** What an operation sets aside, by the name it has in its own folder. */
const OLD_NAME = 'file';
const NEW_NAME = 'taken';

export class FileOperationError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface FileOperationResult {
  path: string;
  sizeBytes: number;
  modifiedAt: number;
  deletedAt?: number;
}

interface TrashMetadata {
  version: 1;
  originalPath: string;
  deletedAt: number;
}

/** Where an operation was taking a file from and to, for the next start. */
interface Origin {
  path: string;
  destination: string | null;
}

interface FileIdentity {
  dev: number;
  ino: number;
}

export interface FileOperationHooks {
  afterDestinationLinked?: (
    source: string,
    destination: string,
  ) => Promise<void>;
}

/**
 * Renames, moves, trashes and restores regular files inside one Space, while
 * its owner and other programs use the same folder.
 *
 * Two rules hold everywhere. A name is only ever made with a call that fails
 * when the name exists, so nothing is written over. And a name that anybody
 * else can see is never removed where it is: it is first set aside, in one
 * step, in a folder of this operation's own, and what was set aside is looked
 * at there. If it is not the file the operation holds under another name, it
 * goes back to where it was.
 */
export class SpaceFileOperations {
  private queued: Promise<void> = Promise.resolve();

  constructor(
    private readonly root: string,
    private readonly hooks: FileOperationHooks = {},
  ) {}

  /**
   * Puts back what an operation that never finished left set aside. Never
   * rejects: a Space must start whatever it finds.
   */
  recover(): Promise<void> {
    return this.enqueue(() => this.recoverNow()).catch(() => undefined);
  }

  move(
    source: string,
    folder: string,
    name: string,
  ): Promise<FileOperationResult> {
    return this.enqueue(() => this.moveNow(source, folder, name));
  }

  trash(
    path: string,
    key: string,
    deletedAt: number,
  ): Promise<FileOperationResult> {
    return this.enqueue(() => this.trashNow(path, key, deletedAt));
  }

  restore(key: string): Promise<FileOperationResult> {
    return this.enqueue(() => this.restoreNow(key));
  }

  /** One operation at a time: two of them never work on the same names. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queued.then(work);
    this.queued = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async moveNow(
    source: string,
    folder: string,
    name: string,
  ): Promise<FileOperationResult> {
    this.requirePath(source);
    const cleanName = this.requireName(name);
    const cleanFolder = folder === '' ? '' : this.requirePath(folder);
    const destination = cleanFolder ? `${cleanFolder}/${cleanName}` : cleanName;
    this.requirePath(destination);
    if (source === destination) return this.details(source);

    await this.checkParents(folderOf(source));
    await this.ensureFolders(cleanFolder);

    return resultOf(destination, await this.transfer(source, destination));
  }

  private async trashNow(
    path: string,
    key: string,
    deletedAt: number,
  ): Promise<FileOperationResult> {
    this.requirePath(path);
    this.requireKey(key);
    if (!Number.isSafeInteger(deletedAt) || deletedAt <= 0) {
      throw new FileOperationError('operation_invalid');
    }
    await this.checkParents(folderOf(path));
    const trash = await this.ensureInternalFolder(TRASH_FOLDER);
    const entry = join(trash, key);
    await this.makeEntry(entry);

    let metadataWritten = false;
    try {
      await this.writeJson(join(entry, 'metadata.json'), {
        version: 1,
        originalPath: path,
        deletedAt,
      });
      metadataWritten = true;

      const moved = await this.transfer(path, `${TRASH_FOLDER}/${key}/file`);

      return { ...resultOf(path, moved), deletedAt };
    } catch (error) {
      // An entry that holds a file is kept whatever happened: it may be the
      // only place where that content is.
      if (!(await lstat(join(entry, 'file')).catch(() => null))) {
        if (metadataWritten) {
          await this.unlinkRegular(join(entry, 'metadata.json')).catch(
            () => undefined,
          );
        }
        await rmdir(entry).catch(() => undefined);
      }
      throw error;
    }
  }

  /**
   * The folder of one trashed file. An entry that is already there is never
   * touched: it is somebody's file.
   */
  private async makeEntry(entry: string): Promise<void> {
    await mkdir(entry, { mode: 0o700 }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST')
          throw new FileOperationError('trash_conflict');
        throw error;
      },
    );
    await this.requireDirectory(entry);
  }

  private async restoreNow(key: string): Promise<FileOperationResult> {
    this.requireKey(key);
    const trash = await this.requireInternalFolder(
      TRASH_FOLDER,
      'trash_not_found',
    );
    const entry = join(trash, key);
    await this.requireDirectory(entry, 'trash_not_found');
    await this.regular(join(entry, 'file'), 'trash_not_found');
    const metadata = await this.readMetadata(entry);
    const folder = folderOf(metadata.originalPath);
    await this.ensureFolders(folder);

    const originalName = basename(metadata.originalPath);
    for (let number = 1; number <= 100; number++) {
      const name =
        number === 1 ? originalName : numberedName(originalName, number);
      const candidate = folder ? `${folder}/${name}` : name;
      let moved: Stats;

      try {
        moved = await this.transfer(`${TRASH_FOLDER}/${key}/file`, candidate);
      } catch (error) {
        if (!(error instanceof FileOperationError)) throw error;
        if (error.code === 'name_taken') continue;
        if (error.code === 'file_not_found') {
          throw new FileOperationError('trash_not_found');
        }
        throw error;
      }

      // The file is back. What is left of its entry is only notes: failing
      // to remove them must not turn a restore that happened into an error.
      await this.unlinkRegular(join(entry, 'metadata.json')).catch(
        () => undefined,
      );
      await rmdir(entry).catch(() => undefined);

      return resultOf(candidate, moved);
    }
    throw new FileOperationError('name_taken');
  }

  /**
   * Takes one file from a name to another. The new name is made first, so the
   * file is never without one. The old name is then set aside in one step,
   * and only let go once what was set aside is seen to be that same file,
   * with the new name still holding it.
   */
  private async transfer(source: string, destination: string): Promise<Stats> {
    const sourcePath = this.absolute(source);
    const destinationPath = this.absolute(destination);
    const original = await this.regular(sourcePath);
    const operation = await this.openOperation({ path: source, destination });
    const aside = join(operation, OLD_NAME);

    try {
      await this.linkNew(sourcePath, destinationPath);

      const linked = await lstat(destinationPath).catch(() => null);
      if (!linked || !sameIdentity(linked, original)) {
        // The new name does not hold the file that was looked at: it changed
        // just before, or something took the name over just after.
        await this.takeBack(operation, destination);
        throw new FileOperationError('file_changed');
      }
      await this.hooks.afterDestinationLinked?.(source, destination);

      try {
        await rename(sourcePath, aside);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          // Gone from its place meanwhile: the new name is the last of it.
          await this.cleanOperation(operation);
          return original;
        }
        // The old name cannot be taken. The new one goes; if that cannot be
        // done either, the file is left with both.
        await this.takeBack(operation, destination).catch(() => undefined);
        throw error;
      }

      const captured = await lstat(aside);
      if (
        captured.isFile() &&
        sameIdentity(captured, original) &&
        (await this.release(aside)) === 'released'
      ) {
        await this.cleanOperation(operation);
        return original;
      }

      // Something else was at the old name, or the new name no longer holds
      // the file. What is still set aside goes back to where it was.
      if (await lstat(aside).catch(() => null)) {
        await this.putBack(source, aside, captured);
      }
      throw new FileOperationError('file_changed');
    } catch (error) {
      await this.cleanOperation(operation).catch(() => undefined);
      if (
        ['EPERM', 'ENOSYS', 'EXDEV'].includes(
          (error as NodeJS.ErrnoException).code ?? '',
        )
      ) {
        throw new FileOperationError('move_unsupported');
      }
      throw error;
    }
  }

  /**
   * Removes the name an operation just made. It is set aside first: if what
   * comes with it has another name, letting it go loses nothing; if not, it
   * was somebody else's and goes back.
   */
  private async takeBack(operation: string, path: string): Promise<void> {
    const aside = join(operation, NEW_NAME);

    try {
      await rename(this.absolute(path), aside);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }

    const taken = await lstat(aside);
    if (taken.isFile() && (await this.release(aside)) === 'released') return;
    await this.putBack(path, aside, taken);
  }

  /**
   * Lets go of a name that was set aside, when the file is seen to have
   * another. Seeing it and letting go are two steps, and the other name can
   * go away in between. So the file is held open across them: if this turns
   * out to have been its last name, its content is written again where it
   * was set aside, and the answer is that it was kept.
   */
  private async release(aside: string): Promise<'kept' | 'released'> {
    // A file that cannot be read cannot be held. It is let go on what was
    // seen alone.
    const held = await open(
      aside,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    ).catch(() => null);

    try {
      if ((await lstat(aside)).nlink < 2) return 'kept';
      await unlink(aside);
      if (!held || (await held.stat()).nlink > 0) return 'released';

      await this.rewrite(held, aside);
      return 'kept';
    } finally {
      await held?.close().catch(() => undefined);
    }
  }

  /**
   * Writes a file that lost its last name again, in the operation's own
   * folder: nobody else writes there, and from there it goes back to its
   * place like anything else that was set aside.
   */
  private async rewrite(held: FileHandle, aside: string): Promise<void> {
    const details = await held.stat();
    const out = await open(aside, 'wx', 0o600);

    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024);

      for (let position = 0; ;) {
        const { bytesRead } = await held.read(
          buffer,
          0,
          buffer.length,
          position,
        );

        if (bytesRead === 0) break;
        // One call may take only part of what it is given.
        for (let written = 0; written < bytesRead;) {
          const { bytesWritten } = await out.write(
            buffer,
            written,
            bytesRead - written,
            position + written,
          );

          written += bytesWritten;
        }
        position += bytesRead;
      }
      await out.chmod(details.mode & 0o7777);
      await out.utimes(details.atime, details.mtime);
      await out.sync();
    } catch (error) {
      // Half of a file is not the file.
      await unlink(aside).catch(() => undefined);
      throw error;
    } finally {
      await out.close().catch(() => undefined);
    }
  }

  /**
   * Returns what was set aside to the name it was taken from, or to a numbered
   * one next to it, with a call that cannot write over a file. Its folder
   * comes first; if that is gone and cannot be made again, the top of the
   * Space. What cannot go back stays set aside, with its origin, for the next
   * start.
   */
  private async putBack(
    path: string,
    aside: string,
    details: Stats,
  ): Promise<void> {
    const name = basename(path);

    for (const folder of new Set([folderOf(path), ''])) {
      if (
        !(await this.ensureFolders(folder).then(
          () => true,
          () => false,
        ))
      ) {
        continue;
      }

      for (let number = 1; number <= 101; number++) {
        const candidate = join(this.absolute(folder), nameFor(name, number));

        try {
          if (details.isFile()) {
            await link(aside, candidate);
            // Kept means the name just made is already gone again: the next
            // one is tried.
            if ((await this.release(aside)) === 'kept') continue;
          } else if (details.isSymbolicLink()) {
            await symlink(await readlink(aside), candidate);
            await unlink(aside);
          } else if (details.isDirectory()) {
            // A folder goes back onto an empty one made right here.
            await mkdir(candidate);
            await rename(aside, candidate);
          }
          return;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code ?? '';

          // The folder went away meanwhile: the next place is tried.
          if (code === 'ENOENT' && folder !== '') break;
          if (!['EEXIST', 'ENOTEMPTY', 'ENOTDIR', 'EISDIR'].includes(code)) {
            throw error;
          }
        }
      }
    }
  }

  private async recoverNow(): Promise<void> {
    const staging = await this.ensureInternalFolder(STAGING_FOLDER);
    const entries = await readdir(staging, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;

      // One operation that cannot be put back must not keep the others from
      // going back.
      await this.recoverOperation(join(staging, entry.name), entry.name).catch(
        () => undefined,
      );
    }
  }

  private async recoverOperation(operation: string, id: string): Promise<void> {
    await this.requireDirectory(operation);
    const origin = await this.readOrigin(operation).catch(() => null);
    // With nothing to say where it was, it goes where its owner will see it.
    const visible = `recuperado-${id.slice(0, 8)}`;
    let setAside = false;

    for (const [name, home] of [
      [OLD_NAME, origin?.path],
      [NEW_NAME, origin?.destination],
    ] as const) {
      const aside = join(operation, name);
      const details = await lstat(aside).catch(() => null);

      if (!details) continue;
      setAside = true;
      if (details.isFile() && (await this.release(aside)) === 'released') {
        continue;
      }
      await this.putBack(home ?? visible, aside, details);
    }

    // Stopped between making the new name and taking the old one: the file
    // has both, and nobody was told that it moved. The new one goes.
    if (!setAside && origin?.destination) {
      const [old, made] = await Promise.all([
        lstat(this.absolute(origin.path)).catch(() => null),
        lstat(this.absolute(origin.destination)).catch(() => null),
      ]);

      if (old?.isFile() && made && sameIdentity(old, made)) {
        await this.takeBack(operation, origin.destination);
      }
    }
    await this.cleanOperation(operation);
  }

  /** A folder of its own for one operation, with where it starts from. */
  private async openOperation(origin: Origin): Promise<string> {
    const staging = await this.ensureInternalFolder(STAGING_FOLDER);
    const operation = join(staging, randomUUID());

    await mkdir(operation, { mode: 0o700 });
    await this.requireDirectory(operation);
    await this.writeJson(join(operation, 'origin.json'), origin);

    return operation;
  }

  private async cleanOperation(operation: string): Promise<void> {
    // The origin stays for as long as something is set aside here: it is
    // what the next start reads to put it back.
    for (const name of [OLD_NAME, NEW_NAME]) {
      if (await lstat(join(operation, name)).catch(() => null)) return;
    }

    await this.unlinkRegular(join(operation, 'origin.json')).catch(
      () => undefined,
    );
    await rmdir(operation).catch(() => undefined);
  }

  private async linkNew(source: string, destination: string): Promise<void> {
    try {
      await link(source, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new FileOperationError('name_taken');
      }
      throw error;
    }
  }

  /** Removes a note this class wrote, in a folder only this class writes. */
  private async unlinkRegular(path: string): Promise<void> {
    await this.regular(path);
    await unlink(path);
  }

  private async ensureInternalFolder(name: string): Promise<string> {
    const path = join(this.root, name);
    await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    await this.requireDirectory(path);
    return path;
  }

  private async requireInternalFolder(
    name: string,
    code: string,
  ): Promise<string> {
    const path = join(this.root, name);
    await this.requireDirectory(path, code);
    return path;
  }

  private async ensureFolders(folder: string): Promise<void> {
    if (!folder) return;
    let current = this.root;
    for (const segment of folder.split('/')) {
      current = join(current, segment);
      await mkdir(current).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
      await this.requireDirectory(current);
    }
  }

  private async checkParents(folder: string): Promise<void> {
    if (!folder) return;
    let current = this.root;
    for (const segment of folder.split('/')) {
      current = join(current, segment);
      await this.requireDirectory(current);
    }
  }

  private async requireDirectory(
    path: string,
    code = 'path_symlink',
  ): Promise<void> {
    const details = await lstat(path).catch(() => null);
    if (!details) throw new FileOperationError(code);
    if (details.isSymbolicLink() || !details.isDirectory()) {
      throw new FileOperationError('path_symlink');
    }
  }

  private async regular(
    path: string,
    missing = 'file_not_found',
  ): Promise<Stats> {
    const details = await lstat(path).catch(() => null);
    if (!details) throw new FileOperationError(missing);
    if (details.isSymbolicLink()) throw new FileOperationError('path_symlink');
    if (!details.isFile()) throw new FileOperationError('target_not_file');
    return details;
  }

  private async details(path: string): Promise<FileOperationResult> {
    return resultOf(path, await this.regular(this.absolute(path)));
  }

  private absolute(path: string): string {
    return path === '' ? this.root : join(this.root, ...path.split('/'));
  }

  private requirePath(path: string): string {
    if (!isIndexPath(path) || isAbsolute(path))
      throw new FileOperationError('path_invalid');
    return path;
  }

  private requireName(name: string): string {
    const clean = cleanFileName(name);
    if (!clean || clean.startsWith('.cubik-'))
      throw new FileOperationError('filename_invalid');
    return clean;
  }

  private requireKey(key: string): void {
    if (!/^[a-f0-9]{64}$/.test(key))
      throw new FileOperationError('operation_invalid');
  }

  private async writeJson(path: string, value: object): Promise<void> {
    await writeFile(path, `${JSON.stringify(value)}\n`, {
      flag: 'wx',
      flush: true,
      mode: 0o600,
    });
    await this.regular(path);
  }

  private async readMetadata(folder: string): Promise<TrashMetadata> {
    const value = await this.readJson(
      join(folder, 'metadata.json'),
      'trash_not_found',
    );
    if (
      value.version !== 1 ||
      typeof value.originalPath !== 'string' ||
      !isIndexPath(value.originalPath) ||
      !Number.isSafeInteger(value.deletedAt)
    ) {
      throw new FileOperationError('trash_not_found');
    }
    return value as unknown as TrashMetadata;
  }

  private async readOrigin(folder: string): Promise<Origin> {
    const value = await this.readJson(
      join(folder, 'origin.json'),
      'file_not_found',
    );
    const destination = value.destination ?? null;

    if (
      !isOwnPath(value.path) ||
      (destination !== null && !isOwnPath(destination))
    ) {
      throw new FileOperationError('file_changed');
    }
    return { path: value.path, destination };
  }

  private async readJson(
    path: string,
    missing: string,
  ): Promise<Record<string, unknown>> {
    let handle: FileHandle | undefined;
    try {
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const details = await handle.stat();
      if (!details.isFile()) throw new FileOperationError('path_symlink');
      const text = await handle.readFile('utf8');
      const value: unknown = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('invalid');
      return value as Record<string, unknown>;
    } catch (error) {
      if (error instanceof FileOperationError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
        throw new FileOperationError('path_symlink');
      }
      throw new FileOperationError(missing);
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }
}

/** A path of the Space, or the one place inside the trash a file can be. */
function isOwnPath(path: unknown): path is string {
  return (
    typeof path === 'string' && (isIndexPath(path) || TRASH_FILE.test(path))
  );
}

function folderOf(path: string): string {
  const folder = dirname(path);

  return folder === '.' ? '' : folder;
}

function resultOf(path: string, details: Stats): FileOperationResult {
  return {
    path,
    sizeBytes: details.size,
    modifiedAt: Math.trunc(details.mtimeMs),
  };
}

function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

/** The name itself, then numbered ones, then one nothing else can have. */
function nameFor(name: string, number: number): string {
  if (number === 1) return name;
  if (number <= 100) return numberedName(name, number);

  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;

  return `${stem} (recuperado ${randomUUID().slice(0, 8)})${extension}`;
}

function numberedName(name: string, number: number): string {
  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  return `${stem} (${number})${extension}`;
}
