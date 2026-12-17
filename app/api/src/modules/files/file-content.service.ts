import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import type { Database } from '../../db/database';
import {
  cacheEntries,
  deviceEndpoints,
  devices,
  fileLocations,
  files,
  fileVersions,
  settings,
  storageLocations,
  storageVolumes,
} from '../../db/schema';
import { ROOT_DEVICE_KIND } from '../devices/devices.schema';
import { SpaceAgentClient } from '../deliveries/space-agent.client';
import type { Caller } from '../network/caller.service';
import { SpacesService } from '../spaces/spaces.service';
import { FilesException } from './files.service';

export const FILE_BLOCK_BYTES = 4 * 1024 * 1024;
const DEFAULT_CACHE_LIMIT = 10 * 1024 * 1024 * 1024;
const PULL_TIMEOUT_MS = 60_000;
const MAX_PULLS_PER_DEVICE = 2;
const OBJECT_KEY = /^[a-z0-9_-]+$/;
const TEMP_OBJECT = /^[a-z0-9_-]+\.[a-f0-9-]+\.tmp$/;
const SAFE_INLINE: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

export interface FilePull {
  pullId: string;
  fileId: string;
  spaceId: string;
  path: string;
  start: number;
  end: number;
  size: number;
  modifiedAt: number;
}

interface PullRemote {
  isConnected(deviceId: string): boolean;
  pull(deviceId: string, pull: FilePull): Promise<void>;
}

interface FileRecord {
  uid: string;
  name: string;
  modifiedAt: number;
  versionId: number;
  size: number;
  path: string;
  spaceId: string;
  deviceId: string;
  deviceKind: string;
}

interface CacheEntry {
  id: number;
  path: string;
  checksum: string;
}

interface Block {
  path: string;
  start: number;
  end: number;
  release(): void;
}

/** A block held for a stream until whoever takes it sets this to `null`. */
interface HeldBlock {
  block: Block | null;
}

interface FetchingBlock {
  path: string;
  work: Promise<void>;
}

interface PendingPull {
  deviceId: string;
  expected: number;
  temporary: string;
  receiving: boolean;
  abort?: (error: Error) => void;
  resolve(checksum: string): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

interface SlotWaiter {
  resolve(release: () => void): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

export interface FileContent {
  status: 200 | 206;
  headers: Record<string, string>;
  stream: Readable;
}

@Injectable()
export class FileContentService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FileContentService.name);
  private readonly cacheDir: string;
  private readonly fetching = new Map<string, FetchingBlock>();
  private readonly readers = new Map<string, number>();
  private readonly pulls = new Map<string, PendingPull>();
  private readonly devicePulls = new Map<string, number>();
  private readonly slotWaiters = new Map<string, SlotWaiter[]>();
  private remote: PullRemote | null = null;
  private destroyed = false;

  blockBytes = FILE_BLOCK_BYTES;
  pullTimeoutMs = PULL_TIMEOUT_MS;
  maxPullsPerDevice = MAX_PULLS_PER_DEVICE;
  clock: () => number = Date.now;

  constructor(
    @InjectDrizzle() private readonly database: Database,
    @Inject(RUNTIME_PATHS) paths: RuntimePaths,
    private readonly spaces: SpacesService,
  ) {
    this.cacheDir = join(paths.storageRoot, 'cache');
  }

  async onModuleInit(): Promise<void> {
    await this.recoverCache();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    const error = new FilesException(
      'pull_interrupted',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    for (const pull of this.pulls.values()) {
      pull.abort?.(error);
      pull.reject(error);
    }
    this.pulls.clear();
    for (const waiters of this.slotWaiters.values()) {
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
    }
    this.slotWaiters.clear();
  }

  attachRemote(remote: PullRemote): void {
    this.remote = remote;
  }

  async open(
    fileId: string,
    caller: Caller,
    range?: string,
  ): Promise<FileContent> {
    this.guard(caller);
    const file = this.find(fileId);
    if (!file) throw new FilesException('file_not_found', HttpStatus.NOT_FOUND);

    const { start, end, partial } = parseRange(range, file.size);
    const safeType = inlineType(file.name);
    const headers: Record<string, string> = {
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-type': safeType ?? 'application/octet-stream',
      'content-length': String(end - start),
      'content-disposition': contentDisposition(file.name, safeType !== null),
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
    };
    if (partial) {
      headers['content-range'] = `bytes ${start}-${end - 1}/${file.size}`;
    }
    let firstBlock: Block | null = null;
    if (end !== start) {
      firstBlock = await this.block(file, Math.floor(start / this.blockBytes));
    }

    // The generator takes the first block when it starts. A reader that
    // leaves before the first read never starts it, so the hold is given
    // back when the stream closes.
    const held: HeldBlock = { block: firstBlock };
    const abort = new AbortController();
    const stream =
      end === start
        ? Readable.from([])
        : Readable.from(
            this.rangeChunks(file, start, end, abort.signal, held),
            {
              highWaterMark: 1,
            },
          );
    stream.once('close', () => {
      abort.abort();
      held.block?.release();
      held.block = null;
    });
    stream.once('error', () => abort.abort());

    return {
      status: partial ? 206 : 200,
      headers,
      stream,
    };
  }

  async acceptPull(
    pullId: string,
    caller: Caller,
    checksum: string | undefined,
    body: Readable,
    contentLength?: string,
  ): Promise<void> {
    const pending = this.pulls.get(pullId);
    const deviceId = this.deviceOf(caller);
    if (
      !pending ||
      pending.receiving ||
      !deviceId ||
      pending.deviceId !== deviceId
    ) {
      body.destroy();
      throw new FilesException('pull_not_found', HttpStatus.NOT_FOUND);
    }
    if (!checksum || !/^[a-f0-9]{64}$/.test(checksum)) {
      body.destroy();
      throw new FilesException('checksum_invalid');
    }
    const declared = contentLength === undefined ? null : Number(contentLength);
    if (
      declared !== null &&
      (!Number.isSafeInteger(declared) || declared !== pending.expected)
    ) {
      body.destroy();
      throw new FilesException(
        'pull_size_mismatch',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    pending.receiving = true;
    const hash = createHash('sha256');
    let bytes = 0;
    let sink;
    try {
      sink = await open(pending.temporary, 'wx', 0o600);
    } catch (error) {
      const problem = error instanceof Error ? error : new Error(String(error));
      pending.reject(problem);
      await rm(pending.temporary, { force: true, recursive: true }).catch(
        (cleanupError: unknown) => this.logger.warn(errorText(cleanupError)),
      );
      throw problem;
    }
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await sink.close().catch(() => undefined);
    };
    pending.abort = (error) => {
      body.destroy(error);
      void close()
        .then(() => rm(pending.temporary, { force: true, recursive: true }))
        .catch((cleanupError: unknown) =>
          this.logger.warn(errorText(cleanupError)),
        );
    };

    try {
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > pending.expected) {
          throw new FilesException(
            'pull_size_mismatch',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        hash.update(buffer);
        await sink.write(buffer);
      }
      await sink.sync();
      await close();
    } catch (error) {
      await close();
      await rm(pending.temporary, { force: true, recursive: true }).catch(
        (cleanupError: unknown) => this.logger.warn(errorText(cleanupError)),
      );
      const problem = error instanceof Error ? error : new Error(String(error));
      pending.reject(problem);
      throw problem;
    } finally {
      delete pending.abort;
    }

    const actual = hash.digest('hex');
    if (bytes !== pending.expected || actual !== checksum) {
      await rm(pending.temporary, { force: true, recursive: true }).catch(
        (cleanupError: unknown) => this.logger.warn(errorText(cleanupError)),
      );
      const code =
        bytes !== pending.expected ? 'pull_size_mismatch' : 'checksum_mismatch';
      const error = new FilesException(code, HttpStatus.UNPROCESSABLE_ENTITY);
      pending.reject(error);
      throw error;
    }
    pending.resolve(actual);
  }

  private async *rangeChunks(
    file: FileRecord,
    start: number,
    end: number,
    signal: AbortSignal,
    held: HeldBlock,
  ): AsyncGenerator<Buffer> {
    const first = Math.floor(start / this.blockBytes);
    const last = Math.floor((end - 1) / this.blockBytes);
    for (let index = first; index <= last; index++) {
      if (signal.aborted) return;

      const taken = held.block;
      held.block = null;
      const block = taken ?? (await this.block(file, index));
      const blockStart = index * this.blockBytes;
      const from = Math.max(start, blockStart) - blockStart;
      const to = Math.min(end, block.end) - blockStart;
      const handle = await open(block.path, 'r');
      try {
        const bytes = Buffer.allocUnsafe(to - from);
        const answer = await handle.read(bytes, 0, bytes.length, from);
        if (answer.bytesRead !== bytes.length) {
          throw new FilesException(
            'cache_read_failed',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        yield bytes;
      } finally {
        await handle.close();
        block.release();
      }
    }
  }

  private async block(file: FileRecord, index: number): Promise<Block> {
    const start = index * this.blockBytes;
    const end = Math.min(start + this.blockBytes, file.size);
    const size = end - start;
    const key = `${file.versionId}:${start}:${size}`;
    let entry = this.holdEntry(file.versionId, start, size);

    if (entry && !(await this.validCacheFile(entry, size))) {
      this.release(entry.path);
      this.invalidateEntry(entry.id, entry.path);
      entry = null;
    }
    if (!entry) {
      let fetching = this.fetching.get(key);
      if (!fetching) {
        const objectKey = randomUUID().replaceAll('-', '');
        const path = join(this.cacheDir, objectKey);
        const work = this.fetchBlock(file, start, end, objectKey, path).finally(
          () => this.fetching.delete(key),
        );
        fetching = { path, work };
        this.fetching.set(key, fetching);
      }

      this.readers.set(
        fetching.path,
        (this.readers.get(fetching.path) ?? 0) + 1,
      );
      try {
        await fetching.work;
        entry = this.cacheEntry(file.versionId, start, size);
      } catch (error) {
        this.release(fetching.path);
        throw error;
      }
      if (!entry) {
        this.release(fetching.path);
        throw new FilesException(
          'cache_write_failed',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
    }

    this.database
      .update(cacheEntries)
      .set({ lastAccessedAt: this.clock() })
      .where(eq(cacheEntries.id, entry.id))
      .run();
    return {
      path: entry.path,
      start,
      end,
      release: () => this.release(entry!.path),
    };
  }

  private cacheEntry(
    versionId: number,
    start: number,
    size: number,
  ): CacheEntry | null {
    const row = this.database
      .select({
        id: cacheEntries.id,
        key: cacheEntries.objectKey,
        checksum: cacheEntries.checksum,
      })
      .from(cacheEntries)
      .where(
        and(
          eq(cacheEntries.versionId, versionId),
          eq(cacheEntries.offsetBytes, start),
          eq(cacheEntries.sizeBytes, size),
          isNull(cacheEntries.invalidatedAt),
        ),
      )
      .get();
    return row
      ? {
          id: row.id,
          path: join(this.cacheDir, row.key),
          checksum: row.checksum,
        }
      : null;
  }

  private holdEntry(
    versionId: number,
    start: number,
    size: number,
  ): CacheEntry | null {
    const row = this.database
      .select({
        id: cacheEntries.id,
        key: cacheEntries.objectKey,
        checksum: cacheEntries.checksum,
      })
      .from(cacheEntries)
      .where(
        and(
          eq(cacheEntries.versionId, versionId),
          eq(cacheEntries.offsetBytes, start),
          eq(cacheEntries.sizeBytes, size),
          isNull(cacheEntries.invalidatedAt),
        ),
      )
      .get();
    if (!row) return null;
    const path = join(this.cacheDir, row.key);
    this.readers.set(path, (this.readers.get(path) ?? 0) + 1);
    return { id: row.id, path, checksum: row.checksum };
  }

  private release(path: string): void {
    const left = (this.readers.get(path) ?? 1) - 1;
    if (left > 0) this.readers.set(path, left);
    else {
      this.readers.delete(path);
      if (!this.destroyed) {
        void this.evict().catch((error: unknown) =>
          this.logger.warn(errorText(error)),
        );
      }
    }
  }

  private async validCacheFile(
    entry: CacheEntry,
    size: number,
  ): Promise<boolean> {
    if ((await stat(entry.path).catch(() => null))?.size !== size) return false;
    const hash = createHash('sha256');
    try {
      for await (const chunk of createReadStream(entry.path))
        hash.update(chunk);
      return hash.digest('hex') === entry.checksum;
    } catch {
      return false;
    }
  }

  private async fetchBlock(
    file: FileRecord,
    start: number,
    end: number,
    objectKey: string,
    finalPath: string,
  ): Promise<void> {
    await mkdir(this.cacheDir, { recursive: true });
    let checksum: string;

    if (file.deviceKind === ROOT_DEVICE_KIND) {
      const agent = await this.spaces.getAgent(file.spaceId);
      const answer = await new SpaceAgentClient(agent).readRange({
        path: file.path,
        start,
        end,
        size: file.size,
        modifiedAt: file.modifiedAt,
      });
      const temporary = `${finalPath}.${randomUUID()}.tmp`;
      const hash = createHash('sha256');
      let sink;
      let bytes = 0;
      try {
        sink = await open(temporary, 'wx', 0o600);
        for await (const chunk of answer.stream) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buffer.length;
          hash.update(buffer);
          await sink.write(buffer);
        }
        await sink.sync();
        await sink.close();
        sink = undefined;
        checksum = hash.digest('hex');
        if (bytes !== end - start || checksum !== answer.sha256) {
          throw new FilesException(
            'checksum_mismatch',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        await rename(temporary, finalPath);
      } catch (error) {
        await sink?.close().catch(() => undefined);
        await rm(temporary, { force: true }).catch((cleanupError: unknown) =>
          this.logger.warn(errorText(cleanupError)),
        );
        throw error;
      }
    } else {
      if (!this.remote?.isConnected(file.deviceId)) {
        throw new FilesException(
          'owner_offline',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      checksum = await this.pullBlock(file, start, end, finalPath);
    }

    const now = this.clock();
    const previous = this.database
      .select({ id: cacheEntries.id, key: cacheEntries.objectKey })
      .from(cacheEntries)
      .where(
        and(
          eq(cacheEntries.versionId, file.versionId),
          eq(cacheEntries.offsetBytes, start),
          eq(cacheEntries.sizeBytes, end - start),
        ),
      )
      .get();
    if (previous) {
      this.database
        .update(cacheEntries)
        .set({
          objectKey,
          checksumAlgorithm: 'sha256',
          checksum,
          createdAt: now,
          lastAccessedAt: now,
          verifiedAt: now,
          invalidatedAt: null,
        })
        .where(eq(cacheEntries.id, previous.id))
        .run();
      if (previous.key !== objectKey) {
        await rm(join(this.cacheDir, previous.key), { force: true });
      }
    } else {
      this.database
        .insert(cacheEntries)
        .values({
          versionId: file.versionId,
          offsetBytes: start,
          sizeBytes: end - start,
          objectKey,
          checksumAlgorithm: 'sha256',
          checksum,
          createdAt: now,
          lastAccessedAt: now,
          verifiedAt: now,
        })
        .run();
    }
    await this.evict(finalPath);
  }

  private async pullBlock(
    file: FileRecord,
    start: number,
    end: number,
    finalPath: string,
  ): Promise<string> {
    const release = await this.acquireSlot(file.deviceId);
    try {
      let last: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          return await this.onePull(file, start, end, finalPath);
        } catch (error) {
          last = error;
        }
      }
      throw last;
    } finally {
      release();
    }
  }

  private acquireSlot(deviceId: string): Promise<() => void> {
    const busy = this.devicePulls.get(deviceId) ?? 0;
    if (busy < this.maxPullsPerDevice) {
      this.devicePulls.set(deviceId, busy + 1);
      return Promise.resolve(() => this.releaseSlot(deviceId));
    }
    return new Promise((resolve, reject) => {
      const waiter: SlotWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const queue = this.slotWaiters.get(deviceId) ?? [];
          const index = queue.indexOf(waiter);
          if (index >= 0) queue.splice(index, 1);
          if (queue.length === 0) this.slotWaiters.delete(deviceId);
          reject(
            new FilesException('pull_timeout', HttpStatus.SERVICE_UNAVAILABLE),
          );
        }, this.pullTimeoutMs),
      };
      waiter.timer.unref();
      const queue = this.slotWaiters.get(deviceId) ?? [];
      queue.push(waiter);
      this.slotWaiters.set(deviceId, queue);
    });
  }

  private releaseSlot(deviceId: string): void {
    const queue = this.slotWaiters.get(deviceId);
    const next = queue?.shift();
    if (next) {
      clearTimeout(next.timer);
      if (queue?.length === 0) this.slotWaiters.delete(deviceId);
      next.resolve(() => this.releaseSlot(deviceId));
      return;
    }
    this.slotWaiters.delete(deviceId);
    const left = Math.max((this.devicePulls.get(deviceId) ?? 1) - 1, 0);
    if (left === 0) this.devicePulls.delete(deviceId);
    else this.devicePulls.set(deviceId, left);
  }

  private onePull(
    file: FileRecord,
    start: number,
    end: number,
    finalPath: string,
  ): Promise<string> {
    const pullId = randomUUID();
    const temporary = `${finalPath}.${pullId}.tmp`;
    return new Promise<string>((resolve, reject) => {
      const finish = (error: Error | null, checksum?: string) => {
        const pending = this.pulls.get(pullId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pulls.delete(pullId);
        if (error) {
          pending.abort?.(error);
          void rm(temporary, { force: true, recursive: true })
            .catch((cleanupError: unknown) =>
              this.logger.warn(errorText(cleanupError)),
            )
            .finally(() => reject(error));
        } else {
          void rename(temporary, finalPath).then(
            () => resolve(checksum!),
            reject,
          );
        }
      };
      const timer = setTimeout(
        () =>
          finish(
            new FilesException('pull_timeout', HttpStatus.SERVICE_UNAVAILABLE),
          ),
        this.pullTimeoutMs,
      );
      timer.unref();
      this.pulls.set(pullId, {
        deviceId: file.deviceId,
        expected: end - start,
        temporary,
        receiving: false,
        resolve: (checksum) => finish(null, checksum),
        reject: (error) => finish(error),
        timer,
      });
      void this.remote!.pull(file.deviceId, {
        pullId,
        fileId: file.uid,
        spaceId: file.spaceId,
        path: file.path,
        start,
        end,
        size: file.size,
        modifiedAt: file.modifiedAt,
      }).catch((error: unknown) =>
        finish(error instanceof Error ? error : new Error(String(error))),
      );
    });
  }

  private async evict(protectedPath?: string): Promise<void> {
    const limit =
      this.database
        .select({ value: settings.cacheLimitBytes })
        .from(settings)
        .get()?.value ?? DEFAULT_CACHE_LIMIT;
    let used = Number(
      this.database
        .select({
          value: sql<
            number | bigint
          >`coalesce(sum(${cacheEntries.sizeBytes}), 0)`,
        })
        .from(cacheEntries)
        .where(isNull(cacheEntries.invalidatedAt))
        .get()?.value ?? 0,
    );
    if (used <= limit) return;

    const candidates = this.database
      .select({
        id: cacheEntries.id,
        key: cacheEntries.objectKey,
        size: cacheEntries.sizeBytes,
      })
      .from(cacheEntries)
      .where(isNull(cacheEntries.invalidatedAt))
      .orderBy(asc(cacheEntries.lastAccessedAt), asc(cacheEntries.id))
      .all();
    for (const candidate of candidates) {
      if (used <= limit) break;
      const path = join(this.cacheDir, candidate.key);
      if (path === protectedPath || this.readers.has(path)) continue;
      this.invalidateEntry(candidate.id, path);
      used -= candidate.size;
    }
  }

  private async recoverCache(): Promise<void> {
    await mkdir(this.cacheDir, { recursive: true });
    const rows = this.database
      .select({
        id: cacheEntries.id,
        key: cacheEntries.objectKey,
        invalidatedAt: cacheEntries.invalidatedAt,
      })
      .from(cacheEntries)
      .all();
    const active = new Set(
      rows.filter((row) => row.invalidatedAt === null).map((row) => row.key),
    );
    for (const name of await readdir(this.cacheDir).catch(
      () => [] as string[],
    )) {
      if (
        TEMP_OBJECT.test(name) ||
        (OBJECT_KEY.test(name) && !active.has(name))
      ) {
        await rm(join(this.cacheDir, name), { force: true });
      }
    }
    for (const row of rows) {
      if (
        row.invalidatedAt !== null ||
        !(await stat(join(this.cacheDir, row.key)).catch(() => null))
      ) {
        this.database
          .delete(cacheEntries)
          .where(eq(cacheEntries.id, row.id))
          .run();
      }
    }
  }

  private find(uid: string): FileRecord | null {
    return (
      this.database
        .select({
          uid: files.uid,
          name: files.name,
          modifiedAt: files.modifiedAt,
          versionId: fileVersions.id,
          size: fileVersions.sizeBytes,
          path: fileLocations.relativePath,
          spaceId: storageLocations.locationKey,
          deviceId: storageVolumes.deviceId,
          deviceKind: devices.kind,
        })
        .from(files)
        .innerJoin(
          fileVersions,
          and(
            eq(fileVersions.fileId, files.id),
            eq(fileVersions.isCurrent, true),
          ),
        )
        .innerJoin(
          fileLocations,
          and(
            eq(fileLocations.versionId, fileVersions.id),
            isNull(fileLocations.removedAt),
          ),
        )
        .innerJoin(storageLocations, eq(storageLocations.id, files.locationId))
        .innerJoin(
          storageVolumes,
          eq(storageVolumes.id, storageLocations.volumeId),
        )
        .innerJoin(
          devices,
          and(
            eq(devices.id, storageVolumes.deviceId),
            isNull(devices.revokedAt),
          ),
        )
        .where(and(eq(files.uid, uid), isNull(files.deletedAt)))
        .get() ?? null
    );
  }

  private invalidateEntry(id: number, path: string): void {
    this.database
      .update(cacheEntries)
      .set({ invalidatedAt: this.clock() })
      .where(eq(cacheEntries.id, id))
      .run();
    void rm(path, { force: true }).catch((error: unknown) =>
      this.logger.warn(errorText(error)),
    );
  }

  private guard(caller: Caller): void {
    if (caller.via === 'local') return;
    if (!this.deviceOf(caller)) {
      throw new FilesException('device_not_registered', HttpStatus.FORBIDDEN);
    }
  }

  private deviceOf(caller: Caller): string | null {
    if (caller.via !== 'tailnet' || !caller.address) return null;
    return (
      this.database
        .select({ id: devices.id })
        .from(deviceEndpoints)
        .innerJoin(devices, eq(devices.id, deviceEndpoints.deviceId))
        .where(
          and(
            eq(deviceEndpoints.address, caller.address),
            isNull(devices.revokedAt),
          ),
        )
        .get()?.id ?? null
    );
  }
}

function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number; partial: boolean } {
  if (header === undefined) return { start: 0, end: size, partial: false };
  if (size === 0) {
    throw new FilesException(
      'range_invalid',
      HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
    );
  }
  const first = header.trim().split(',')[0]?.trim() ?? '';
  let start: number;
  let last: number;
  let match = /^bytes=(\d{1,16})-(\d{0,16})$/.exec(first);
  if (match) {
    start = Number(match[1]);
    last = match[2] ? Number(match[2]) : size - 1;
  } else {
    match = /^bytes=-(\d{1,16})$/.exec(first);
    const suffix = match ? Number(match[1]) : 0;
    if (!match || suffix <= 0) {
      throw new FilesException(
        'range_invalid',
        HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
      );
    }
    start = Math.max(size - suffix, 0);
    last = size - 1;
  }
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(last) ||
    start >= size ||
    last < start
  ) {
    throw new FilesException(
      'range_invalid',
      HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
    );
  }
  return { start, end: Math.min(last, size - 1) + 1, partial: true };
}

function inlineType(name: string): string | null {
  const extension = name.toLowerCase().split('.').pop() ?? '';
  return SAFE_INLINE[extension] ?? null;
}

function contentDisposition(name: string, inline: boolean): string {
  const clean = name.replace(/[\r\n]/g, '_');
  const fallback =
    clean
      .normalize('NFKD')
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_')
      .slice(0, 150) || 'download';
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
