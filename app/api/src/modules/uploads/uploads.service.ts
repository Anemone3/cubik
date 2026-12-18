import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import { FileStore } from '@tus/file-store';
import { EVENTS, Server, type Upload } from '@tus/server';
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, rm, statfs } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import type { Database } from '../../db/database';
import {
  deviceEndpoints,
  devices,
  storageLocations,
  storageReservations,
  storageVolumes,
  transfers,
  uploadSessions,
} from '../../db/schema';
import type { AnnouncedSpace } from '../deliveries/deliveries.schema';
import { enqueueDelivery } from '../deliveries/delivery-jobs';
import { DeliveriesService } from '../deliveries/deliveries.service';
import { MemberSpacesStore } from '../deliveries/member-spaces.store';
import { FilesService } from '../files/files.service';
import { EventsService } from '../events/events.service';
import { ROOT_DEVICE_KIND } from '../devices/devices.schema';
import type { Caller } from '../network/caller.service';
import { SetupService } from '../setup/setup.service';
import { SpacesService } from '../spaces/spaces.service';
import { cleanFileName, kindOfFile } from './file-name';

const PROTOCOL = 'tus';
const VOLUME_KEY = 'spaces';
const HOUR_MS = 3_600_000;
/** How long an upload that stopped may be picked up again. */
const UPLOAD_TTL_MS = 48 * HOUR_MS;
/**
 * A file waiting in the mailbox keeps its room in the Space until it is
 * delivered, however long the destination stays off.
 */
const STAGED_HOLD_MS = 10 * 365 * 24 * HOUR_MS;
const SPACE_ID = /^[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export type UploadProblem =
  | 'not_a_root'
  | 'device_not_registered'
  | 'not_your_upload'
  | 'length_required'
  | 'space_required'
  | 'space_not_found'
  | 'space_ambiguous'
  | 'filename_invalid'
  | 'checksum_invalid'
  | 'file_too_large'
  | 'kind_not_allowed'
  | 'quota_exceeded'
  | 'no_space'
  | 'checksum_mismatch';

/**
 * Where an upload is going: a Space of this Root (`deviceId` is `null`) or of
 * another computer of the cubicle, as it last described it.
 */
interface Destination {
  deviceId: string | null;
  space: Pick<
    AnnouncedSpace,
    'id' | 'name' | 'allowedKinds' | 'maxBytes' | 'maxFileBytes'
  > & { availableBytes: number | null };
}

/** What tus sends back when a hook refuses. The UI words it from `code`. */
interface Refusal {
  status_code: number;
  body: string;
}

function refuse(
  status: number,
  code: UploadProblem,
  message: string = code,
): Refusal {
  return { status_code: status, body: JSON.stringify({ code, message }) };
}

/** The upload a request is about. Ids are made here: 16 bytes in hex. */
function uploadIdOf(url: string | undefined): string | undefined {
  return /^\/uploads\/([a-f0-9]{32})(?:\?.*)?$/.exec(url ?? '')?.[1];
}

function isRefusal(problem: unknown): problem is Refusal {
  return (
    typeof problem === 'object' &&
    problem !== null &&
    'status_code' in problem &&
    typeof problem.status_code === 'number' &&
    'body' in problem &&
    typeof problem.body === 'string'
  );
}

/**
 * Receives files in pieces and leaves them whole in the Root's mailbox, from
 * where they are delivered to their Space.
 *
 * The protocol is tus: an upload that is cut asks how far it got and goes on
 * from there. Whether the file fits is decided when the upload is created,
 * before a single byte of it arrives, and its room in the Space is reserved in
 * the same step, so two uploads at once cannot both take the last of it.
 *
 * Nothing is ever written under a name somebody sent: what is on disk is
 * named by keys made here, inside the Root's own storage.
 */
@Injectable()
export class UploadsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UploadsService.name);
  private readonly uploadsDir: string;
  private readonly mailboxDir: string;
  private readonly tus: Server;
  /** Who is calling, for the hooks: tus hands them the request, not the socket. */
  private readonly calls = new AsyncLocalStorage<{ caller: Caller }>();
  /** Uploads whose last piece arrived and are on their way to the mailbox. */
  private readonly staging = new Map<string, Promise<unknown>>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @InjectDrizzle() private readonly database: Database,
    @Inject(RUNTIME_PATHS) paths: RuntimePaths,
    private readonly setupService: SetupService,
    private readonly spacesService: SpacesService,
    /** The Spaces of the other computers. Without it, only the Root's own. */
    private readonly memberSpaces?: MemberSpacesStore,
    private readonly files?: FilesService,
    @Optional() private readonly events?: EventsService,
    @Optional() private readonly deliveries?: DeliveriesService,
  ) {
    this.uploadsDir = join(paths.storageRoot, 'uploads');
    this.mailboxDir = join(paths.storageRoot, 'mailbox');
    this.tus = new Server({
      path: '/uploads',
      datastore: new FileStore({
        directory: this.uploadsDir,
        expirationPeriodInMilliseconds: UPLOAD_TTL_MS,
      }),
      // Made here and never taken from the sender: it names a file on disk.
      namingFunction: () => randomBytes(16).toString('hex'),
      // Relative to where the upload was created, so it is right both behind
      // the dashboard's `/api` and straight at the Root.
      generateUrl: (_request, { id }) => `uploads/${id}`,
      onIncomingRequest: async (_request, id) => this.checkOwner(id),
      onUploadCreate: async (_request, upload) => {
        await this.admit(upload);
        return {};
      },
      onUploadFinish: (_request, upload) => {
        const staged = this.stage(upload);
        const forget = () => {
          if (this.staging.get(upload.id) === staged) {
            this.staging.delete(upload.id);
          }
        };

        this.staging.set(upload.id, staged);
        staged.then(forget, forget);

        return staged;
      },
    });
    // The sender gave up on it: its room in the Space is free again.
    this.tus.on(EVENTS.POST_TERMINATE, (_request, _response, id) => {
      this.cancel(id, Date.now());
    });
  }

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.cleanUp().catch((error: unknown) =>
        this.logger.warn(
          error instanceof Error ? error.message : String(error),
        ),
      );
    }, HOUR_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * Hands one request of an upload to tus. Only a Root receives files: it is
   * the one with a mailbox.
   */
  async handle(
    request: IncomingMessage,
    response: ServerResponse,
    caller: Caller,
  ): Promise<void> {
    if (!this.setupService.getOwnerId()) {
      const { status_code, body } = refuse(409, 'not_a_root');

      response.writeHead(status_code, { 'content-type': 'application/json' });
      response.end(body);
      return;
    }

    await this.calls.run({ caller }, async () => {
      const id = uploadIdOf(request.url);

      // The last piece is in and the file is on its way to the mailbox. What
      // a HEAD asks is only known when that ends, so it waits for it: asked in
      // between, tus no longer finds the file and the sender would start the
      // upload again. Giving up waits too: it either finds the pieces still
      // there or learns that the file made it.
      if (id && (request.method === 'HEAD' || request.method === 'DELETE')) {
        await this.staging.get(id)?.catch(() => undefined);
      }

      const completed = id ? this.completedSession(id) : undefined;

      if (completed) {
        try {
          this.checkOwner(completed.id);
        } catch (problem) {
          if (!isRefusal(problem)) throw problem;
          response.writeHead(problem.status_code, {
            'content-type': 'application/json',
          });
          response.end(problem.body);
          return;
        }

        if (request.method === 'HEAD') {
          const size = String(completed.expectedSizeBytes);

          response.writeHead(200, {
            'upload-offset': size,
            'upload-length': size,
            'tus-resumable': '1.0.0',
            'cache-control': 'no-store',
            'x-cubik-transfer': completed.transferId,
            'x-cubik-sha256': completed.checksum!,
          });
          response.end();
          return;
        }

        if (request.method === 'PATCH' || request.method === 'DELETE') {
          response.writeHead(409, {
            'content-type': 'application/json',
            'tus-resumable': '1.0.0',
          });
          response.end(
            JSON.stringify({
              code: 'upload_completed',
              message: 'upload_completed',
            }),
          );
          return;
        }
      }

      await this.tus.handle(request, response);
    });
  }

  /**
   * Lets go of the uploads nobody came back for: their pieces are removed and
   * the room they held in their Space is free again. Returns how many.
   */
  async cleanUp(now: number = Date.now()): Promise<number> {
    const abandoned = this.database
      .select({ id: uploadSessions.id })
      .from(uploadSessions)
      .where(
        and(
          isNull(uploadSessions.completedAt),
          isNull(uploadSessions.canceledAt),
          lte(uploadSessions.expiresAt, now),
        ),
      )
      .all();

    for (const { id } of abandoned) {
      await this.removePieces(id);
      this.cancel(id, now);
    }

    return abandoned.length;
  }

  /**
   * Decides whether an upload may start, and holds its room if it may. Throws
   * what tus answers with when it may not. Nothing of the file exists yet.
   */
  private async admit(upload: Upload): Promise<void> {
    const size = upload.size;
    const metadata = upload.metadata ?? {};
    const spaceId = metadata.spaceId ?? '';
    const name = cleanFileName(metadata.filename);
    const checksum = metadata.sha256 ?? null;

    // Without the size there is nothing to check the limits against.
    if (size === undefined) throw refuse(400, 'length_required');
    if (!SPACE_ID.test(spaceId)) throw refuse(400, 'space_required');
    if (name === null) throw refuse(400, 'filename_invalid');
    if (checksum !== null && !SHA256.test(checksum)) {
      throw refuse(400, 'checksum_invalid');
    }

    const destination = await this.findDestination(spaceId);
    const space = destination.space;

    if (space.maxFileBytes !== null && size > space.maxFileBytes) {
      throw refuse(413, 'file_too_large');
    }
    if (
      space.allowedKinds.length > 0 &&
      !space.allowedKinds.includes(kindOfFile(name))
    ) {
      throw refuse(415, 'kind_not_allowed');
    }

    // The file passes through the Root's own disk first.
    const disk = await statfs(this.uploadsDir);

    if (size > disk.bavail * disk.bsize) {
      throw refuse(507, 'no_space', 'The Root has no room to receive it');
    }

    const now = Date.now();
    const caller = this.calls.getStore()?.caller ?? { via: 'local' as const };

    // One step: what is already held is read and the new hold is written
    // together, so two uploads cannot both take the last of the room.
    this.database.transaction((transaction) => {
      const rootId = this.ensureRootDevice(transaction, now);
      const sourceId = this.sourceOf(transaction, caller, rootId);
      const destinationId = destination.deviceId ?? rootId;

      // A computer taken off the cubicle is nobody to deliver to.
      if (
        destination.deviceId !== null &&
        !transaction
          .select({ id: devices.id })
          .from(devices)
          .where(
            and(
              eq(devices.id, destination.deviceId),
              isNull(devices.revokedAt),
            ),
          )
          .get()
      ) {
        throw refuse(404, 'space_not_found');
      }

      const locationId = this.ensureLocation(transaction, destinationId, space);
      // SQLite hands a sum back as a BigInt. Sizes here fit in a number.
      const held = Number(
        transaction
          .select({
            bytes: sql<bigint>`coalesce(sum(${storageReservations.sizeBytes}), 0)`,
          })
          .from(storageReservations)
          .innerJoin(
            transfers,
            eq(transfers.id, storageReservations.transferId),
          )
          .where(
            and(
              eq(transfers.destinationLocationId, locationId),
              isNull(storageReservations.releasedAt),
              gt(storageReservations.expiresAt, now),
            ),
          )
          .get()?.bytes ?? 0,
      );

      const indexed = this.files?.indexedBytes(locationId) ?? 0;

      if (space.maxBytes !== null && indexed + held + size > space.maxBytes) {
        throw refuse(507, 'quota_exceeded');
      }
      if (space.availableBytes !== null && held + size > space.availableBytes) {
        throw refuse(507, 'no_space', 'The disk of the Space has no room');
      }

      const transferId = randomUUID();

      transaction
        .insert(transfers)
        .values({
          id: transferId,
          sourceDeviceId: sourceId,
          destinationDeviceId: destinationId,
          destinationLocationId: locationId,
          destinationRelativePath: name,
          idempotencyKey: upload.id,
          expectedSizeBytes: size,
          // What the sender says it is. Checked against what arrives.
          checksumAlgorithm: checksum ? 'sha256' : null,
          checksum,
          createdAt: now,
        })
        .run();
      transaction
        .insert(storageReservations)
        .values({
          transferId,
          sizeBytes: size,
          createdAt: now,
          expiresAt: now + UPLOAD_TTL_MS,
        })
        .run();
      transaction
        .insert(uploadSessions)
        .values({
          id: upload.id,
          transferId,
          protocol: PROTOCOL,
          idempotencyKey: upload.id,
          committedOffset: 0,
          partialObjectKey: upload.id,
          createdAt: now,
          expiresAt: now + UPLOAD_TTL_MS,
        })
        .run();
    });
  }

  /**
   * The last piece arrived. The file is hashed, compared with what the sender
   * said it was, and moved to the mailbox so that a crash never leaves half
   * of it there.
   */
  private async stage(
    upload: Upload,
  ): Promise<{ headers?: Record<string, string> }> {
    const session = this.findSession(upload.id);

    if (!session || session.completedAt !== null) return {};

    const piece = join(this.uploadsDir, upload.id);
    const sha256 = await hashFile(piece);
    const now = Date.now();

    if (session.checksum !== null && session.checksum !== sha256) {
      await this.removePieces(upload.id);
      this.cancel(upload.id, now);

      // The status tus defines for a body that is not what was announced.
      throw refuse(460, 'checksum_mismatch');
    }

    await moveDurably(piece, join(this.mailboxDir, upload.id));

    this.database.transaction((transaction) => {
      transaction
        .update(transfers)
        .set({
          checksumAlgorithm: 'sha256',
          checksum: sha256,
          stagingObjectKey: upload.id,
          stagedAt: now,
        })
        .where(eq(transfers.id, session.transferId))
        .run();
      transaction
        .update(uploadSessions)
        .set({
          completedAt: now,
          committedOffset: session.expectedSizeBytes,
          partialObjectKey: null,
        })
        .where(eq(uploadSessions.id, upload.id))
        .run();
      transaction
        .update(storageReservations)
        .set({ expiresAt: now + STAGED_HOLD_MS })
        .where(eq(storageReservations.transferId, session.transferId))
        .run();
      // In the same step: a file is never in the mailbox with nobody to
      // deliver it.
      enqueueDelivery(transaction, session.transferId, now);
    });
    if (this.deliveries) this.deliveries.deliveryChanged();
    else this.events?.publish({ type: 'deliveries.changed' });
    // What tus kept about the upload. A concurrent HEAD can use it until the
    // completed session above becomes visible.
    await rm(`${piece}.json`, { force: true });
    this.logger.log(`Upload ${upload.id} is in the mailbox`);

    // So the sender can check that what arrived is what it sent.
    return {
      headers: {
        'x-cubik-transfer': session.transferId,
        'x-cubik-sha256': sha256,
      },
    };
  }

  /**
   * The Space an upload is for: one of this Root's, or one another computer
   * of the cubicle described in its last hello. That computer may be off: the
   * file waits in the mailbox until it comes back.
   */
  private async findDestination(spaceId: string): Promise<Destination> {
    const own = (await this.spacesService.list())
      .filter((candidate) => candidate.id === spaceId)
      .map((space) => ({
        deviceId: null,
        space: {
          ...space,
          availableBytes: space.usage?.availableBytes ?? null,
        },
      }));
    const others = (this.memberSpaces?.find(spaceId) ?? []).map(
      ({ deviceId, space }) => ({ deviceId, space }),
    );
    const found: Destination[] = [...own, ...others];

    if (found.length === 0) throw refuse(404, 'space_not_found');
    // Ids are random, so two computers with the same one is rare, and the
    // file would not know which of them to go to.
    if (found.length > 1) throw refuse(409, 'space_ambiguous');

    return found[0];
  }

  /** An upload is only its sender's to continue, look at or give up. */
  private checkOwner(id: string): void {
    const session = this.findSession(id);
    const caller = this.calls.getStore()?.caller;

    // Not created yet: `admit` decides. Unknown ids are tus's to answer.
    if (!session || !caller) return;

    const callerId = this.database.transaction((transaction) => {
      try {
        return this.sourceOf(
          transaction,
          caller,
          this.ensureRootDevice(transaction, Date.now()),
        );
      } catch {
        return null;
      }
    });

    if (callerId !== session.sourceDeviceId) {
      throw refuse(403, 'not_your_upload');
    }
  }

  /** Ends an upload that will not finish and frees what it held. */
  private cancel(id: string, now: number): void {
    const session = this.findSession(id);

    if (!session || session.completedAt !== null) return;

    this.database.transaction((transaction) => {
      transaction
        .update(uploadSessions)
        .set({ canceledAt: now, partialObjectKey: null })
        .where(
          and(eq(uploadSessions.id, id), isNull(uploadSessions.canceledAt)),
        )
        .run();
      transaction
        .update(transfers)
        .set({ canceledAt: now })
        .where(
          and(
            eq(transfers.id, session.transferId),
            isNull(transfers.canceledAt),
          ),
        )
        .run();
      transaction
        .update(storageReservations)
        .set({ releasedAt: now })
        .where(
          and(
            eq(storageReservations.transferId, session.transferId),
            isNull(storageReservations.releasedAt),
          ),
        )
        .run();
    });
  }

  /** An upload that is whole and in the mailbox, as its sender may ask again. */
  private completedSession(id: string) {
    const session = this.findSession(id);

    if (!session || session.completedAt === null || session.checksum === null) {
      return undefined;
    }

    return { id, ...session };
  }

  private findSession(id: string) {
    return this.database
      .select({
        transferId: uploadSessions.transferId,
        completedAt: uploadSessions.completedAt,
        sourceDeviceId: transfers.sourceDeviceId,
        expectedSizeBytes: transfers.expectedSizeBytes,
        checksum: transfers.checksum,
      })
      .from(uploadSessions)
      .innerJoin(transfers, eq(transfers.id, uploadSessions.transferId))
      .where(eq(uploadSessions.id, id))
      .get();
  }

  /** The pieces of an upload and what tus kept about it. `id` is made here. */
  private async removePieces(id: string): Promise<void> {
    const piece = join(this.uploadsDir, id);

    await rm(piece, { force: true });
    await rm(`${piece}.json`, { force: true });
  }

  /**
   * Which device is sending. At the machine it is the Root itself. Through
   * the private network it is the device Tailscale says it is, and it has to
   * belong to the cubicle.
   */
  private sourceOf(
    transaction: Pick<Database, 'select'>,
    caller: Caller,
    rootId: string,
  ): string {
    if (caller.via === 'local') return rootId;

    const device = caller.address
      ? transaction
          .select({ id: devices.id })
          .from(deviceEndpoints)
          .innerJoin(devices, eq(devices.id, deviceEndpoints.deviceId))
          .where(
            and(
              eq(deviceEndpoints.address, caller.address),
              isNull(devices.revokedAt),
            ),
          )
          .get()
      : undefined;

    if (!device) throw refuse(403, 'device_not_registered');

    return device.id;
  }

  /** The row that stands for this Root among the devices. Made the first time. */
  private ensureRootDevice(
    transaction: Pick<Database, 'select' | 'insert'>,
    now: number,
  ): string {
    const existing = transaction
      .select({ id: devices.id })
      .from(devices)
      .where(and(eq(devices.kind, ROOT_DEVICE_KIND), isNull(devices.revokedAt)))
      .get();

    if (existing) return existing.id;

    const ownerId = this.setupService.getOwnerId();

    if (!ownerId) throw refuse(409, 'not_a_root');

    const id = randomUUID();

    transaction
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

  /**
   * The row that stands for a Space as a place files are kept, under the
   * computer it is on. A Space lives on its container, so the row follows it:
   * made the first time a file is sent there, and brought up to date with its
   * name and its limit.
   */
  private ensureLocation(
    transaction: Pick<Database, 'select' | 'insert' | 'update'>,
    deviceId: string,
    space: Destination['space'],
  ): string {
    const volume =
      transaction
        .select({ id: storageVolumes.id })
        .from(storageVolumes)
        .where(
          and(
            eq(storageVolumes.deviceId, deviceId),
            eq(storageVolumes.volumeKey, VOLUME_KEY),
          ),
        )
        .get() ??
      transaction
        .insert(storageVolumes)
        .values({ id: randomUUID(), deviceId, volumeKey: VOLUME_KEY })
        .returning({ id: storageVolumes.id })
        .get();
    const location = transaction
      .select({ id: storageLocations.id })
      .from(storageLocations)
      .where(
        and(
          eq(storageLocations.volumeId, volume.id),
          eq(storageLocations.locationKey, space.id),
        ),
      )
      .get();

    if (location) {
      transaction
        .update(storageLocations)
        .set({ name: space.name, quotaBytes: space.maxBytes })
        .where(eq(storageLocations.id, location.id))
        .run();

      return location.id;
    }

    return transaction
      .insert(storageLocations)
      .values({
        id: randomUUID(),
        volumeId: volume.id,
        locationKey: space.id,
        name: space.name,
        // The folder of the Space is its root, and names are kept as given.
        relativeRoot: '.',
        namePolicy: 'preserve',
        quotaBytes: space.maxBytes,
      })
      .returning({ id: storageLocations.id })
      .get().id;
  }
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');

  await pipeline(createReadStream(path), hash);

  return hash.digest('hex');
}

/**
 * Moves a finished file so that it is either wholly at `target` or not there
 * at all, even through a power cut: its bytes are forced to disk, it is
 * renamed in one step, and the folder that now lists it is forced too.
 */
async function moveDurably(source: string, target: string): Promise<void> {
  const file = await open(source, 'r');

  try {
    await file.sync();
  } finally {
    await file.close();
  }

  try {
    await rename(source, target);
  } catch (error) {
    // Another disk: a rename cannot cross it. Copied under a name of its own
    // first, so `target` only ever appears complete.
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'EXDEV'
    )) {
      throw error;
    }

    const temporary = `${target}.${randomUUID()}.tmp`;

    try {
      await pipeline(
        createReadStream(source),
        createWriteStream(temporary, { flags: 'wx', flush: true }),
      );
      await rename(temporary, target);
    } catch (copyError) {
      await rm(temporary, { force: true });
      throw copyError;
    }

    await rm(source, { force: true });
  }

  const folder = await open(dirname(target), 'r');

  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}
