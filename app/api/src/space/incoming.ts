/**
 * Files delivered into a Space. This runs in the Space's container, the only
 * part of Cubik that sees the folder, so every rule about where a file may
 * land is enforced here and not trusted from whoever asks.
 *
 * A delivery is written to a partial file of its own, which can be resumed
 * from the byte it reached, then checked against its SHA-256, forced to disk
 * and given its name in one step. Nothing is ever written through a symbolic
 * link, and a file already there is never replaced: when the name is taken,
 * by another file or by a link, the delivery is numbered (`Viaje (2).mp4`).
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  statfs,
  type FileHandle,
} from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { cleanFileName } from '../modules/uploads/file-name';

/** Where partial deliveries wait, inside the Space so the rename is atomic. */
export const INCOMING_FOLDER = '.cubik-incoming';

const TRANSFER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PARTIAL_NAME =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.part$/;
/**
 * A partial delivery nobody wrote to for this long is dropped. Long enough
 * for a computer that was off for a few days to pick up where it was.
 */
export const PARTIAL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_PATH_LENGTH = 1024;
const MAX_DEPTH = 32;
/** `name (2).ext` up to this one. Past it the name is considered taken. */
const MAX_CANDIDATES = 100;

export type IncomingProblem =
  | 'transfer_invalid'
  | 'checksum_invalid'
  | 'size_invalid'
  | 'path_invalid'
  | 'path_symlink'
  | 'path_not_folder'
  | 'name_taken'
  | 'offset_mismatch'
  | 'too_large'
  | 'no_space'
  | 'incomplete'
  | 'checksum_mismatch';

const STATUS_BY_PROBLEM: Record<IncomingProblem, number> = {
  transfer_invalid: 400,
  checksum_invalid: 400,
  size_invalid: 400,
  path_invalid: 400,
  path_symlink: 400,
  path_not_folder: 400,
  name_taken: 409,
  offset_mismatch: 409,
  too_large: 413,
  no_space: 507,
  incomplete: 409,
  checksum_mismatch: 422,
};

export class IncomingError extends Error {
  readonly status: number;

  constructor(
    readonly code: IncomingProblem,
    /** How many bytes of the delivery are here, when that is the problem. */
    readonly offset?: number,
  ) {
    super(code);
    this.status = STATUS_BY_PROBLEM[code];
  }
}

/** What is being delivered: where it goes, and what it must be once whole. */
export interface IncomingOffer {
  path: string;
  sha256: string;
  size: number;
}

export type IncomingStatus =
  { state: 'stored'; path: string } | { state: 'partial'; offset: number };

/**
 * A path inside the Space as segments, each a plain name. Throws for anything
 * that could point elsewhere: absolute paths, `..`, empty segments,
 * backslashes, drive letters and control characters.
 */
export function splitSpacePath(input: unknown): string[] {
  if (typeof input !== 'string' || input.length > MAX_PATH_LENGTH) {
    throw new IncomingError('path_invalid');
  }

  const segments = input.split('/');

  if (
    segments.length > MAX_DEPTH ||
    // Only a name exactly as it may be kept: nothing is cleaned up quietly,
    // so what is checked is what is written.
    segments.some((segment) => cleanFileName(segment) !== segment)
  ) {
    throw new IncomingError('path_invalid');
  }

  return segments;
}

export class IncomingFiles {
  /**
   * One request at a time per delivery: two writers would mix their bytes.
   * The next waits for the one before, which a cut connection ends soon.
   */
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly root: string) {}

  /**
   * Whether the file is already in the Space, under its name or a numbered
   * one, or how many bytes of it have arrived so far.
   */
  async status(id: string, offer: IncomingOffer): Promise<IncomingStatus> {
    checkId(id);

    const segments = checkOffer(offer);

    return this.exclusive(id, async () => {
      const stored = await this.findPlace(segments, offer, false);

      if (stored?.stored) {
        await rm(await this.partialPath(id), { force: true });
        return { state: 'stored', path: stored.path };
      }

      const partial = await this.partialSize(id);

      if (partial > offer.size) {
        // More than the file can hold is not the start of it.
        await rm(await this.partialPath(id), { force: true });
        return { state: 'partial', offset: 0 };
      }

      return { state: 'partial', offset: partial };
    });
  }

  /**
   * Writes the next bytes of a delivery from `offset`, which has to be
   * exactly where the partial file ends. What arrived is forced to disk
   * before answering, even when the sender stops halfway, so the next try
   * starts from bytes that are really there.
   */
  async append(
    id: string,
    offset: number,
    size: number,
    body: AsyncIterable<Uint8Array>,
  ): Promise<number> {
    checkId(id);
    if (!isSize(size) || !isSize(offset) || offset > size) {
      throw new IncomingError('size_invalid');
    }

    return this.exclusive(id, async () => {
      const disk = await statfs(this.root);

      if (size - offset > disk.bavail * disk.bsize) {
        throw new IncomingError('no_space');
      }

      const path = await this.partialPath(id);
      // The permissions any new file of the person gets: this one keeps them
      // once it has its name. Until then its folder is closed to others.
      const file = await open(
        path,
        constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW,
        0o666,
      ).catch(rethrowLink);
      let written = 0;

      try {
        const current = (await file.stat()).size;

        if (current !== offset)
          throw new IncomingError('offset_mismatch', current);

        try {
          for await (const chunk of body) {
            if (offset + written + chunk.length > size) {
              // Longer than announced: none of this piece is kept.
              await file.truncate(offset);
              written = 0;
              throw new IncomingError('too_large', offset);
            }

            await writeAll(file, chunk, offset + written);
            written += chunk.length;
          }
        } finally {
          // Also when the sender went away: what did arrive is kept for the
          // next try, and only once it is really on the disk.
          await file.sync();
        }
      } finally {
        await file.close();
      }

      return offset + written;
    });
  }

  /**
   * Gives a complete delivery its name. The bytes are hashed and compared with
   * what the Root says they are; a file that does not match is dropped, to be
   * sent again from the start. Doing it twice leaves one file: the second time
   * the file is found by its hash.
   */
  async commit(
    id: string,
    offer: IncomingOffer,
  ): Promise<{ path: string; alreadyStored: boolean }> {
    checkId(id);

    const segments = checkOffer(offer);

    return this.exclusive(id, async () => {
      const partial = await this.partialPath(id);
      const current = await sizeOf(partial);

      if (current === null) {
        // Already given its name, by an earlier commit that was not answered.
        const place = await this.findPlace(segments, offer, false);

        if (place?.stored) return { path: place.path, alreadyStored: true };

        throw new IncomingError('incomplete', 0);
      }
      if (current !== offer.size) {
        throw new IncomingError('incomplete', current);
      }

      const file = await open(
        partial,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      ).catch(rethrowLink);

      try {
        if ((await hashOf(file)) !== offer.sha256) {
          await rm(partial, { force: true });
          throw new IncomingError('checksum_mismatch', 0);
        }

        await file.sync();
      } finally {
        await file.close();
      }

      for (let attempt = 0; attempt < MAX_CANDIDATES; attempt++) {
        const place = await this.findPlace(segments, offer, true);

        if (!place) break;
        if (place.stored) {
          await rm(partial, { force: true });
          return { path: place.path, alreadyStored: true };
        }
        if (await placeWithoutReplacing(partial, place.absolute)) {
          await syncFolder(place.folder);
          await syncFolder(join(this.root, INCOMING_FOLDER));

          return { path: place.path, alreadyStored: false };
        }
        // Somebody took the name in between: look again.
      }

      throw new IncomingError('name_taken');
    });
  }

  /**
   * Drops what arrived of a delivery that will not be finished. Doing it for
   * one that has nothing here is harmless.
   */
  async discard(id: string): Promise<void> {
    checkId(id);

    await this.exclusive(id, async () => {
      await rm(await this.partialPath(id), { force: true });
    });
  }

  /**
   * Drops partial deliveries nobody wrote to for `maxAgeMs`. The Root keeps
   * every file until the Space says it has it, so the worst this does to a
   * delivery that was only waiting is make it start again from zero. Without
   * it, the bytes of a delivery that never ends would stay in the person's
   * folder for good. Only names this agent gives its partial files are
   * touched. Answers how many were dropped.
   */
  async sweep(maxAgeMs: number, now: number = Date.now()): Promise<number> {
    const folder = join(this.root, INCOMING_FOLDER);
    const details = await lstat(folder).catch(missingAsNull);

    if (details === null || !details.isDirectory()) return 0;

    let dropped = 0;

    for (const name of await readdir(folder)) {
      const match = PARTIAL_NAME.exec(name);

      if (!match) continue;

      const id = match[1];

      await this.exclusive(id, async () => {
        const partial = await lstat(join(folder, name)).catch(missingAsNull);

        // Looked at again inside the queue: a writer may just have used it.
        if (partial?.isFile() && now - partial.mtimeMs > maxAgeMs) {
          await rm(join(folder, name), { force: true });
          dropped++;
        }
      });
    }

    return dropped;
  }

  /**
   * Where the file goes: the first of its name and its numbered names that is
   * either free or already holds this very file. `null` when all are taken.
   * The folders on the way are created when `create` says so, and none of
   * them may be a link.
   */
  private async findPlace(
    segments: readonly string[],
    offer: IncomingOffer,
    create: boolean,
  ): Promise<
    | { stored: true; path: string }
    | { stored: false; path: string; absolute: string; folder: string }
    | null
  > {
    const folders = segments.slice(0, -1);
    const name = segments[segments.length - 1];
    const folder = await this.walk(folders, create);

    // A folder that does not exist yet holds nothing: the name is free.
    if (folder === null) {
      return {
        stored: false,
        path: segments.join('/'),
        absolute: join(this.root, ...segments),
        folder: join(this.root, ...folders),
      };
    }

    for (let index = 1; index <= MAX_CANDIDATES; index++) {
      const candidate = index === 1 ? name : numbered(name, index);
      const absolute = join(folder, candidate);
      const path = [...folders, candidate].join('/');
      const details = await lstat(absolute).catch(missingAsNull);

      if (details === null) return { stored: false, path, absolute, folder };
      // A link of the person's under this name is theirs, like any file: it
      // is never followed nor replaced, and the delivery takes the next name.
      if (details.isSymbolicLink()) continue;
      if (
        details.isFile() &&
        details.size === offer.size &&
        (await hashAt(absolute)) === offer.sha256
      ) {
        return { stored: true, path };
      }
    }

    return null;
  }

  /**
   * The folder at `segments` inside the Space, refusing links on the way.
   * Missing folders are created when `create` is set; otherwise `null`.
   */
  private async walk(
    segments: readonly string[],
    create: boolean,
  ): Promise<string | null> {
    let folder = this.root;

    for (const segment of segments) {
      folder = join(folder, segment);

      let details = await lstat(folder).catch(missingAsNull);

      if (details === null) {
        if (!create) return null;

        await mkdir(folder).catch((error: unknown) => {
          if (!isCode(error, 'EEXIST')) throw error;
        });
        details = await lstat(folder);
      }
      if (details.isSymbolicLink()) throw new IncomingError('path_symlink');
      if (!details.isDirectory()) throw new IncomingError('path_not_folder');
    }

    return folder;
  }

  /** The partial file of a delivery. Its folder is made and checked first. */
  private async partialPath(id: string): Promise<string> {
    const folder = join(this.root, INCOMING_FOLDER);
    let details = await lstat(folder).catch(missingAsNull);

    if (details === null) {
      await mkdir(folder, { mode: 0o700 }).catch((error: unknown) => {
        if (!isCode(error, 'EEXIST')) throw error;
      });
      details = await lstat(folder);
    }
    if (details.isSymbolicLink()) throw new IncomingError('path_symlink');
    if (!details.isDirectory()) throw new IncomingError('path_not_folder');

    return join(folder, `${id}.part`);
  }

  private async partialSize(id: string): Promise<number> {
    return (await sizeOf(await this.partialPath(id))) ?? 0;
  }

  private async exclusive<T>(id: string, run: () => Promise<T>): Promise<T> {
    const current = (this.queues.get(id) ?? Promise.resolve())
      .catch(() => undefined)
      .then(run);
    const settled = current.catch(() => undefined);

    this.queues.set(id, settled);

    try {
      return await current;
    } finally {
      if (this.queues.get(id) === settled) this.queues.delete(id);
    }
  }
}

function checkId(id: string): void {
  if (!TRANSFER_ID.test(id)) throw new IncomingError('transfer_invalid');
}

function checkOffer(offer: IncomingOffer): string[] {
  if (typeof offer.sha256 !== 'string' || !SHA256.test(offer.sha256)) {
    throw new IncomingError('checksum_invalid');
  }
  if (!isSize(offer.size)) throw new IncomingError('size_invalid');

  return splitSpacePath(offer.path);
}

function isSize(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** `Viaje.mp4` → `Viaje (2).mp4`, as a person would name a copy. */
function numbered(name: string, index: number): string {
  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;

  return `${stem} (${index})${extension}`;
}

/** The size of a file that is not a link, or `null` when there is none. */
async function sizeOf(path: string): Promise<number | null> {
  const details = await lstat(path).catch(missingAsNull);

  if (details === null) return null;
  if (!details.isFile()) throw new IncomingError('path_symlink');

  return details.size;
}

async function hashAt(path: string): Promise<string> {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch(rethrowLink);

  try {
    return await hashOf(file);
  } finally {
    await file.close();
  }
}

async function hashOf(file: FileHandle): Promise<string> {
  const hash = createHash('sha256');

  await pipeline(file.createReadStream({ start: 0, autoClose: false }), hash);

  return hash.digest('hex');
}

async function writeAll(
  file: FileHandle,
  chunk: Uint8Array,
  position: number,
): Promise<void> {
  let done = 0;

  while (done < chunk.length) {
    const { bytesWritten } = await file.write(
      chunk,
      done,
      chunk.length - done,
      position + done,
    );

    done += bytesWritten;
  }
}

/**
 * Gives `source` the name `target` only if nothing has it. A hard link fails
 * when the name exists, which a rename would not: it would replace the file.
 * Some shared folders (Docker Desktop's, for one) do not do hard links; there
 * the name is checked just before renaming, which leaves a moment in which
 * the person could create the same name.
 */
async function placeWithoutReplacing(
  source: string,
  target: string,
): Promise<boolean> {
  try {
    await link(source, target);
    await rm(source, { force: true });
    return true;
  } catch (error) {
    if (isCode(error, 'EEXIST')) return false;
    if (!isCode(error, 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV')) {
      throw error;
    }
  }

  if ((await lstat(target).catch(missingAsNull)) !== null) return false;

  await rename(source, target);
  return true;
}

/**
 * Forces a folder's list of names to disk, so a file that was given its name
 * keeps it through a power cut. Some shared folders cannot be opened for
 * that; the file's own bytes were already forced.
 */
async function syncFolder(path: string): Promise<void> {
  let folder: FileHandle;

  try {
    folder = await open(path, constants.O_RDONLY);
  } catch {
    return;
  }

  try {
    await folder.sync();
  } catch (error) {
    if (!isCode(error, 'EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EISDIR')) {
      throw error;
    }
  } finally {
    await folder.close();
  }
}

function missingAsNull(error: unknown): null {
  if (isCode(error, 'ENOENT')) return null;
  throw error;
}

/** `O_NOFOLLOW` answers a link with ELOOP. */
function rethrowLink(error: unknown): never {
  if (isCode(error, 'ELOOP')) throw new IncomingError('path_symlink');
  throw error;
}

function isCode(error: unknown, ...codes: string[]): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    codes.includes(error.code)
  );
}
