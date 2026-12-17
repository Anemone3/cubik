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
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  type FileHandle,
} from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import type { Database } from '../../db/database';
import {
  deviceEndpoints,
  devices,
  fileLocations,
  filePreviews,
  files,
  fileVersions,
  storageLocations,
  storageVolumes,
} from '../../db/schema';
import { ROOT_DEVICE_KIND } from '../devices/devices.schema';
import { SpaceAgentClient } from '../deliveries/space-agent.client';
import type { Caller } from '../network/caller.service';
import { SpacesService } from '../spaces/spaces.service';
import { FilesException } from './files.service';

export type PreviewVariant = 'thumb' | 'medium';
const MAX_PREVIEW_BYTES = 12 * 1024 * 1024;
const DEFAULT_PREVIEW_CACHE_BYTES = 1024 * 1024 * 1024;
const PREVIEW_TIMEOUT_MS = 25_000;
const MAX_GENERATIONS_PER_DEVICE = 2;
const MAX_QUEUED_PER_DEVICE = 32;
const MAX_REMEMBERED_FAILURES = 5_000;
const OBJECT = /^[a-z0-9_-]+$/;
const TEMP = /^[a-z0-9_-]+\.[a-f0-9-]+\.tmp$/;

export interface PreviewRequest {
  requestId: string;
  fileId: string;
  spaceId: string;
  path: string;
  variant: PreviewVariant;
  size: number;
  modifiedAt: number;
}

interface PreviewRemote {
  isConnected(deviceId: string): boolean;
  preview(deviceId: string, request: PreviewRequest): Promise<void>;
}

interface FileRecord {
  uid: string;
  versionId: number;
  versionUid: string;
  path: string;
  spaceId: string;
  deviceId: string;
  deviceKind: string;
  size: number;
  modifiedAt: number;
}

interface PendingPreview {
  deviceId: string;
  temporary: string;
  receiving: boolean;
  timer: NodeJS.Timeout;
  body?: Readable;
  sink?: FileHandle;
  resolve(value: PreviewResult): void;
  reject(error: Error): void;
}

interface PreviewResult {
  sha256: string;
  size: number;
  width: number;
  height: number;
  temporary: string;
}

interface FetchingPreview {
  work: Promise<void>;
  waiters: number;
  abort: AbortController;
}

interface QueueWaiter {
  resolve(release: () => void): void;
  reject(error: Error): void;
  signal?: AbortSignal;
  aborted?: () => void;
}

export interface OpenPreview {
  status: 200 | 304;
  headers: Record<string, string>;
  stream?: Readable;
}

export class PreviewBusyException extends FilesException {
  constructor() {
    super('preview_busy', HttpStatus.SERVICE_UNAVAILABLE);
  }
}

@Injectable()
export class FilePreviewService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FilePreviewService.name);
  private readonly directory: string;
  private readonly fetching = new Map<string, FetchingPreview>();
  private readonly pending = new Map<string, PendingPreview>();
  private readonly failures = new Map<string, string>();
  private readonly busy = new Map<string, number>();
  private readonly queues = new Map<string, QueueWaiter[]>();
  private remote: PreviewRemote | null = null;
  private destroyed = false;

  previewTimeoutMs = PREVIEW_TIMEOUT_MS;
  maxGenerationsPerDevice = MAX_GENERATIONS_PER_DEVICE;
  maxQueuedPerDevice = MAX_QUEUED_PER_DEVICE;
  previewCacheBytes = DEFAULT_PREVIEW_CACHE_BYTES;

  constructor(
    @InjectDrizzle() private readonly database: Database,
    @Inject(RUNTIME_PATHS) paths: RuntimePaths,
    private readonly spaces: SpacesService,
  ) {
    this.directory = join(paths.storageRoot, 'previews');
  }

  async onModuleInit(): Promise<void> {
    await this.recover();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    const error = new FilesException(
      'preview_interrupted',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    for (const pending of this.pending.values()) {
      pending.body?.destroy(error);
      void pending.sink?.close().catch(() => undefined);
      pending.reject(error);
    }
    this.pending.clear();
    for (const queue of this.queues.values()) {
      for (const waiter of queue) waiter.reject(error);
    }
    this.queues.clear();
  }

  attachRemote(remote: PreviewRemote): void {
    this.remote = remote;
  }

  async open(
    fileId: string,
    variant: PreviewVariant,
    caller: Caller,
    requestedVersion?: string,
    ifNoneMatch?: string,
    signal?: AbortSignal,
  ): Promise<OpenPreview> {
    this.guard(caller);
    let file = this.find(fileId);
    if (!file) throw new FilesException('file_not_found', HttpStatus.NOT_FOUND);
    const key = `${file.versionId}:${variant}`;
    const remembered = this.failures.get(key);
    if (remembered) throw this.failure(remembered);

    for (let attempt = 0; attempt < 2; attempt++) {
      let row = this.row(file.versionId, variant);
      if (
        !row ||
        !(await this.valid(row.objectKey, row.sizeBytes, row.checksum))
      ) {
        if (row) this.deleteRow(row.id, row.objectKey);
        let fetching = this.fetching.get(key);
        if (!fetching) {
          const abort = new AbortController();
          const entry: FetchingPreview = {
            waiters: 0,
            abort,
            work: Promise.resolve(),
          };
          entry.work = this.generate(file, variant, abort.signal).finally(
            () => {
              this.fetching.delete(key);
            },
          );
          fetching = entry;
          this.fetching.set(key, entry);
        }
        try {
          await this.waitFor(fetching, signal);
        } catch (error) {
          const code = problemCode(error);
          if (
            [
              'not_an_image',
              'preview_input_too_large',
              'preview_pixels_exceeded',
              'preview_memory_exceeded',
            ].includes(code)
          ) {
            this.rememberFailure(key, code);
          }
          throw error;
        }
        file = this.find(fileId);
        if (!file)
          throw new FilesException('file_not_found', HttpStatus.NOT_FOUND);
        row = this.row(file.versionId, variant);
      }
      if (!row) {
        if (attempt === 0) continue;
        throw new FilesException(
          'preview_failed',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      const etag = `"${row.checksum}"`;
      const headers = {
        'content-type': 'image/webp',
        'content-length': String(row.sizeBytes),
        'content-disposition': 'inline',
        'cache-control':
          requestedVersion === file.versionUid
            ? 'private, max-age=31536000, immutable'
            : 'private, no-cache',
        etag,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'",
      };
      if (
        ifNoneMatch
          ?.split(',')
          .map((value) => value.trim())
          .includes(etag)
      ) {
        return { status: 304, headers: { ...headers, 'content-length': '0' } };
      }
      try {
        const handle = await open(join(this.directory, row.objectKey), 'r');
        return {
          status: 200,
          headers,
          stream: handle.createReadStream({
            autoClose: true,
            start: 0,
          }),
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || attempt > 0) {
          throw error;
        }
        this.deleteRow(row.id, row.objectKey);
      }
    }
    throw new FilesException('preview_failed', HttpStatus.SERVICE_UNAVAILABLE);
  }

  async accept(
    requestId: string,
    caller: Caller,
    checksum: string | undefined,
    errorCode: string | undefined,
    widthHeader: string | undefined,
    heightHeader: string | undefined,
    contentLength: string | undefined,
    body: Readable,
  ): Promise<void> {
    const pending = this.pending.get(requestId);
    const deviceId = this.deviceOf(caller);
    if (
      !pending ||
      pending.receiving ||
      !deviceId ||
      pending.deviceId !== deviceId
    ) {
      throw new FilesException(
        'preview_request_not_found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (
      errorCode &&
      [
        'not_an_image',
        'preview_input_too_large',
        'preview_pixels_exceeded',
        'preview_timeout',
        'preview_memory_exceeded',
      ].includes(errorCode)
    ) {
      const error = this.failure(errorCode);
      pending.reject(error);
      throw error;
    }
    const declared = contentLength === undefined ? null : Number(contentLength);
    if (
      declared !== null &&
      (!Number.isSafeInteger(declared) ||
        declared < 0 ||
        declared > MAX_PREVIEW_BYTES)
    ) {
      const error = new FilesException(
        'preview_too_large',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
      pending.reject(error);
      throw error;
    }
    const width = Number(widthHeader);
    const height = Number(heightHeader);
    if (!checksum || !/^[a-f0-9]{64}$/.test(checksum)) {
      const error = new FilesException('checksum_invalid');
      pending.reject(error);
      throw error;
    }
    if (
      !Number.isSafeInteger(width) ||
      width <= 0 ||
      !Number.isSafeInteger(height) ||
      height <= 0
    ) {
      const error = new FilesException('preview_dimensions_invalid');
      pending.reject(error);
      throw error;
    }

    pending.receiving = true;
    pending.body = body;
    const sink = await open(pending.temporary, 'wx', 0o600);
    pending.sink = sink;
    let size = 0;
    try {
      for await (const chunk of body) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > MAX_PREVIEW_BYTES) {
          throw new FilesException(
            'preview_too_large',
            HttpStatus.PAYLOAD_TOO_LARGE,
          );
        }
        await sink.write(bytes);
      }
      await sink.sync();
      await sink.close();
      delete pending.sink;
      delete pending.body;
      const result = await this.verifyTemporary(
        pending.temporary,
        checksum,
        width,
        height,
        size,
        this.pendingVariant(requestId),
      );
      pending.resolve(result);
    } catch (error) {
      await sink.close().catch(() => undefined);
      delete pending.sink;
      delete pending.body;
      await rm(pending.temporary, { force: true }).catch(() => undefined);
      if (this.pending.has(requestId)) {
        pending.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
      throw error;
    }
  }

  private async generate(
    file: FileRecord,
    variant: PreviewVariant,
    signal: AbortSignal,
  ): Promise<void> {
    const release = await this.acquire(file.deviceId, signal);
    try {
      if (signal.aborted) throw abortError();
      let generated: PreviewResult;
      if (file.deviceKind === ROOT_DEVICE_KIND) {
        const answer = await new SpaceAgentClient(
          await this.spaces.getAgent(file.spaceId),
        ).generatePreview({
          path: file.path,
          variant,
          size: file.size,
          modifiedAt: file.modifiedAt,
        });
        generated = await this.saveStream(
          answer.stream,
          answer.sha256,
          answer.width,
          answer.height,
          answer.size,
          variant,
        );
      } else {
        if (!this.remote?.isConnected(file.deviceId)) {
          throw new FilesException(
            'owner_offline',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        generated = await this.requestRemote(file, variant);
      }
      // A reader who left does not undo work that is already done: what was
      // generated is kept, so the next reader finds it on disk.
      const objectKey = `${generated.sha256}-${file.versionId}-${variant}`;
      const finalPath = join(this.directory, objectKey);
      await rename(generated.temporary, finalPath);
      try {
        const stored = this.database.transaction((transaction) => {
          const current = transaction
            .select({ id: fileVersions.id })
            .from(files)
            .innerJoin(
              fileVersions,
              and(
                eq(fileVersions.fileId, files.id),
                eq(fileVersions.isCurrent, true),
              ),
            )
            .where(and(eq(files.uid, file.uid), isNull(files.deletedAt)))
            .get();
          if (current?.id !== file.versionId) return false;
          transaction
            .insert(filePreviews)
            .values({
              versionId: file.versionId,
              kind: 'image',
              variant,
              format: 'webp',
              width: generated.width,
              height: generated.height,
              objectKey,
              sizeBytes: generated.size,
              checksumAlgorithm: 'sha256',
              checksum: generated.sha256,
              generatedAt: Date.now(),
            })
            .run();
          return true;
        });
        if (!stored) {
          await rm(finalPath, { force: true });
          throw new FilesException('file_changed', HttpStatus.CONFLICT);
        }
      } catch (error) {
        await rm(finalPath, { force: true }).catch(() => undefined);
        throw error;
      }
      await this.evict(objectKey);
    } finally {
      release();
    }
  }

  private async saveStream(
    stream: Readable,
    expected: string,
    width: number,
    height: number,
    declaredSize: number,
    variant: PreviewVariant,
  ): Promise<PreviewResult> {
    if (declaredSize > MAX_PREVIEW_BYTES) {
      stream.destroy();
      throw new FilesException(
        'preview_too_large',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }
    await mkdir(this.directory, { recursive: true });
    const temporary = join(this.directory, `preview.${randomUUID()}.tmp`);
    const sink = await open(temporary, 'wx', 0o600);
    let size = 0;
    try {
      for await (const chunk of stream) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > MAX_PREVIEW_BYTES) {
          throw new FilesException(
            'preview_too_large',
            HttpStatus.PAYLOAD_TOO_LARGE,
          );
        }
        await sink.write(bytes);
      }
      await sink.sync();
      await sink.close();
      return await this.verifyTemporary(
        temporary,
        expected,
        width,
        height,
        size,
        variant,
      );
    } catch (error) {
      await sink.close().catch(() => undefined);
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async verifyTemporary(
    temporary: string,
    expected: string,
    announcedWidth: number,
    announcedHeight: number,
    size: number,
    variant: PreviewVariant,
  ): Promise<PreviewResult> {
    const bytes = await readFile(temporary);
    if (bytes.length !== size || size > MAX_PREVIEW_BYTES) {
      throw new FilesException(
        'preview_invalid',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) {
      throw new FilesException(
        'checksum_mismatch',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const dimensions = webpDimensions(bytes);
    const edge = variant === 'thumb' ? 256 : 1280;
    if (
      !dimensions ||
      dimensions.width !== announcedWidth ||
      dimensions.height !== announcedHeight ||
      dimensions.width > edge ||
      dimensions.height > edge
    ) {
      throw new FilesException(
        'preview_invalid',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return {
      sha256: actual,
      size,
      width: dimensions.width,
      height: dimensions.height,
      temporary,
    };
  }

  private requestRemote(
    file: FileRecord,
    variant: PreviewVariant,
  ): Promise<PreviewResult> {
    const requestId = randomUUID();
    const temporary = join(this.directory, `preview.${requestId}.tmp`);
    return new Promise<PreviewResult>((resolve, reject) => {
      const finish = (error: Error | null, result?: PreviewResult) => {
        const pending = this.pending.get(requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(requestId);
        pending.body?.destroy(error ?? undefined);
        void pending.sink?.close().catch(() => undefined);
        if (error) {
          void rm(temporary, { force: true }).finally(() => reject(error));
        } else resolve(result!);
      };
      const timer = setTimeout(() => {
        const error = new FilesException(
          'preview_timeout',
          HttpStatus.GATEWAY_TIMEOUT,
        );
        const pending = this.pending.get(requestId);
        pending?.body?.destroy(error);
        void pending?.sink?.close().catch(() => undefined);
        finish(error);
      }, this.previewTimeoutMs);
      timer.unref();
      this.pending.set(requestId, {
        deviceId: file.deviceId,
        temporary,
        receiving: false,
        timer,
        resolve: (value) => finish(null, value),
        reject: (error) => finish(error),
      });
      this.pendingVariants.set(requestId, variant);
      void this.remote!.preview(file.deviceId, {
        requestId,
        fileId: file.uid,
        spaceId: file.spaceId,
        path: file.path,
        variant,
        size: file.size,
        modifiedAt: file.modifiedAt,
      }).catch((error: unknown) =>
        finish(error instanceof Error ? error : new Error(String(error))),
      );
    }).finally(() => this.pendingVariants.delete(requestId));
  }

  private readonly pendingVariants = new Map<string, PreviewVariant>();

  private pendingVariant(requestId: string): PreviewVariant {
    return this.pendingVariants.get(requestId) ?? 'thumb';
  }

  private acquire(deviceId: string, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError());
    const current = this.busy.get(deviceId) ?? 0;
    if (current < this.maxGenerationsPerDevice) {
      this.busy.set(deviceId, current + 1);
      return Promise.resolve(() => this.release(deviceId));
    }
    const queue = this.queues.get(deviceId) ?? [];
    if (queue.length >= this.maxQueuedPerDevice) {
      return Promise.reject(new PreviewBusyException());
    }
    return new Promise((resolve, reject) => {
      const waiter: QueueWaiter = { resolve, reject, signal };
      if (signal) {
        waiter.aborted = () => {
          const currentQueue = this.queues.get(deviceId) ?? [];
          const index = currentQueue.indexOf(waiter);
          if (index >= 0) currentQueue.splice(index, 1);
          if (currentQueue.length === 0) this.queues.delete(deviceId);
          reject(abortError());
        };
        signal.addEventListener('abort', waiter.aborted, { once: true });
      }
      queue.push(waiter);
      this.queues.set(deviceId, queue);
    });
  }

  private release(deviceId: string): void {
    const queue = this.queues.get(deviceId);
    const next = queue?.shift();
    if (next) {
      if (next.signal && next.aborted) {
        next.signal.removeEventListener('abort', next.aborted);
      }
      if (queue?.length === 0) this.queues.delete(deviceId);
      next.resolve(() => this.release(deviceId));
      return;
    }
    const left = (this.busy.get(deviceId) ?? 1) - 1;
    if (left <= 0) this.busy.delete(deviceId);
    else this.busy.set(deviceId, left);
  }

  private async waitFor(
    fetching: FetchingPreview,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) throw abortError();
    fetching.waiters++;
    let aborted: (() => void) | undefined;
    try {
      if (!signal) return await fetching.work;
      await Promise.race([
        fetching.work,
        new Promise<never>((_resolve, reject) => {
          aborted = () => reject(abortError());
          signal.addEventListener('abort', aborted, { once: true });
        }),
      ]);
    } finally {
      if (signal && aborted) signal.removeEventListener('abort', aborted);
      fetching.waiters--;
      if (fetching.waiters === 0 && signal?.aborted) fetching.abort.abort();
    }
  }

  private rememberFailure(key: string, code: string): void {
    this.failures.delete(key);
    this.failures.set(key, code);
    while (this.failures.size > MAX_REMEMBERED_FAILURES) {
      this.failures.delete(this.failures.keys().next().value as string);
    }
  }

  private row(versionId: number, variant: PreviewVariant) {
    return (
      this.database
        .select({
          id: filePreviews.id,
          objectKey: filePreviews.objectKey,
          sizeBytes: filePreviews.sizeBytes,
          checksum: filePreviews.checksum,
        })
        .from(filePreviews)
        .where(
          and(
            eq(filePreviews.versionId, versionId),
            eq(filePreviews.variant, variant),
            eq(filePreviews.format, 'webp'),
          ),
        )
        .get() ?? null
    );
  }

  private async valid(
    objectKey: string,
    size: number,
    checksum: string,
  ): Promise<boolean> {
    const path = join(this.directory, objectKey);
    if ((await stat(path).catch(() => null))?.size !== size) return false;
    const hash = createHash('sha256');
    try {
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      return hash.digest('hex') === checksum;
    } catch {
      return false;
    }
  }

  private deleteRow(id: number, objectKey: string): void {
    this.database.delete(filePreviews).where(eq(filePreviews.id, id)).run();
    void rm(join(this.directory, objectKey), { force: true }).catch(
      (error: unknown) => this.logger.warn(String(error)),
    );
  }

  private async evict(protectedKey: string): Promise<void> {
    let used = Number(
      this.database
        .select({
          value: sql<
            number | bigint
          >`coalesce(sum(${filePreviews.sizeBytes}), 0)`,
        })
        .from(filePreviews)
        .get()?.value ?? 0,
    );
    if (used <= this.previewCacheBytes) return;
    for (const row of this.database
      .select({
        id: filePreviews.id,
        key: filePreviews.objectKey,
        size: filePreviews.sizeBytes,
      })
      .from(filePreviews)
      .orderBy(asc(filePreviews.generatedAt), asc(filePreviews.id))
      .all()) {
      if (used <= this.previewCacheBytes) break;
      if (row.key === protectedKey) continue;
      this.deleteRow(row.id, row.key);
      used -= row.size;
    }
  }

  private async recover(): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const rows = this.database
      .select({ id: filePreviews.id, key: filePreviews.objectKey })
      .from(filePreviews)
      .all();
    const active = new Set(rows.map((row) => row.key));
    for (const name of await readdir(this.directory).catch(
      () => [] as string[],
    )) {
      if (TEMP.test(name) || (OBJECT.test(name) && !active.has(name))) {
        await rm(join(this.directory, name), { force: true });
      }
    }
    for (const row of rows) {
      if (!(await stat(join(this.directory, row.key)).catch(() => null))) {
        this.database
          .delete(filePreviews)
          .where(eq(filePreviews.id, row.id))
          .run();
      }
    }
    await this.evict('');
  }

  private find(uid: string): FileRecord | null {
    return (
      this.database
        .select({
          uid: files.uid,
          versionId: fileVersions.id,
          versionUid: fileVersions.uid,
          path: fileLocations.relativePath,
          spaceId: storageLocations.locationKey,
          deviceId: storageVolumes.deviceId,
          deviceKind: devices.kind,
          size: fileVersions.sizeBytes,
          modifiedAt: files.modifiedAt,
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

  private failure(code: string): FilesException {
    const status =
      code === 'not_an_image'
        ? HttpStatus.UNSUPPORTED_MEDIA_TYPE
        : code === 'preview_timeout'
          ? HttpStatus.GATEWAY_TIMEOUT
          : code === 'preview_busy'
            ? HttpStatus.SERVICE_UNAVAILABLE
            : HttpStatus.PAYLOAD_TOO_LARGE;
    return new FilesException(code, status);
  }
}

function webpDimensions(
  bytes: Buffer,
): { width: number; height: number } | null {
  if (
    bytes.length < 20 ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length ||
    bytes.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return null;
  }

  let offset = 12;
  let canvas: { width: number; height: number } | null = null;
  let image: { width: number; height: number } | null = null;
  let hasImage = false;

  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) return null;
    const kind = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    const paddedEnd = end + (size & 1);
    if (end > bytes.length || paddedEnd > bytes.length) return null;

    if (kind === 'VP8X') {
      if (size < 10) return null;
      canvas = {
        width: 1 + bytes.readUIntLE(start + 4, 3),
        height: 1 + bytes.readUIntLE(start + 7, 3),
      };
    } else if (kind === 'VP8 ' || kind === 'VP8L') {
      const dimensions = imageChunkDimensions(bytes, kind, start, size);
      if (!dimensions) return null;
      image ??= dimensions;
      hasImage = true;
    } else if (kind === 'ANMF') {
      if (size < 16 || !animatedFrameHasImage(bytes, start + 16, end)) {
        return null;
      }
      hasImage = true;
    }

    offset = paddedEnd;
  }

  if (offset !== bytes.length || !hasImage) return null;
  return canvas ?? image;
}

function imageChunkDimensions(
  bytes: Buffer,
  kind: 'VP8 ' | 'VP8L',
  start: number,
  size: number,
): { width: number; height: number } | null {
  if (kind === 'VP8L') {
    if (size <= 5 || bytes[start] !== 0x2f) return null;
    const bits = bytes.readUInt32LE(start + 1);
    return {
      width: 1 + (bits & 0x3fff),
      height: 1 + ((bits >>> 14) & 0x3fff),
    };
  }
  if (
    size <= 10 ||
    bytes[start + 3] !== 0x9d ||
    bytes[start + 4] !== 0x01 ||
    bytes[start + 5] !== 0x2a
  ) {
    return null;
  }
  return {
    width: bytes.readUInt16LE(start + 6) & 0x3fff,
    height: bytes.readUInt16LE(start + 8) & 0x3fff,
  };
}

function animatedFrameHasImage(
  bytes: Buffer,
  start: number,
  frameEnd: number,
): boolean {
  let offset = start;
  let found = false;
  while (offset < frameEnd) {
    if (offset + 8 > frameEnd) return false;
    const kind = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const data = offset + 8;
    const end = data + size;
    const paddedEnd = end + (size & 1);
    if (end > frameEnd || paddedEnd > frameEnd) return false;
    if (kind === 'VP8 ' || kind === 'VP8L') {
      if (!imageChunkDimensions(bytes, kind, data, size)) return false;
      found = true;
    }
    offset = paddedEnd;
  }
  return offset === frameEnd && found;
}

function abortError(): FilesException {
  return new FilesException(
    'preview_cancelled',
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

function problemCode(error: unknown): string {
  return error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : '';
}
