import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import type { Database } from '../../db/database';
import {
  cacheEntries,
  deviceEndpoints,
  devices,
  fileChanges,
  fileLocations,
  filePreviews,
  files,
  fileVersions,
  pinnedFiles,
  storageLocations,
  storageVolumes,
  syncConflicts,
} from '../../db/schema';
import {
  isIndexPath,
  type IndexChange,
  type IndexDelta,
  type IndexedFile,
} from '../control/control.protocol';
import { ROOT_DEVICE_KIND } from '../devices/devices.schema';
import { DeliveriesService } from '../deliveries/deliveries.service';
import { MemberSpacesStore } from '../deliveries/member-spaces.store';
import {
  SpaceAgentClient,
  type FileAgentOperation,
  type FileAgentResult,
} from '../deliveries/space-agent.client';
import { EventsService } from '../events/events.service';
import type { Caller } from '../network/caller.service';
import { MachineNameService } from '../network/tailscale/machine-name.service';
import { SetupService } from '../setup/setup.service';
import { cleanFileName, kindOfFile } from '../uploads/file-name';
import { SpacesService } from '../spaces/spaces.service';

const VOLUME_KEY = 'spaces';
const RESET_INDEX_CODES = new Set([
  'index_full_required',
  'index_gap',
  'index_full_in_progress',
]);
const SCAN_INTERVAL_MS = 60_000;
const FULL_RESCAN_MS = 15 * 60_000;
/** Leaves room for the envelope under the control channel's 256 KB limit. */
const MAX_DELTA_BYTES = 128 * 1024;

export type FileState = 'live' | 'cached' | 'preview' | 'unavailable';

interface Connectivity {
  isConnected(deviceId: string): boolean;
}

export interface RemoteFileOperations extends Connectivity {
  operate?(
    deviceId: string,
    operation: FileAgentOperation & { spaceId: string },
  ): Promise<FileAgentResult>;
}

export interface TrashListItem {
  id: string;
  storageId: string;
  folder: string;
  name: string;
  sizeBytes: number;
  deletedAt: number;
}

interface SnapshotFile {
  sizeBytes: number;
  modifiedAt: number;
}

type IndexTransaction = Pick<
  Database,
  'select' | 'insert' | 'update' | 'delete'
>;

interface PendingDelta {
  deltas: IndexDelta[];
  next: number;
  snapshot: Record<string, SnapshotFile>;
  scannedAt: number;
}

interface LocalSpaceState {
  epoch: string;
  cursor: number;
  confirmed: number;
  lastFullAt: number;
  blockedUntil?: number;
  files: Record<string, SnapshotFile>;
  pending?: PendingDelta;
}

interface LocalState {
  version: 1;
  spaces: Record<string, LocalSpaceState>;
}

interface RootCursor {
  epoch: string;
  cursor: number;
  fullPaths?: string[];
}

interface CursorState {
  version: 1;
  spaces: Record<string, RootCursor>;
}

export interface FileListItem {
  id: string;
  version: string;
  storageId: string;
  folder: string;
  name: string;
  extension: string | null;
  kind: string;
  mimeType: string | null;
  sizeBytes: number;
  uploadedAt: number;
  modifiedAt: number;
  state: FileState;
}

export interface StorageListItem {
  id: string;
  spaceId: string;
  name: string;
  deviceName: string;
  local: boolean;
  state: string;
  allowedKinds: string[];
  quotaBytes: number | null;
  maxFiles: number | null;
  maxFileBytes: number | null;
  availableBytes: number | null;
}

export class FilesException extends HttpException {
  constructor(
    readonly code: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
  ) {
    super({ code, message: code }, status);
  }
}

/**
 * Keeps the Root's file catalogue. A Space agent is the only reader of a
 * Space folder; this service turns its scans into ordered deltas and applies
 * each cursor at most once on the Root.
 */
@Injectable()
export class FilesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FilesService.name);
  private readonly localStatePath: string;
  private readonly cursorStatePath: string;
  private readonly cacheDir: string;
  private readonly previewDir: string;
  private connectivity: RemoteFileOperations | null = null;
  private localState: LocalState | null = null;
  private cursorState: CursorState | null = null;
  private syncing: Promise<void> | null = null;
  private applying: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  private revision = Date.now();

  scanIntervalMs = SCAN_INTERVAL_MS;
  fullRescanMs = FULL_RESCAN_MS;
  maxIndexedFiles = 500_000;

  constructor(
    @InjectDrizzle() private readonly database: Database,
    @Inject(RUNTIME_PATHS) paths: RuntimePaths,
    private readonly setup: SetupService,
    private readonly spaces: SpacesService,
    private readonly memberSpaces: MemberSpacesStore,
    private readonly events: EventsService,
    deliveries: DeliveriesService,
    private readonly machineNames?: MachineNameService,
  ) {
    this.localStatePath = join(paths.dataDir, 'file-index-local.json');
    this.cursorStatePath = join(paths.dataDir, 'file-index-cursors.json');
    this.cacheDir = join(paths.storageRoot ?? paths.dataDir, 'cache');
    this.previewDir = join(paths.storageRoot ?? paths.dataDir, 'previews');
    deliveries.attachIndex(this);
    deliveries.onDelivered((deviceId) => {
      if (
        this.setup.getState().role === 'root' &&
        deviceId === this.ensureRootDevice(Date.now())
      ) {
        void this.syncRoot().catch(() => undefined);
      }
    });
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.setup.getState().role === 'root') {
        void this.syncRoot().catch((error: unknown) =>
          this.logger.warn(errorText(error)),
        );
      }
    }, this.scanIntervalMs);
    this.timer.unref();

    if (this.setup.getState().role === 'root') {
      void this.syncRoot().catch(() => undefined);
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  attachConnectivity(connectivity: RemoteFileOperations): void {
    this.connectivity = connectivity;
  }

  storagesChanged(): void {
    this.changed();
  }

  connectionChanged(): void {
    this.changed();
  }

  getRevision(caller: Caller): { revision: number } {
    this.guard(caller);
    return { revision: this.revision };
  }

  private changed(): void {
    this.revision = Math.max(this.revision + 1, Date.now());
    this.events.publish({ type: 'files.changed' });
  }

  /** Scans this computer and sends each ordered delta through `send`. */
  syncLocal(
    send: (delta: IndexDelta) => Promise<{ cursor: number }>,
    now: number = Date.now(),
  ): Promise<void> {
    this.syncing ??= this.runLocalSync(send, now).finally(() => {
      this.syncing = null;
    });

    return this.syncing;
  }

  /** The Root indexes its own Spaces through exactly the same delta path. */
  async syncRoot(now: number = Date.now()): Promise<void> {
    const rootId = this.ensureRootDevice(now);

    await this.syncLocal((delta) => this.applyDelta(rootId, delta, now), now);
  }

  /** Applies a member's next delta and returns the durable confirmed cursor. */
  applyDelta(
    deviceId: string,
    delta: IndexDelta,
    now: number = Date.now(),
  ): Promise<{ cursor: number }> {
    const work = this.applying.then(() =>
      this.applyDeltaNow(deviceId, delta, now),
    );

    this.applying = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  }

  private async applyDeltaNow(
    deviceId: string,
    delta: IndexDelta,
    now: number,
  ): Promise<{ cursor: number }> {
    if (!this.spaceBelongsTo(deviceId, delta.spaceId)) {
      throw new FilesException('space_not_found', HttpStatus.NOT_FOUND);
    }

    const cursors = await this.readCursors();
    const key = `${deviceId}:${delta.spaceId}`;
    const previous = cursors.spaces[key];
    const complete = delta.complete !== false;

    if (previous?.epoch === delta.epoch && delta.cursor <= previous.cursor) {
      return { cursor: previous.cursor };
    }
    if (
      previous?.epoch === delta.epoch &&
      delta.cursor !== previous.cursor + 1
    ) {
      throw new FilesException('index_gap', HttpStatus.CONFLICT);
    }
    if ((!previous || previous.epoch !== delta.epoch) && !delta.full) {
      throw new FilesException('index_full_required', HttpStatus.CONFLICT);
    }
    if (previous?.fullPaths && !delta.full) {
      throw new FilesException('index_full_in_progress', HttpStatus.CONFLICT);
    }

    const space = await this.describeSpace(deviceId, delta.spaceId);
    const locationId = this.ensureLocation(
      deviceId,
      space.name,
      space.id,
      space.maxBytes,
    );
    const seen = new Set<string>(
      delta.full && previous?.epoch === delta.epoch
        ? (previous.fullPaths ?? [])
        : [],
    );
    let changed = false;

    const projected = new Set(
      this.database
        .select({ path: fileLocations.relativePath })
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
        .where(and(eq(files.locationId, locationId), isNull(files.deletedAt)))
        .all()
        .map((entry) => entry.path),
    );

    for (const change of delta.changes) {
      if (change.kind === 'upsert') projected.add(change.file.path);
      else projected.delete(change.path);
    }
    if (delta.full && complete) {
      projected.clear();
      for (const path of seen) projected.add(path);
      for (const change of delta.changes) {
        if (change.kind === 'upsert') projected.add(change.file.path);
      }
    }
    if (projected.size > this.maxIndexedFiles) {
      throw new FilesException('index_limit_exceeded', HttpStatus.CONFLICT);
    }

    this.database.transaction((transaction) => {
      for (const change of delta.changes) {
        if (change.kind === 'upsert') {
          seen.add(change.file.path);
          changed =
            this.upsert(
              transaction,
              locationId,
              deviceId,
              delta.spaceId,
              change.file,
              now,
            ) || changed;
        } else {
          changed =
            this.remove(
              transaction,
              deviceId,
              delta.spaceId,
              change.path,
              now,
            ) || changed;
        }
      }

      if (delta.full && complete) {
        const active = transaction
          .select({ uid: files.uid, path: fileLocations.relativePath })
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
          .where(and(eq(files.locationId, locationId), isNull(files.deletedAt)))
          .all();

        for (const entry of active) {
          if (!seen.has(entry.path)) {
            changed = this.removeByUid(transaction, entry.uid, now) || changed;
          }
        }
      }
    });

    cursors.spaces[key] = {
      epoch: delta.epoch,
      cursor: delta.cursor,
      ...(delta.full && !complete ? { fullPaths: [...seen] } : {}),
    };
    await this.writeJson(this.cursorStatePath, cursors);
    this.cursorState = cursors;

    if (changed) this.changed();

    return { cursor: delta.cursor };
  }

  async list(
    caller: Caller,
    input: { spaceId?: string; page: number; pageSize: number },
  ): Promise<{
    items: FileListItem[];
    page: number;
    pageSize: number;
    total: number;
  }> {
    this.guard(caller);
    const storage = await this.listStorages(caller);
    const selected = storage.filter(
      (entry) => !input.spaceId || entry.spaceId === input.spaceId,
    );
    const allowed = new Map(selected.map((entry) => [entry.id, entry]));
    const locationIds = [...allowed.keys()];

    if (locationIds.length === 0) {
      return {
        items: [],
        page: input.page,
        pageSize: input.pageSize,
        total: 0,
      };
    }

    const where = and(
      isNull(files.deletedAt),
      inArray(files.locationId, locationIds),
    );
    const total = Number(
      this.database
        .select({ count: sql<number | bigint>`count(*)` })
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
        .where(where)
        .get()?.count ?? 0,
    );
    const start = (input.page - 1) * input.pageSize;
    const rows = this.database
      .select({
        uid: files.uid,
        locationId: files.locationId,
        name: files.name,
        kind: files.kind,
        extension: files.extension,
        modifiedAt: files.modifiedAt,
        createdAt: fileVersions.createdAt,
        versionId: fileVersions.id,
        versionUid: fileVersions.uid,
        sizeBytes: fileVersions.sizeBytes,
        mimeType: fileVersions.mimeType,
        path: fileLocations.relativePath,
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
      .where(where)
      .orderBy(desc(files.modifiedAt), asc(files.id))
      .limit(input.pageSize)
      .offset(start)
      .all();
    const cachedByVersion =
      rows.length === 0
        ? new Map<number, number>()
        : new Map(
            this.database
              .select({
                versionId: cacheEntries.versionId,
                bytes: sql<
                  number | bigint
                >`coalesce(sum(${cacheEntries.sizeBytes}), 0)`,
              })
              .from(cacheEntries)
              .where(
                and(
                  inArray(
                    cacheEntries.versionId,
                    rows.map((row) => row.versionId),
                  ),
                  isNull(cacheEntries.invalidatedAt),
                ),
              )
              .groupBy(cacheEntries.versionId)
              .all()
              .map((entry) => [entry.versionId, Number(entry.bytes)]),
          );
    const previewedVersions =
      rows.length === 0
        ? new Set<number>()
        : new Set(
            this.database
              .select({ versionId: filePreviews.versionId })
              .from(filePreviews)
              .where(
                and(
                  inArray(
                    filePreviews.versionId,
                    rows.map((row) => row.versionId),
                  ),
                  eq(filePreviews.variant, 'thumb'),
                ),
              )
              .all()
              .map((entry) => entry.versionId),
          );

    return {
      items: rows.map((row) => {
        const storageItem = allowed.get(row.locationId)!;
        const slash = row.path.lastIndexOf('/');

        return {
          id: row.uid,
          version: row.versionUid,
          storageId: row.locationId,
          folder: slash < 0 ? '' : row.path.slice(0, slash),
          name: row.name,
          extension: row.extension,
          kind: row.kind,
          mimeType: row.mimeType,
          sizeBytes: row.sizeBytes,
          uploadedAt: row.createdAt,
          modifiedAt: row.modifiedAt,
          state: this.fileState(
            storageItem,
            row.sizeBytes,
            cachedByVersion.get(row.versionId) ?? 0,
            previewedVersions.has(row.versionId),
          ),
        };
      }),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async moveFile(
    id: string,
    input: { name?: string; folder?: string },
    caller: Caller,
  ): Promise<FileListItem> {
    this.guard(caller);
    const record = this.findOperationFile(id, false);
    const slash = record.path.lastIndexOf('/');
    const currentFolder = slash < 0 ? '' : record.path.slice(0, slash);
    const name =
      input.name === undefined ? record.name : cleanFileName(input.name);
    if (!name || name.startsWith('.cubik-'))
      throw new FilesException('filename_invalid');
    const folder = input.folder === undefined ? currentFolder : input.folder;
    if (folder !== '' && !isIndexPath(folder))
      throw new FilesException('path_invalid');
    const result = await this.runOperation(record, {
      action: 'move',
      path: record.path,
      folder,
      name,
    });

    const targetUid = pathUid(record.deviceId, record.spaceId, result.path);
    this.database.transaction((transaction) => {
      this.freeUid(transaction, targetUid, record.fileId, Date.now());
      const fileId = this.rekeyFile(
        transaction,
        record.fileId,
        targetUid,
        Date.now(),
      );
      transaction
        .update(files)
        .set({
          name: basename(result.path),
          nameKey: result.path.normalize('NFC').toLowerCase(),
          searchName: basename(result.path)
            .normalize('NFD')
            .replace(/\p{Diacritic}/gu, '')
            .toLowerCase(),
          extension: extensionOf(basename(result.path)),
          kind: kindOfFile(basename(result.path)),
          modifiedAt: result.modifiedAt,
        })
        .where(eq(files.id, fileId))
        .run();
      transaction
        .update(fileLocations)
        .set({
          relativePath: result.path,
          pathKey: result.path.normalize('NFC').toLowerCase(),
          verifiedAt: Date.now(),
        })
        .where(eq(fileLocations.id, record.fileLocationId))
        .run();
    });
    this.changed();
    return (await this.list(caller, { page: 1, pageSize: 200 })).items.find(
      (file) => file.id === targetUid,
    )!;
  }

  async trashFile(
    id: string,
    caller: Caller,
    now: number = Date.now(),
  ): Promise<void> {
    this.guard(caller);
    const record = this.findOperationFile(id, false);
    const key = randomBytes(32).toString('hex');
    await this.runOperation(record, {
      action: 'trash',
      path: record.path,
      key,
      deletedAt: now,
    });
    const cachedObjects = this.database
      .select({ key: cacheEntries.objectKey })
      .from(cacheEntries)
      .innerJoin(fileVersions, eq(fileVersions.id, cacheEntries.versionId))
      .where(eq(fileVersions.fileId, record.fileId))
      .all();
    this.database.transaction((transaction) => {
      this.removeByUid(transaction, id, now);
      this.rekeyFile(transaction, record.fileId, `trash:${key}`, now);
    });
    await Promise.all(
      cachedObjects.map(({ key }) =>
        rm(join(this.cacheDir, key), { force: true }),
      ),
    );
    this.changed();
  }

  async listTrash(caller: Caller): Promise<TrashListItem[]> {
    this.guard(caller);
    const allowed = new Set(
      (await this.listStorages(caller)).map((item) => item.id),
    );
    return this.database
      .select({
        id: files.uid,
        storageId: files.locationId,
        name: files.name,
        deletedAt: files.deletedAt,
        sizeBytes: fileVersions.sizeBytes,
        path: fileLocations.relativePath,
      })
      .from(files)
      .innerJoin(
        fileVersions,
        and(
          eq(fileVersions.fileId, files.id),
          eq(fileVersions.isCurrent, true),
        ),
      )
      .innerJoin(fileLocations, eq(fileLocations.versionId, fileVersions.id))
      .where(
        and(
          sql`${files.deletedAt} IS NOT NULL`,
          sql`${files.uid} LIKE 'trash:%'`,
        ),
      )
      .orderBy(desc(files.deletedAt))
      .all()
      .filter((row) => allowed.has(row.storageId))
      .map((row) => {
        const slash = row.path.lastIndexOf('/');
        return {
          id: row.id,
          storageId: row.storageId,
          folder: slash < 0 ? '' : row.path.slice(0, slash),
          name: row.name,
          sizeBytes: row.sizeBytes,
          deletedAt: row.deletedAt!,
        };
      });
  }

  async restoreFile(id: string, caller: Caller): Promise<FileListItem> {
    this.guard(caller);
    const record = this.findOperationFile(id, true);
    const key = trashKeyFromUid(id);
    const result = await this.runOperation(record, {
      action: 'restore',
      key,
    });
    const targetUid = pathUid(record.deviceId, record.spaceId, result.path);
    this.database.transaction((transaction) => {
      this.freeUid(transaction, targetUid, record.fileId, Date.now());
      const fileId = this.rekeyFile(
        transaction,
        record.fileId,
        targetUid,
        Date.now(),
      );
      transaction
        .update(files)
        .set({
          name: basename(result.path),
          nameKey: result.path.normalize('NFC').toLowerCase(),
          searchName: basename(result.path)
            .normalize('NFD')
            .replace(/\p{Diacritic}/gu, '')
            .toLowerCase(),
          extension: extensionOf(basename(result.path)),
          kind: kindOfFile(basename(result.path)),
          modifiedAt: result.modifiedAt,
          deletedAt: null,
        })
        .where(eq(files.id, fileId))
        .run();
      transaction
        .update(fileLocations)
        .set({
          relativePath: result.path,
          pathKey: result.path.normalize('NFC').toLowerCase(),
          verifiedAt: Date.now(),
          removedAt: null,
        })
        .where(eq(fileLocations.id, record.fileLocationId))
        .run();
    });
    this.changed();
    return (await this.list(caller, { page: 1, pageSize: 200 })).items.find(
      (file) => file.id === targetUid,
    )!;
  }

  private findOperationFile(uid: string, deleted: boolean) {
    const row = this.database
      .select({
        fileId: files.id,
        name: files.name,
        path: fileLocations.relativePath,
        fileLocationId: fileLocations.id,
        locationId: storageLocations.id,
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
      .innerJoin(fileLocations, eq(fileLocations.versionId, fileVersions.id))
      .innerJoin(storageLocations, eq(storageLocations.id, files.locationId))
      .innerJoin(
        storageVolumes,
        eq(storageVolumes.id, storageLocations.volumeId),
      )
      .innerJoin(devices, eq(devices.id, storageVolumes.deviceId))
      .where(
        and(
          eq(files.uid, uid),
          deleted
            ? sql`${files.deletedAt} IS NOT NULL`
            : isNull(files.deletedAt),
          deleted
            ? sql`${fileLocations.removedAt} IS NOT NULL`
            : isNull(fileLocations.removedAt),
        ),
      )
      .get();
    if (!row)
      throw new FilesException(
        deleted ? 'trash_not_found' : 'file_not_found',
        HttpStatus.NOT_FOUND,
      );
    return row;
  }

  private freeUid(
    transaction: IndexTransaction,
    uid: string,
    exceptFileId: number,
    now: number,
  ): void {
    const occupied = transaction
      .select({ id: files.id, deletedAt: files.deletedAt })
      .from(files)
      .where(eq(files.uid, uid))
      .get();
    if (!occupied || occupied.id === exceptFileId) return;

    if (occupied.deletedAt === null) {
      this.removeByUid(transaction, uid, now);
    }
    this.rekeyFile(transaction, occupied.id, `gone:${randomUUID()}`, now);
  }

  /**
   * Changes an immutable file identity by cloning its row and versions, then
   * moving every reference before deleting the old identities.
   */
  private rekeyFile(
    transaction: IndexTransaction,
    fileId: number,
    uid: string,
    now: number,
  ): number {
    const current = transaction
      .select({
        uid: files.uid,
        locationId: files.locationId,
        parentId: files.parentId,
        kind: files.kind,
        name: files.name,
        nameKey: files.nameKey,
        searchName: files.searchName,
        extension: files.extension,
        modifiedAt: files.modifiedAt,
        deletedAt: files.deletedAt,
      })
      .from(files)
      .where(eq(files.id, fileId))
      .get();
    if (!current)
      throw new FilesException('file_not_found', HttpStatus.NOT_FOUND);
    if (current.uid === uid) return fileId;

    const nextFileId = transaction
      .insert(files)
      .values({
        uid,
        locationId: current.locationId,
        parentId: current.parentId,
        kind: current.kind,
        name: current.name,
        nameKey: current.nameKey,
        searchName: current.searchName,
        extension: current.extension,
        modifiedAt: current.modifiedAt,
        // Avoid the live-name unique index until the old row is gone.
        deletedAt: current.deletedAt ?? now,
      })
      .returning({ id: files.id })
      .get().id;
    const versions = transaction
      .select({
        id: fileVersions.id,
        uid: fileVersions.uid,
        versionNumber: fileVersions.versionNumber,
        isCurrent: fileVersions.isCurrent,
        sizeBytes: fileVersions.sizeBytes,
        mimeType: fileVersions.mimeType,
        checksumAlgorithm: fileVersions.checksumAlgorithm,
        checksum: fileVersions.checksum,
        createdAt: fileVersions.createdAt,
      })
      .from(fileVersions)
      .where(eq(fileVersions.fileId, fileId))
      .all();

    for (const version of versions) {
      const suffix = version.uid.startsWith(`${current.uid}:`)
        ? version.uid.slice(current.uid.length)
        : `:${version.versionNumber}:${version.createdAt}:${version.sizeBytes}`;
      const nextVersionId = transaction
        .insert(fileVersions)
        .values({
          uid: `${uid}${suffix}`,
          fileId: nextFileId,
          versionNumber: version.versionNumber,
          isCurrent: version.isCurrent,
          sizeBytes: version.sizeBytes,
          mimeType: version.mimeType,
          checksumAlgorithm: version.checksumAlgorithm,
          checksum: version.checksum,
          createdAt: version.createdAt,
        })
        .returning({ id: fileVersions.id })
        .get().id;
      transaction
        .update(fileLocations)
        .set({ versionId: nextVersionId })
        .where(eq(fileLocations.versionId, version.id))
        .run();
      transaction
        .update(cacheEntries)
        .set({ versionId: nextVersionId })
        .where(eq(cacheEntries.versionId, version.id))
        .run();
      transaction
        .update(filePreviews)
        .set({ versionId: nextVersionId })
        .where(eq(filePreviews.versionId, version.id))
        .run();
      transaction
        .update(fileChanges)
        .set({ versionId: nextVersionId })
        .where(eq(fileChanges.versionId, version.id))
        .run();
      transaction
        .update(syncConflicts)
        .set({ competingVersionId: nextVersionId })
        .where(eq(syncConflicts.competingVersionId, version.id))
        .run();
    }

    transaction
      .update(pinnedFiles)
      .set({ fileId: nextFileId })
      .where(eq(pinnedFiles.fileId, fileId))
      .run();
    transaction
      .update(files)
      .set({ parentId: nextFileId })
      .where(eq(files.parentId, fileId))
      .run();
    transaction
      .update(fileChanges)
      .set({ fileUid: uid })
      .where(eq(fileChanges.fileUid, current.uid))
      .run();
    transaction
      .delete(fileVersions)
      .where(eq(fileVersions.fileId, fileId))
      .run();
    transaction.delete(files).where(eq(files.id, fileId)).run();
    transaction
      .update(files)
      .set({ deletedAt: current.deletedAt })
      .where(eq(files.id, nextFileId))
      .run();
    return nextFileId;
  }

  private async runOperation(
    record: ReturnType<FilesService['findOperationFile']>,
    operation: FileAgentOperation,
  ): Promise<FileAgentResult> {
    try {
      if (record.deviceKind === ROOT_DEVICE_KIND) {
        return new SpaceAgentClient(
          await this.spaces.getAgent(record.spaceId),
        ).operate(operation);
      }
      if (!this.connectivity?.isConnected(record.deviceId)) {
        throw new FilesException(
          'owner_offline',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      if (!this.connectivity.operate) {
        throw new FilesException('owner_outdated', HttpStatus.CONFLICT);
      }
      return await this.connectivity.operate(record.deviceId, {
        ...operation,
        spaceId: record.spaceId,
      });
    } catch (error) {
      if (error instanceof FilesException) throw error;
      const code = problemCode(error) || 'operation_failed';
      throw new FilesException(
        code,
        code === 'owner_offline'
          ? HttpStatus.SERVICE_UNAVAILABLE
          : code === 'file_not_found' || code === 'trash_not_found'
            ? HttpStatus.NOT_FOUND
            : code === 'name_taken' || code === 'file_changed'
              ? HttpStatus.CONFLICT
              : code === 'move_unsupported'
                ? HttpStatus.NOT_IMPLEMENTED
                : HttpStatus.BAD_REQUEST,
      );
    }
  }

  recordDelivered(
    transaction: IndexTransaction,
    file: {
      deviceId: string;
      locationId: string;
      path: string;
      sizeBytes: number;
      sha256: string;
      now: number;
    },
  ): boolean {
    const spaceId = transaction
      .select({ id: storageLocations.locationKey })
      .from(storageLocations)
      .where(eq(storageLocations.id, file.locationId))
      .get()?.id;

    if (!spaceId) throw new FilesException('space_not_found');
    requireIndexPath(file.path);

    return this.upsert(
      transaction,
      file.locationId,
      file.deviceId,
      spaceId,
      {
        path: file.path,
        sizeBytes: file.sizeBytes,
        modifiedAt: file.now,
      },
      file.now,
      file.sha256,
    );
  }

  deliveryIndexed(): void {
    this.changed();
  }

  async listStorages(caller: Caller): Promise<StorageListItem[]> {
    this.guard(caller);
    const now = Date.now();
    const rootId = this.ensureRootDevice(now);
    const rootName =
      (await this.machineNames
        ?.get()
        .then((machine) => machine.name)
        .catch(() => null)) ?? this.deviceName(rootId);
    const own = await this.spaces.list();
    const remote = this.memberSpaces.all();
    const result: StorageListItem[] = [];

    for (const space of own) {
      const id = this.ensureLocation(
        rootId,
        space.name,
        space.id,
        space.maxBytes,
      );
      result.push({
        id,
        spaceId: space.id,
        name: space.name,
        deviceName: rootName,
        local: true,
        state: space.state,
        allowedKinds: space.allowedKinds,
        quotaBytes: space.maxBytes,
        maxFiles: space.maxFiles,
        maxFileBytes: space.maxFileBytes,
        availableBytes: space.usage?.availableBytes ?? null,
      });
    }

    for (const { deviceId, space } of remote) {
      if (!this.activeDevice(deviceId)) continue;
      const id = this.ensureLocation(
        deviceId,
        space.name,
        space.id,
        space.maxBytes,
      );
      result.push({
        id,
        spaceId: space.id,
        name: space.name,
        deviceName: this.deviceName(deviceId),
        local: false,
        state: space.state,
        allowedKinds: space.allowedKinds,
        quotaBytes: space.maxBytes,
        maxFiles: space.maxFiles,
        maxFileBytes: space.maxFileBytes,
        availableBytes: space.availableBytes,
      });
    }

    return result.sort(
      (left, right) =>
        left.deviceName.localeCompare(right.deviceName) ||
        left.name.localeCompare(right.name),
    );
  }

  /** Bytes currently indexed inside one destination location. */
  indexedBytes(locationId: string): number {
    return Number(
      this.database
        .select({
          bytes: sql<bigint>`coalesce(sum(${fileVersions.sizeBytes}), 0)`,
        })
        .from(files)
        .innerJoin(
          fileVersions,
          and(
            eq(fileVersions.fileId, files.id),
            eq(fileVersions.isCurrent, true),
          ),
        )
        .where(
          and(
            eq(files.locationId, locationId),
            sql`(${files.deletedAt} IS NULL OR ${files.uid} LIKE 'trash:%')`,
          ),
        )
        .get()?.bytes ?? 0,
    );
  }

  private async runLocalSync(
    send: (delta: IndexDelta) => Promise<{ cursor: number }>,
    now: number,
  ): Promise<void> {
    const state = await this.readLocalState();
    const spaces = await this.spaces.list();

    for (const space of spaces) {
      if (space.state !== 'ready') continue;

      const current = state.spaces[space.id] ?? {
        epoch: randomUUID(),
        cursor: 0,
        confirmed: 0,
        lastFullAt: 0,
        files: {},
      };
      state.spaces[space.id] = current;

      for (;;) {
        if (current.blockedUntil !== undefined) {
          if (now < current.blockedUntil) break;
          this.resetLocalSpace(current);
          delete current.blockedUntil;
          await this.saveLocalState(state);
        }

        if (
          current.pending &&
          !(await this.flushPending(state, current, send, now))
        ) {
          break;
        }

        const agent = await this.spaces.getAgent(space.id);
        const scanned = await new SpaceAgentClient(agent).listIndex();
        const snapshot = Object.fromEntries(
          scanned.map((file) => [
            file.path,
            { sizeBytes: file.sizeBytes, modifiedAt: file.modifiedAt },
          ]),
        );
        const full =
          current.confirmed === 0 ||
          now - current.lastFullAt >= this.fullRescanMs;
        const changes = full
          ? scanned.map((file) => ({ kind: 'upsert' as const, file }))
          : diff(current.files, scanned);

        if (changes.length === 0 && !full) break;

        const chunks = chunkChanges(changes);
        const deltas = chunks.map<IndexDelta>((chunk, index) => ({
          spaceId: space.id,
          epoch: current.epoch,
          cursor: current.cursor + index + 1,
          full,
          complete: !full || index === chunks.length - 1,
          changes: chunk,
        }));
        const sentEpoch = current.epoch;

        current.cursor += deltas.length;
        current.pending = {
          deltas,
          next: 0,
          snapshot,
          scannedAt: now,
        };
        await this.saveLocalState(state);
        const flushed = await this.flushPending(state, current, send, now);

        if (!flushed) break;
        // A cursor refusal reset the epoch while flushing this batch.
        if (current.confirmed === 0 && current.epoch !== sentEpoch) continue;
        break;
      }
    }
  }

  private async flushPending(
    state: LocalState,
    current: LocalSpaceState,
    send: (delta: IndexDelta) => Promise<{ cursor: number }>,
    now: number,
  ): Promise<boolean> {
    const pending = current.pending;
    if (!pending) return true;

    while (pending.next < pending.deltas.length) {
      const delta = pending.deltas[pending.next];
      let answer: { cursor: number };

      try {
        answer = await send(delta);
      } catch (error) {
        const code = problemCode(error);

        if (RESET_INDEX_CODES.has(code)) {
          this.resetLocalSpace(current);
          await this.saveLocalState(state);
          return true;
        }
        if (code === 'index_limit_exceeded') {
          delete current.pending;
          current.blockedUntil = now + this.fullRescanMs;
          await this.saveLocalState(state);
          return false;
        }
        throw error;
      }

      if (answer.cursor < delta.cursor) return false;

      current.confirmed = answer.cursor;
      pending.next++;
      await this.saveLocalState(state);
    }

    current.files = pending.snapshot;
    current.lastFullAt = pending.deltas[0]?.full
      ? pending.scannedAt
      : current.lastFullAt;
    delete current.pending;
    await this.saveLocalState(state);
    return true;
  }

  private resetLocalSpace(current: LocalSpaceState): void {
    current.epoch = randomUUID();
    current.cursor = 0;
    current.confirmed = 0;
    current.lastFullAt = 0;
    delete current.pending;
  }

  private upsert(
    transaction: IndexTransaction,
    locationId: string,
    deviceId: string,
    spaceId: string,
    file: IndexedFile,
    now: number,
    checksum?: string,
  ): boolean {
    requireIndexPath(file.path);
    const uid = pathUid(deviceId, spaceId, file.path);
    const findExisting = (where: ReturnType<typeof eq>) =>
      transaction
        .select({
          id: files.id,
          modifiedAt: files.modifiedAt,
          deletedAt: files.deletedAt,
          versionId: fileVersions.id,
          versionNumber: fileVersions.versionNumber,
          sizeBytes: fileVersions.sizeBytes,
          path: fileLocations.relativePath,
        })
        .from(files)
        .leftJoin(
          fileVersions,
          and(
            eq(fileVersions.fileId, files.id),
            eq(fileVersions.isCurrent, true),
          ),
        )
        .leftJoin(
          fileLocations,
          and(
            eq(fileLocations.versionId, fileVersions.id),
            isNull(fileLocations.removedAt),
          ),
        )
        .where(where)
        .get();
    const existing =
      findExisting(eq(files.uid, uid)) ??
      findExisting(
        and(
          eq(files.locationId, locationId),
          eq(fileLocations.pathKey, file.path.normalize('NFC').toLowerCase()),
          isNull(files.deletedAt),
        )!,
      );

    if (
      existing &&
      existing.deletedAt === null &&
      existing.modifiedAt === file.modifiedAt &&
      existing.sizeBytes === file.sizeBytes &&
      existing.path === file.path
    ) {
      return false;
    }

    const name = basename(file.path);
    const extension = extensionOf(name);
    let fileId: number;
    let versionNumber = 1;

    if (existing) {
      fileId = existing.id;
      versionNumber = (existing.versionNumber ?? 0) + 1;
      if (existing.versionId !== null) {
        const oldBlocks = transaction
          .select({ id: cacheEntries.id, key: cacheEntries.objectKey })
          .from(cacheEntries)
          .where(
            and(
              eq(cacheEntries.versionId, existing.versionId),
              isNull(cacheEntries.invalidatedAt),
            ),
          )
          .all();
        for (const block of oldBlocks) {
          transaction
            .update(cacheEntries)
            .set({ invalidatedAt: now })
            .where(eq(cacheEntries.id, block.id))
            .run();
          void rm(join(this.cacheDir, block.key), { force: true }).catch(
            (error: unknown) => this.logger.warn(errorText(error)),
          );
        }
        const oldPreviews = transaction
          .select({ id: filePreviews.id, key: filePreviews.objectKey })
          .from(filePreviews)
          .where(eq(filePreviews.versionId, existing.versionId))
          .all();
        for (const preview of oldPreviews) {
          transaction
            .delete(filePreviews)
            .where(eq(filePreviews.id, preview.id))
            .run();
          void rm(join(this.previewDir, preview.key), { force: true }).catch(
            (error: unknown) => this.logger.warn(errorText(error)),
          );
        }
      }
      transaction
        .update(fileVersions)
        .set({ isCurrent: false })
        .where(eq(fileVersions.fileId, fileId))
        .run();
      if (existing.versionId !== null) {
        transaction
          .update(fileLocations)
          .set({ removedAt: now })
          .where(
            and(
              eq(fileLocations.versionId, existing.versionId),
              isNull(fileLocations.removedAt),
            ),
          )
          .run();
      }
      transaction
        .update(files)
        .set({
          locationId,
          name,
          nameKey: file.path.normalize('NFC').toLowerCase(),
          searchName: name
            .normalize('NFD')
            .replace(/\p{Diacritic}/gu, '')
            .toLowerCase(),
          extension,
          kind: kindOfFile(name),
          modifiedAt: file.modifiedAt,
          deletedAt: null,
        })
        .where(eq(files.id, fileId))
        .run();
    } else {
      fileId = transaction
        .insert(files)
        .values({
          uid,
          locationId,
          parentId: null,
          name,
          nameKey: file.path.normalize('NFC').toLowerCase(),
          searchName: name
            .normalize('NFD')
            .replace(/\p{Diacritic}/gu, '')
            .toLowerCase(),
          extension,
          kind: kindOfFile(name),
          modifiedAt: file.modifiedAt,
        })
        .returning({ id: files.id })
        .get().id;
    }

    const versionId = transaction
      .insert(fileVersions)
      .values({
        uid: `${uid}:${versionNumber}:${file.modifiedAt}:${file.sizeBytes}`,
        fileId,
        versionNumber,
        isCurrent: true,
        sizeBytes: file.sizeBytes,
        mimeType: null,
        checksumAlgorithm: checksum ? 'sha256' : null,
        checksum: checksum ?? null,
        createdAt: now,
      })
      .returning({ id: fileVersions.id })
      .get().id;

    transaction
      .insert(fileLocations)
      .values({
        versionId,
        locationId,
        relativePath: file.path,
        pathKey: file.path.normalize('NFC').toLowerCase(),
        verifiedAt: now,
      })
      .run();

    return true;
  }

  private remove(
    transaction: IndexTransaction,
    deviceId: string,
    spaceId: string,
    path: string,
    now: number,
  ): boolean {
    requireIndexPath(path);
    const uid = pathUid(deviceId, spaceId, path);
    const current = transaction
      .select({ path: fileLocations.relativePath })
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
      .where(eq(files.uid, uid))
      .get();
    if (current && current.path !== path) return false;
    return this.removeByUid(transaction, uid, now);
  }

  private removeByUid(
    transaction: IndexTransaction,
    uid: string,
    now: number,
  ): boolean {
    const entry = transaction
      .select({ id: files.id })
      .from(files)
      .where(and(eq(files.uid, uid), isNull(files.deletedAt)))
      .get();
    if (!entry) return false;

    const blocks = transaction
      .select({ id: cacheEntries.id, key: cacheEntries.objectKey })
      .from(cacheEntries)
      .innerJoin(fileVersions, eq(fileVersions.id, cacheEntries.versionId))
      .where(
        and(
          eq(fileVersions.fileId, entry.id),
          isNull(cacheEntries.invalidatedAt),
        ),
      )
      .all();
    for (const block of blocks) {
      transaction
        .update(cacheEntries)
        .set({ invalidatedAt: now })
        .where(eq(cacheEntries.id, block.id))
        .run();
      void rm(join(this.cacheDir, block.key), { force: true }).catch(
        (error: unknown) => this.logger.warn(errorText(error)),
      );
    }
    const previews = transaction
      .select({ id: filePreviews.id, key: filePreviews.objectKey })
      .from(filePreviews)
      .innerJoin(fileVersions, eq(fileVersions.id, filePreviews.versionId))
      .where(eq(fileVersions.fileId, entry.id))
      .all();
    for (const preview of previews) {
      transaction
        .delete(filePreviews)
        .where(eq(filePreviews.id, preview.id))
        .run();
      void rm(join(this.previewDir, preview.key), { force: true }).catch(
        (error: unknown) => this.logger.warn(errorText(error)),
      );
    }

    transaction
      .update(files)
      .set({ deletedAt: now })
      .where(eq(files.id, entry.id))
      .run();
    transaction
      .update(fileLocations)
      .set({ removedAt: now })
      .where(
        and(
          isNull(fileLocations.removedAt),
          sql`${fileLocations.versionId} IN (SELECT id FROM file_versions WHERE file_id = ${entry.id})`,
        ),
      )
      .run();
    return true;
  }

  private ensureRootDevice(now: number): string {
    const current = this.database
      .select({ id: devices.id })
      .from(devices)
      .where(and(eq(devices.kind, ROOT_DEVICE_KIND), isNull(devices.revokedAt)))
      .get();
    if (current) return current.id;

    const ownerId = this.setup.getOwnerId();
    if (!ownerId) throw new FilesException('not_a_root', HttpStatus.CONFLICT);
    const id = randomUUID();
    this.database
      .insert(devices)
      .values({
        id,
        userId: ownerId,
        kind: ROOT_DEVICE_KIND,
        name: 'Root',
        createdAt: now,
      })
      .run();
    return id;
  }

  private ensureLocation(
    deviceId: string,
    name: string,
    spaceId: string,
    quotaBytes: number | null,
  ): string {
    const volume =
      this.database
        .select({ id: storageVolumes.id })
        .from(storageVolumes)
        .where(
          and(
            eq(storageVolumes.deviceId, deviceId),
            eq(storageVolumes.volumeKey, VOLUME_KEY),
          ),
        )
        .get() ??
      this.database
        .insert(storageVolumes)
        .values({ id: randomUUID(), deviceId, volumeKey: VOLUME_KEY })
        .returning({ id: storageVolumes.id })
        .get();
    const location = this.database
      .select({ id: storageLocations.id })
      .from(storageLocations)
      .where(
        and(
          eq(storageLocations.volumeId, volume.id),
          eq(storageLocations.locationKey, spaceId),
        ),
      )
      .get();

    if (location) {
      this.database
        .update(storageLocations)
        .set({ name, quotaBytes, retiredAt: null })
        .where(eq(storageLocations.id, location.id))
        .run();
      return location.id;
    }

    return this.database
      .insert(storageLocations)
      .values({
        id: randomUUID(),
        volumeId: volume.id,
        locationKey: spaceId,
        name,
        relativeRoot: '.',
        namePolicy: 'preserve',
        quotaBytes,
      })
      .returning({ id: storageLocations.id })
      .get().id;
  }

  private async describeSpace(deviceId: string, spaceId: string) {
    const root = this.database
      .select({ id: devices.id })
      .from(devices)
      .where(and(eq(devices.id, deviceId), eq(devices.kind, ROOT_DEVICE_KIND)))
      .get();
    if (root) {
      const space = (await this.spaces.list()).find(
        (entry) => entry.id === spaceId,
      );
      if (!space)
        throw new FilesException('space_not_found', HttpStatus.NOT_FOUND);
      return space;
    }

    const found = this.memberSpaces
      .find(spaceId)
      .find((entry) => entry.deviceId === deviceId)?.space;
    if (!found)
      throw new FilesException('space_not_found', HttpStatus.NOT_FOUND);
    return found;
  }

  private spaceBelongsTo(deviceId: string, spaceId: string): boolean {
    const root = this.database
      .select({ id: devices.id })
      .from(devices)
      .where(
        and(
          eq(devices.id, deviceId),
          eq(devices.kind, ROOT_DEVICE_KIND),
          isNull(devices.revokedAt),
        ),
      )
      .get();
    return Boolean(
      root ||
      (this.activeDevice(deviceId) &&
        this.memberSpaces
          .find(spaceId)
          .some((entry) => entry.deviceId === deviceId)),
    );
  }

  private guard(caller: Caller): void {
    if (caller.via === 'local') return;
    if (!caller.address)
      throw new FilesException('device_not_registered', HttpStatus.FORBIDDEN);

    const device = this.database
      .select({ id: devices.id })
      .from(deviceEndpoints)
      .innerJoin(devices, eq(devices.id, deviceEndpoints.deviceId))
      .where(
        and(
          eq(deviceEndpoints.address, caller.address),
          isNull(devices.revokedAt),
        ),
      )
      .get();
    if (!device)
      throw new FilesException('device_not_registered', HttpStatus.FORBIDDEN);
  }

  private activeDevice(deviceId: string): boolean {
    return Boolean(
      this.database
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.id, deviceId), isNull(devices.revokedAt)))
        .get(),
    );
  }

  private deviceName(deviceId: string): string {
    return (
      this.database
        .select({ name: devices.name })
        .from(devices)
        .where(eq(devices.id, deviceId))
        .get()?.name ?? 'Equipo'
    );
  }

  private fileState(
    storage: StorageListItem,
    sizeBytes: number,
    cachedBytes: number,
    hasPreview: boolean,
  ): FileState {
    const device = this.database
      .select({ id: devices.id, kind: devices.kind })
      .from(storageVolumes)
      .innerJoin(devices, eq(devices.id, storageVolumes.deviceId))
      .innerJoin(
        storageLocations,
        eq(storageLocations.volumeId, storageVolumes.id),
      )
      .where(eq(storageLocations.id, storage.id))
      .get();
    const connected =
      device?.kind === ROOT_DEVICE_KIND ||
      (device ? this.connectivity?.isConnected(device.id) === true : false);
    if (connected && storage.state === 'ready') return 'live';
    if (cachedBytes === sizeBytes) return 'cached';
    return hasPreview ? 'preview' : 'unavailable';
  }

  private async readLocalState(): Promise<LocalState> {
    if (this.localState) return this.localState;
    this.localState = await readJson<LocalState>(this.localStatePath, {
      version: 1,
      spaces: {},
    });
    return this.localState;
  }

  private async saveLocalState(state: LocalState): Promise<void> {
    await this.writeJson(this.localStatePath, state);
    this.localState = state;
  }

  private async readCursors(): Promise<CursorState> {
    if (this.cursorState) return this.cursorState;
    this.cursorState = await readJson<CursorState>(this.cursorStatePath, {
      version: 1,
      spaces: {},
    });
    return this.cursorState;
  }

  private async writeJson(path: string, content: object): Promise<void> {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(content)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
        flush: true,
        mode: 0o600,
      });
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}

function diff(
  previous: Record<string, SnapshotFile>,
  current: IndexedFile[],
): IndexChange[] {
  const next = new Map(current.map((file) => [file.path, file]));
  const changes: IndexChange[] = [];

  for (const file of current) {
    const before = previous[file.path];
    if (
      !before ||
      before.sizeBytes !== file.sizeBytes ||
      before.modifiedAt !== file.modifiedAt
    ) {
      changes.push({ kind: 'upsert', file });
    }
  }
  for (const path of Object.keys(previous)) {
    if (!next.has(path)) changes.push({ kind: 'delete', path });
  }
  return changes;
}

function requireIndexPath(path: string): void {
  if (!isIndexPath(path)) throw new FilesException('path_invalid');
}

function extensionOf(name: string): string | null {
  const extension = extname(name).slice(1).toLowerCase();
  return extension || null;
}

function problemCode(error: unknown): string {
  return error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : '';
}

function chunkChanges(changes: IndexChange[]): IndexChange[][] {
  if (changes.length === 0) return [[]];

  const chunks: IndexChange[][] = [];
  let chunk: IndexChange[] = [];
  let bytes = 512;

  for (const change of changes) {
    const changeBytes = Buffer.byteLength(JSON.stringify(change)) + 1;

    if (chunk.length > 0 && bytes + changeBytes > MAX_DELTA_BYTES) {
      chunks.push(chunk);
      chunk = [];
      bytes = 512;
    }

    chunk.push(change);
    bytes += changeBytes;
  }

  chunks.push(chunk);
  return chunks;
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pathUid(deviceId: string, spaceId: string, path: string): string {
  return `${deviceId}:${spaceId}:${path}`;
}

function trashKeyFromUid(uid: string): string {
  const match = /^trash:([a-f0-9]{64})$/.exec(uid);
  if (!match) throw new FilesException('trash_not_found', HttpStatus.NOT_FOUND);
  return match[1];
}
