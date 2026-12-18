import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notLike,
  or,
  sql,
} from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline, Readable, Transform } from 'node:stream';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import type { Database } from '../../db/database';
import {
  devices,
  jobs,
  storageLocations,
  storageReservations,
  transfers,
} from '../../db/schema';
import { splitSpacePath } from '../../space/incoming';
import { ROOT_DEVICE_KIND } from '../devices/devices.schema';
import { EventsService } from '../events/events.service';
import type { Caller } from '../network/caller.service';
import { SpaceException, SpacesService } from '../spaces/spaces.service';
import {
  DELIVERY_JOB_KIND,
  DeliveryError,
  DeliveryException,
  type DeliveryOffer,
  type DeliveryState,
  type DeliverySummary,
  type FailureKind,
} from './deliveries.schema';
import { deviceOfCaller, enqueueDelivery } from './delivery-jobs';
import { receiveDelivery } from './delivery-receiver';
import {
  SpaceAgentClient,
  type IncomingTarget,
  type SpaceAgent,
} from './space-agent.client';

class DeliveryTransitionLost extends Error {}

export interface DeliveryIndex {
  recordDelivered(
    transaction: Pick<Database, 'select' | 'insert' | 'update'>,
    file: {
      deviceId: string;
      locationId: string;
      path: string;
      sizeBytes: number;
      sha256: string;
      now: number;
    },
  ): boolean;
  deliveryIndexed(): void;
}

const MINUTE_MS = 60_000;
const OBJECT_KEY = /^[a-z0-9_-]+$/;
const RANGE = /^bytes=(\d{1,16})-(\d{0,16})$/;

/**
 * The computers that hold a control channel with this Root. Kept apart so the
 * queue does not depend on how the channel works: the channel attaches itself.
 */
export interface RemoteDestinations {
  isConnected(deviceId: string): boolean;
  /** Resolves once the computer took the offer. The result comes later. */
  offer(deviceId: string, offer: DeliveryOffer): Promise<void>;
  /** Best-effort removal of bytes left from a discarded delivery. */
  discard?(
    deviceId: string,
    transferId: string,
    spaceId: string,
  ): Promise<void>;
}

/** How a delivery that did not finish ended, as its destination tells it. */
export interface DeliveryFailure {
  transferId: string;
  /**
   * The attempt it is about, as the offer named it. A report about another
   * attempt than the one under way is old news and changes nothing. Without
   * it, the Root itself is ending whatever attempt is under way.
   */
  attempt?: string;
  code: string;
  kind: FailureKind;
}

export interface DeliveryStored {
  transferId: string;
  attempt?: string;
  sha256: string;
  path: string;
}

/** Part or all of a file in the mailbox, ready to be sent. */
export interface DeliveryContent {
  status: 200 | 206;
  headers: Record<string, string>;
  stream: Readable;
}

/**
 * Takes every file in the mailbox to its Space and keeps at it until it is
 * there. One job per file (`jobs`), found by its transfer.
 *
 * A Space of the Root is written straight away, through its agent. A Space of
 * another computer is offered to that computer over its control channel
 * (`file.available`); the computer reads the file from here with `Range` and
 * answers `file.stored` once its Space checked and kept it. Only then is the
 * file taken out of the mailbox and its room in the Space let go.
 *
 * A destination that is off is simply waited for: nothing is tried until it
 * says hello. A delivery that starts and goes wrong is tried again later,
 * each time a little later, up to `DELIVERY_MAX_ATTEMPTS`.
 */
@Injectable()
export class DeliveriesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliveriesService.name);
  private readonly mailboxDir: string;
  /**
   * This process, in the leases it takes: each is `<process>:<attempt>`.
   * Another process's leases are stale, and the attempt part tells one
   * attempt's reports from another's.
   */
  private readonly processId = randomUUID();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly deliveredListeners = new Set<(deviceId: string) => void>();
  private remote: RemoteDestinations | null = null;
  private deliveryIndex: DeliveryIndex | null = null;
  private timer: NodeJS.Timeout | undefined;
  private ticking: Promise<void> | null = null;
  private revision = Date.now();

  /** How often the queue is looked at. Events look at it sooner. */
  tickMs = 2_000;
  /** How long one attempt may hold its job before it counts as failed. */
  leaseMs = 30 * MINUTE_MS;
  /** After a failed attempt, doubled each time up to `maxBackoffMs`. */
  baseBackoffMs = 30_000;
  maxBackoffMs = 60 * MINUTE_MS;
  /** How soon a destination that was not ready is asked again. */
  waitingMs = MINUTE_MS;
  /** Deliveries going to one computer at once. */
  perDevice = 2;
  /** What time it is. Tests move it. */
  clock: () => number = Date.now;

  constructor(
    @InjectDrizzle() private readonly database: Database,
    @Inject(RUNTIME_PATHS) paths: RuntimePaths,
    private readonly spacesService: SpacesService,
    @Optional() private readonly events?: EventsService,
  ) {
    this.mailboxDir = join(paths.storageRoot, 'mailbox');
  }

  async onModuleInit(): Promise<void> {
    await this.recover();

    this.timer = setInterval(() => {
      void this.tick().catch((error: unknown) =>
        this.logger.warn(errorText(error)),
      );
    }, this.tickMs);
    this.timer.unref();
  }

  onDelivered(listener: (deviceId: string) => void): void {
    this.deliveredListeners.add(listener);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** The control channel, once it is up. */
  attachRemote(remote: RemoteDestinations): void {
    this.remote = remote;
  }

  attachIndex(index: DeliveryIndex): void {
    this.deliveryIndex = index;
  }

  /** Resolves when nothing that was started is still running. For tests. */
  async idle(): Promise<void> {
    while (this.ticking || this.inFlight.size > 0) {
      await Promise.all([
        this.ticking?.catch(() => undefined),
        ...this.inFlight,
      ]);
    }
  }

  /**
   * Puts the queue back in order after a start. Leases held by an earlier run
   * belong to nobody now; files staged before deliveries existed get their
   * job; and files left in the mailbox by a crash right after a delivery are
   * removed.
   */
  async recover(now: number = this.clock()): Promise<void> {
    this.database
      .update(jobs)
      .set({
        leaseOwner: null,
        leaseExpiresAt: null,
        // It was not the destination that stopped.
        attemptCount: sql`max(${jobs.attemptCount} - 1, 0)`,
        runAt: now,
      })
      .where(
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          isNull(jobs.finishedAt),
          isNotNull(jobs.leaseOwner),
          notLike(jobs.leaseOwner, `${this.processId}:%`),
        ),
      )
      .run();

    const staged = this.database
      .select({ id: transfers.id, key: transfers.stagingObjectKey })
      .from(transfers)
      .where(
        and(
          isNotNull(transfers.stagedAt),
          isNull(transfers.deliveredAt),
          isNull(transfers.canceledAt),
        ),
      )
      .all();

    this.database.transaction((transaction) => {
      for (const { id } of staged) enqueueDelivery(transaction, id, now);
    });

    const waiting = new Set(staged.map(({ key }) => key));
    const names = await readdir(this.mailboxDir).catch(() => [] as string[]);

    for (const name of names) {
      // Only names this Root gives files. Anything else is not its to remove.
      if (OBJECT_KEY.test(name) && !waiting.has(name)) {
        await rm(join(this.mailboxDir, name), { force: true });
      }
    }
  }

  /**
   * Looks at the queue once: attempts that took too long are let go, and
   * whatever is due goes to a destination that can take it now.
   */
  tick(now: number = this.clock()): Promise<void> {
    // One look at a time. A second caller waits for the one under way.
    this.ticking ??= Promise.resolve()
      .then(() => this.look(now))
      .finally(() => {
        this.ticking = null;
      });

    return this.ticking;
  }

  /** A computer said hello: what waited for it is due now. */
  deviceOnline(deviceId: string, now: number = this.clock()): void {
    this.database
      .update(jobs)
      .set({ runAt: now })
      .where(
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          isNull(jobs.finishedAt),
          isNull(jobs.leaseOwner),
          inArray(
            jobs.transferId,
            this.database
              .select({ id: transfers.id })
              .from(transfers)
              .where(eq(transfers.destinationDeviceId, deviceId)),
          ),
        ),
      )
      .run();

    void this.tick(now).catch((error: unknown) =>
      this.logger.warn(errorText(error)),
    );
  }

  /**
   * A computer's channel closed. What it was receiving waits for it to come
   * back, without counting as a failed attempt: going off is not one.
   */
  deviceOffline(deviceId: string, now: number = this.clock()): void {
    const leased = this.database
      .select({ transferId: transfers.id })
      .from(jobs)
      .innerJoin(transfers, eq(transfers.id, jobs.transferId))
      .where(
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          isNull(jobs.finishedAt),
          isNotNull(jobs.leaseOwner),
          eq(transfers.destinationDeviceId, deviceId),
        ),
      )
      .all();

    for (const { transferId } of leased) {
      this.fail(
        deviceId,
        { transferId, code: 'disconnected', kind: 'waiting' },
        now,
      );
    }
  }

  /**
   * The destination kept the file and checked its hash. The delivery is done,
   * the mailbox copy goes and the room held in the Space is let go. Saying it
   * twice is harmless.
   */
  async complete(
    deviceId: string,
    stored: DeliveryStored,
    now: number = this.clock(),
  ): Promise<void> {
    const transfer = this.database
      .select({
        destinationDeviceId: transfers.destinationDeviceId,
        destinationLocationId: transfers.destinationLocationId,
        destinationRelativePath: transfers.destinationRelativePath,
        expectedSizeBytes: transfers.expectedSizeBytes,
        checksum: transfers.checksum,
        stagingObjectKey: transfers.stagingObjectKey,
        stagedAt: transfers.stagedAt,
        deliveredAt: transfers.deliveredAt,
        canceledAt: transfers.canceledAt,
      })
      .from(transfers)
      .where(eq(transfers.id, stored.transferId))
      .get();

    if (!transfer || transfer.destinationDeviceId !== deviceId) {
      throw new DeliveryError('transfer_not_found', 'permanent');
    }
    if (transfer.deliveredAt !== null || transfer.canceledAt !== null) return;
    if (transfer.stagedAt === null) {
      throw new DeliveryError('transfer_not_pending', 'permanent');
    }
    if (stored.sha256 !== transfer.checksum) {
      // Whatever it kept is not this file.
      this.fail(
        deviceId,
        {
          transferId: stored.transferId,
          attempt: stored.attempt,
          code: 'checksum_mismatch',
          kind: 'retry',
        },
        now,
      );
      throw new DeliveryError('checksum_mismatch', 'retry');
    }

    // Where it was kept: its name, or a numbered one when the name was taken.
    const path = isSpacePath(stored.path)
      ? stored.path
      : transfer.destinationRelativePath;

    let indexed = false;

    const completed = this.database.transaction((transaction) => {
      const changed =
        transaction
          .update(transfers)
          .set({
            deliveredAt: now,
            stagingObjectKey: null,
            destinationRelativePath: path,
          })
          .where(
            and(
              eq(transfers.id, stored.transferId),
              isNull(transfers.deliveredAt),
              isNull(transfers.canceledAt),
            ),
          )
          .run().changes === 1;

      // A discard won while file.stored was in flight. The file is already in
      // the Space and its next normal scan will index it.
      if (!changed) return false;

      if (
        this.deliveryIndex &&
        transfer.expectedSizeBytes !== null &&
        transfer.checksum
      ) {
        indexed = this.deliveryIndex.recordDelivered(transaction, {
          deviceId,
          locationId: transfer.destinationLocationId,
          path,
          sizeBytes: transfer.expectedSizeBytes,
          sha256: transfer.checksum,
          now,
        });
      }

      transaction
        .update(jobs)
        .set({
          finishedAt: now,
          outcome: 'delivered',
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: null,
        })
        .where(
          and(
            eq(jobs.kind, DELIVERY_JOB_KIND),
            eq(jobs.idempotencyKey, stored.transferId),
          ),
        )
        .run();
      transaction
        .update(storageReservations)
        .set({ releasedAt: now })
        .where(
          and(
            eq(storageReservations.transferId, stored.transferId),
            isNull(storageReservations.releasedAt),
          ),
        )
        .run();
      return true;
    });

    if (!completed) return;

    // Only once the database says delivered. A crash in between leaves a
    // file nobody waits for, which the next start removes.
    if (
      transfer.stagingObjectKey &&
      OBJECT_KEY.test(transfer.stagingObjectKey)
    ) {
      await rm(join(this.mailboxDir, transfer.stagingObjectKey), {
        force: true,
      });
    }

    if (indexed) this.deliveryIndex?.deliveryIndexed();
    this.changed();
    this.logger.log(`Transfer ${stored.transferId} delivered`);
    for (const listener of this.deliveredListeners) listener(deviceId);
  }

  /**
   * An attempt did not finish. Depending on why, it waits for the destination,
   * is tried again later, or stops with the file kept in the mailbox. Only
   * the attempt that is under way can end: a report that names another one,
   * or comes when none is under way, is ignored.
   *
   * Answers whether this ended the delivery for good, so whoever holds its
   * partial bytes can drop them.
   */
  fail(
    deviceId: string,
    failure: DeliveryFailure,
    now: number = this.clock(),
  ): boolean {
    const job = this.database
      .select({
        id: jobs.id,
        attemptCount: jobs.attemptCount,
        maxAttempts: jobs.maxAttempts,
        leaseOwner: jobs.leaseOwner,
        finishedAt: jobs.finishedAt,
        destinationDeviceId: transfers.destinationDeviceId,
      })
      .from(jobs)
      .innerJoin(transfers, eq(transfers.id, jobs.transferId))
      .where(
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          eq(jobs.idempotencyKey, failure.transferId),
        ),
      )
      .get();

    if (
      !job ||
      job.destinationDeviceId !== deviceId ||
      job.finishedAt !== null ||
      job.leaseOwner === null ||
      (failure.attempt !== undefined &&
        job.leaseOwner !== this.leaseOf(failure.attempt))
    ) {
      return false;
    }

    const counted = failure.kind !== 'waiting';
    const attempts = counted
      ? job.attemptCount
      : Math.max(job.attemptCount - 1, 0);
    const finished =
      failure.kind === 'permanent' || (counted && attempts >= job.maxAttempts);

    this.database
      .update(jobs)
      .set({
        leaseOwner: null,
        leaseExpiresAt: null,
        attemptCount: attempts,
        lastError: failure.code,
        ...(finished
          ? { finishedAt: now, outcome: 'failed' }
          : {
              runAt: now + (counted ? this.backoff(attempts) : this.waitingMs),
            }),
      })
      .where(and(eq(jobs.id, job.id), eq(jobs.leaseOwner, job.leaseOwner)))
      .run();

    this.changed();
    if (finished) {
      this.logger.warn(
        `Transfer ${failure.transferId} could not be delivered: ${failure.code}`,
      );
    }

    return finished;
  }

  /**
   * The bytes of a file in the mailbox, from byte `range` on, for the computer
   * it is going to and for nobody else.
   */
  async openContent(
    transferId: string,
    caller: Caller,
    range: string | undefined,
    now: number = this.clock(),
  ): Promise<DeliveryContent> {
    const deviceId = deviceOfCaller(this.database, caller);

    if (!deviceId) throw new DeliveryException('device_not_registered');

    const transfer = this.database
      .select({
        destinationDeviceId: transfers.destinationDeviceId,
        size: transfers.expectedSizeBytes,
        checksum: transfers.checksum,
        key: transfers.stagingObjectKey,
        stagedAt: transfers.stagedAt,
        deliveredAt: transfers.deliveredAt,
        canceledAt: transfers.canceledAt,
      })
      .from(transfers)
      .where(eq(transfers.id, transferId))
      .get();

    // Somebody else's file is not to be told apart from one that does not exist.
    if (!transfer || transfer.destinationDeviceId !== deviceId) {
      throw new DeliveryException('transfer_not_found');
    }
    if (
      transfer.stagedAt === null ||
      transfer.deliveredAt !== null ||
      transfer.canceledAt !== null ||
      !transfer.key ||
      !transfer.checksum ||
      transfer.size === null
    ) {
      throw new DeliveryException('transfer_not_pending');
    }

    const size = transfer.size;
    const path = join(this.mailboxDir, transfer.key);
    const onDisk = await stat(path).catch(() => null);

    if (onDisk?.size !== size) throw new DeliveryException('mailbox_missing');

    const { start, end } = parseRange(range, size);

    // Being read means being worked on: the attempt keeps its job.
    this.renewLease(transferId, now);

    const headers: Record<string, string> = {
      'content-type': 'application/octet-stream',
      'content-length': String(end - start),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      // So the computer can check before keeping it what it is getting.
      'x-cubik-sha256': transfer.checksum,
    };

    if (range !== undefined) {
      headers['content-range'] = `bytes ${start}-${end - 1}/${size}`;
    }

    // An empty file has no byte to start a read at.
    if (end <= start) {
      return { status: 200, headers, stream: Readable.from([]) };
    }

    return {
      status: range === undefined ? 200 : 206,
      headers,
      stream: this.keepingLease(
        transferId,
        createReadStream(path, { start, end: end - 1 }),
        now,
      ),
    };
  }

  /**
   * The same bytes, and while they are being read the attempt keeps its job,
   * also through a file that takes longer to read than a lease lasts.
   */
  private keepingLease(
    transferId: string,
    source: Readable,
    now: number,
  ): Readable {
    let renewedAt = now;
    const counted = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        const current = this.clock();

        if (current - renewedAt >= MINUTE_MS) {
          renewedAt = current;
          this.renewLease(transferId, current);
        }
        done(null, chunk);
      },
    });

    // Whoever reads gives up, or the disk fails: both ends are let go.
    pipeline(source, counted, () => undefined);

    return counted;
  }

  private renewLease(transferId: string, now: number): void {
    this.database
      .update(jobs)
      .set({ leaseExpiresAt: now + this.leaseMs })
      .where(
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          eq(jobs.idempotencyKey, transferId),
          isNotNull(jobs.leaseOwner),
          isNull(jobs.finishedAt),
        ),
      )
      .run();
  }

  /** Test seams around the synchronous database transitions. */
  beforeDiscardTransition: () => void = () => undefined;
  beforeRetryTransition: () => Promise<void> = () => Promise.resolve();

  /** Makes a failed delivery immediately runnable again. */
  async retry(
    transferId: string,
    caller: Caller,
    now: number = this.clock(),
  ): Promise<void> {
    const delivery = this.deliveryForAction(transferId, caller);

    if (delivery.state !== 'failed') {
      throw new DeliveryException('delivery_not_failed');
    }
    if (
      !delivery.key ||
      (await stat(join(this.mailboxDir, delivery.key)).catch(() => null))
        ?.size !== delivery.size
    ) {
      throw new DeliveryException('mailbox_missing');
    }

    await this.beforeRetryTransition();
    const changed =
      this.database
        .update(jobs)
        .set({
          runAt: now,
          attemptCount: 0,
          leaseOwner: null,
          leaseExpiresAt: null,
          startedAt: null,
          finishedAt: null,
          outcome: null,
          lastError: null,
        })
        .where(
          and(
            eq(jobs.kind, DELIVERY_JOB_KIND),
            eq(jobs.idempotencyKey, transferId),
            eq(jobs.outcome, 'failed'),
            isNotNull(jobs.finishedAt),
            isNull(jobs.leaseOwner),
            inArray(
              jobs.transferId,
              this.database
                .select({ id: transfers.id })
                .from(transfers)
                .where(
                  and(
                    eq(transfers.id, transferId),
                    isNull(transfers.canceledAt),
                    isNull(transfers.deliveredAt),
                  ),
                ),
            ),
          ),
        )
        .run().changes === 1;

    if (!changed) throw new DeliveryException('delivery_not_failed');

    this.changed();
    void this.tick(now).catch((error: unknown) =>
      this.logger.warn(errorText(error)),
    );
  }

  /** Cancels a waiting or failed delivery and removes every copy in progress. */
  async discard(
    transferId: string,
    caller: Caller,
    now: number = this.clock(),
  ): Promise<void> {
    const delivery = this.deliveryForAction(transferId, caller);

    if (delivery.canceledAt !== null) {
      throw new DeliveryException('delivery_already_discarded');
    }
    if (delivery.deliveredAt !== null) {
      throw new DeliveryException('delivery_already_delivered');
    }
    if (delivery.state === 'delivering') {
      throw new DeliveryException('delivery_in_progress');
    }

    this.beforeDiscardTransition();
    try {
      this.database.transaction((transaction) => {
        const jobChanged =
          transaction
            .update(jobs)
            .set({
              finishedAt: now,
              outcome: 'discarded',
              leaseOwner: null,
              leaseExpiresAt: null,
              lastError: null,
            })
            .where(
              and(
                eq(jobs.kind, DELIVERY_JOB_KIND),
                eq(jobs.idempotencyKey, transferId),
                isNull(jobs.leaseOwner),
                or(isNull(jobs.outcome), eq(jobs.outcome, 'failed')),
                inArray(
                  jobs.transferId,
                  transaction
                    .select({ id: transfers.id })
                    .from(transfers)
                    .where(
                      and(
                        eq(transfers.id, transferId),
                        isNull(transfers.canceledAt),
                        isNull(transfers.deliveredAt),
                      ),
                    ),
                ),
              ),
            )
            .run().changes === 1;

        if (!jobChanged) throw new DeliveryTransitionLost();

        const transferChanged =
          transaction
            .update(transfers)
            .set({ canceledAt: now, stagingObjectKey: null })
            .where(
              and(
                eq(transfers.id, transferId),
                isNull(transfers.canceledAt),
                isNull(transfers.deliveredAt),
              ),
            )
            .run().changes === 1;

        if (!transferChanged) throw new DeliveryTransitionLost();

        transaction
          .update(storageReservations)
          .set({ releasedAt: now })
          .where(
            and(
              eq(storageReservations.transferId, transferId),
              isNull(storageReservations.releasedAt),
            ),
          )
          .run();
      });
    } catch (error) {
      if (!(error instanceof DeliveryTransitionLost)) throw error;

      const current = this.deliveryForAction(transferId, caller);
      if (current.leaseOwner !== null) {
        throw new DeliveryException('delivery_in_progress');
      }
      if (current.deliveredAt !== null) {
        throw new DeliveryException('delivery_already_delivered');
      }
      if (current.canceledAt !== null) {
        throw new DeliveryException('delivery_already_discarded');
      }
      throw new DeliveryException('delivery_in_progress');
    }

    if (delivery.key && OBJECT_KEY.test(delivery.key)) {
      await rm(join(this.mailboxDir, delivery.key), { force: true });
    }

    if (delivery.destinationKind === ROOT_DEVICE_KIND) {
      const agent = await this.agentOf(delivery.spaceId).catch(() => null);
      if (agent) {
        await this.targetFor(agent)
          .discard(transferId)
          .catch(() => undefined);
      }
    } else {
      await this.remote
        ?.discard?.(delivery.destinationDeviceId, transferId, delivery.spaceId)
        .catch(() => undefined);
    }

    this.changed();
  }

  /** The files that went through the mailbox, newest first. */
  list(caller: Caller): DeliverySummary[] {
    const callerDeviceId =
      caller.via === 'local' ? null : deviceOfCaller(this.database, caller);

    if (caller.via !== 'local' && !callerDeviceId) {
      throw new DeliveryException('device_not_registered');
    }

    const rows = this.database
      .select({
        transferId: transfers.id,
        sourceDeviceId: transfers.sourceDeviceId,
        name: transfers.destinationRelativePath,
        sizeBytes: transfers.expectedSizeBytes,
        spaceId: storageLocations.locationKey,
        spaceName: storageLocations.name,
        destinationDeviceId: transfers.destinationDeviceId,
        destinationDeviceName: devices.name,
        destinationKind: devices.kind,
        stagedAt: transfers.stagedAt,
        deliveredAt: transfers.deliveredAt,
        attempts: jobs.attemptCount,
        runAt: jobs.runAt,
        leaseOwner: jobs.leaseOwner,
        outcome: jobs.outcome,
        lastError: jobs.lastError,
      })
      .from(transfers)
      .innerJoin(devices, eq(devices.id, transfers.destinationDeviceId))
      .innerJoin(
        storageLocations,
        eq(storageLocations.id, transfers.destinationLocationId),
      )
      .leftJoin(
        jobs,
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          eq(jobs.idempotencyKey, transfers.id),
        ),
      )
      .where(
        and(
          isNotNull(transfers.stagedAt),
          isNull(transfers.canceledAt),
          callerDeviceId
            ? or(
                eq(transfers.sourceDeviceId, callerDeviceId),
                eq(transfers.destinationDeviceId, callerDeviceId),
              )
            : undefined,
        ),
      )
      .orderBy(desc(transfers.stagedAt), asc(transfers.id))
      .limit(100)
      .all();

    return rows.map((row) => {
      const state: DeliveryState =
        row.deliveredAt !== null
          ? 'delivered'
          : row.outcome === 'failed'
            ? 'failed'
            : row.leaseOwner !== null
              ? 'delivering'
              : 'pending';

      return {
        transferId: row.transferId,
        name: row.name,
        sizeBytes: row.sizeBytes,
        spaceId: row.spaceId,
        spaceName: row.spaceName,
        destinationDeviceName: row.destinationDeviceName,
        destinationConnected:
          row.destinationKind === ROOT_DEVICE_KIND ||
          this.remote?.isConnected(row.destinationDeviceId) === true,
        destinationDeviceId:
          row.destinationKind === ROOT_DEVICE_KIND
            ? null
            : row.destinationDeviceId,
        state,
        attempts: row.attempts ?? 0,
        nextAttemptAt: state === 'pending' ? (row.runAt ?? null) : null,
        lastError: row.lastError ?? null,
        stagedAt: row.stagedAt,
        deliveredAt: row.deliveredAt,
      };
    });
  }

  private deliveryForAction(transferId: string, caller: Caller) {
    const callerDeviceId =
      caller.via === 'local' ? null : deviceOfCaller(this.database, caller);

    if (caller.via !== 'local' && !callerDeviceId) {
      throw new DeliveryException('device_not_registered');
    }

    const row = this.database
      .select({
        sourceDeviceId: transfers.sourceDeviceId,
        destinationDeviceId: transfers.destinationDeviceId,
        destinationKind: devices.kind,
        spaceId: storageLocations.locationKey,
        size: transfers.expectedSizeBytes,
        key: transfers.stagingObjectKey,
        deliveredAt: transfers.deliveredAt,
        canceledAt: transfers.canceledAt,
        leaseOwner: jobs.leaseOwner,
        outcome: jobs.outcome,
      })
      .from(transfers)
      .innerJoin(devices, eq(devices.id, transfers.destinationDeviceId))
      .innerJoin(
        storageLocations,
        eq(storageLocations.id, transfers.destinationLocationId),
      )
      .leftJoin(
        jobs,
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          eq(jobs.idempotencyKey, transfers.id),
        ),
      )
      .where(eq(transfers.id, transferId))
      .get();

    if (!row) throw new DeliveryException('transfer_not_found');
    if (
      callerDeviceId &&
      row.sourceDeviceId !== callerDeviceId &&
      row.destinationDeviceId !== callerDeviceId
    ) {
      throw new DeliveryException('transfer_not_found');
    }

    const state: DeliveryState =
      row.deliveredAt !== null
        ? 'delivered'
        : row.outcome === 'failed'
          ? 'failed'
          : row.leaseOwner !== null
            ? 'delivering'
            : 'pending';

    return { ...row, state };
  }

  deliveryChanged(): void {
    this.changed();
  }

  getRevision(caller: Caller): { revision: number } {
    if (caller.via !== 'local' && !deviceOfCaller(this.database, caller)) {
      throw new DeliveryException('device_not_registered');
    }
    return { revision: this.revision };
  }

  private changed(): void {
    this.revision = Math.max(this.revision + 1, Date.now());
    this.events?.publish({ type: 'deliveries.changed' });
  }

  /** The Space's side of a delivery. A seam for tests. */
  protected targetFor(agent: SpaceAgent): IncomingTarget {
    return new SpaceAgentClient(agent);
  }

  private async look(now: number): Promise<void> {
    const expired = this.database
      .select({
        transferId: transfers.id,
        deviceId: transfers.destinationDeviceId,
      })
      .from(jobs)
      .innerJoin(transfers, eq(transfers.id, jobs.transferId))
      .where(
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          isNull(jobs.finishedAt),
          isNotNull(jobs.leaseExpiresAt),
          lte(jobs.leaseExpiresAt, now),
        ),
      )
      .all();

    for (const { transferId, deviceId } of expired) {
      this.fail(
        deviceId,
        { transferId, code: 'attempt_timed_out', kind: 'retry' },
        now,
      );
    }

    const due = this.database
      .select({
        jobId: jobs.id,
        transferId: transfers.id,
        deviceId: transfers.destinationDeviceId,
        deviceKind: devices.kind,
        spaceId: storageLocations.locationKey,
        path: transfers.destinationRelativePath,
        size: transfers.expectedSizeBytes,
        sha256: transfers.checksum,
        key: transfers.stagingObjectKey,
      })
      .from(jobs)
      .innerJoin(transfers, eq(transfers.id, jobs.transferId))
      .innerJoin(devices, eq(devices.id, transfers.destinationDeviceId))
      .innerJoin(
        storageLocations,
        eq(storageLocations.id, transfers.destinationLocationId),
      )
      .where(
        and(
          eq(jobs.kind, DELIVERY_JOB_KIND),
          isNull(jobs.finishedAt),
          isNull(jobs.leaseOwner),
          lte(jobs.runAt, now),
          lt(jobs.attemptCount, jobs.maxAttempts),
          isNotNull(transfers.stagedAt),
          isNull(transfers.deliveredAt),
          isNull(transfers.canceledAt),
          isNull(devices.revokedAt),
        ),
      )
      .orderBy(asc(jobs.runAt), asc(jobs.id))
      .limit(100)
      .all();

    if (due.length === 0) return;

    const busy = new Map(
      this.database
        .select({
          deviceId: transfers.destinationDeviceId,
          // SQLite hands a count back as a BigInt in some builds.
          count: sql<number | bigint>`count(*)`,
        })
        .from(jobs)
        .innerJoin(transfers, eq(transfers.id, jobs.transferId))
        .where(
          and(
            eq(jobs.kind, DELIVERY_JOB_KIND),
            isNull(jobs.finishedAt),
            isNotNull(jobs.leaseOwner),
          ),
        )
        .groupBy(transfers.destinationDeviceId)
        .all()
        .map(({ deviceId, count }) => [deviceId, Number(count)]),
    );

    for (const row of due) {
      const local = row.deviceKind === ROOT_DEVICE_KIND;

      if (!row.key || !row.sha256 || row.size === null) continue;
      // Off: it waits for its hello.
      if (!local && !this.remote?.isConnected(row.deviceId)) continue;
      if ((busy.get(row.deviceId) ?? 0) >= this.perDevice) continue;

      const attempt = this.lease(row.jobId, now);

      if (!attempt) continue;

      busy.set(row.deviceId, (busy.get(row.deviceId) ?? 0) + 1);

      const offer: DeliveryOffer = {
        transferId: row.transferId,
        attempt,
        spaceId: row.spaceId,
        path: row.path,
        size: row.size,
        sha256: row.sha256,
      };

      this.track(
        local
          ? this.deliverHere(row.deviceId, offer, row.key)
          : this.offerTo(row.deviceId, offer),
      );
    }
  }

  /**
   * Takes the job for one attempt and names it. `null` when somebody else
   * just did.
   */
  private lease(jobId: number, now: number): string | null {
    const attempt = randomUUID();
    const taken =
      this.database
        .update(jobs)
        .set({
          attemptCount: sql`${jobs.attemptCount} + 1`,
          startedAt: now,
          leaseOwner: this.leaseOf(attempt),
          leaseExpiresAt: now + this.leaseMs,
        })
        .where(
          and(
            eq(jobs.id, jobId),
            isNull(jobs.leaseOwner),
            isNull(jobs.finishedAt),
            lt(jobs.attemptCount, jobs.maxAttempts),
            inArray(
              jobs.transferId,
              this.database
                .select({ id: transfers.id })
                .from(transfers)
                .where(
                  and(
                    isNull(transfers.canceledAt),
                    isNull(transfers.deliveredAt),
                  ),
                ),
            ),
          ),
        )
        .run().changes === 1;

    if (taken) this.changed();
    return taken ? attempt : null;
  }

  private leaseOf(attempt: string): string {
    return `${this.processId}:${attempt}`;
  }

  /** Into a Space of this Root, read straight from the mailbox. */
  private async deliverHere(
    rootId: string,
    offer: DeliveryOffer,
    key: string,
  ): Promise<void> {
    let target: IncomingTarget | null = null;

    try {
      const agent = await this.agentOf(offer.spaceId);
      const path = join(this.mailboxDir, key);

      target = this.targetFor(agent);
      const stored = await receiveDelivery(
        offer,
        {
          open: async (offset) => {
            if ((await stat(path).catch(() => null))?.size !== offer.size) {
              throw new DeliveryError('mailbox_missing', 'permanent');
            }
            return this.keepingLease(
              offer.transferId,
              createReadStream(path, { start: offset }),
              this.clock(),
            );
          },
        },
        target,
      );

      await this.complete(rootId, {
        transferId: offer.transferId,
        attempt: offer.attempt,
        ...stored,
      });
    } catch (error) {
      const finished = this.fail(rootId, {
        transferId: offer.transferId,
        attempt: offer.attempt,
        ...failureOf(error),
      });

      // It will not be tried again: its bytes in the Space are of no use.
      if (finished && target) {
        await target.discard(offer.transferId).catch(() => undefined);
      }
    }
  }

  /** To another computer, which fetches it and says how it went. */
  private async offerTo(deviceId: string, offer: DeliveryOffer): Promise<void> {
    try {
      if (!this.remote) throw new DeliveryError('disconnected', 'waiting');

      await this.remote.offer(deviceId, offer);
    } catch (error) {
      this.fail(deviceId, {
        transferId: offer.transferId,
        attempt: offer.attempt,
        ...failureOf(error),
      });
    }
  }

  private async agentOf(spaceId: string): Promise<SpaceAgent> {
    try {
      return await this.spacesService.getAgent(spaceId);
    } catch (error) {
      if (error instanceof SpaceException && error.code === 'space_not_found') {
        throw new DeliveryError('space_not_found', 'permanent');
      }
      throw new DeliveryError('space_unavailable', 'waiting');
    }
  }

  private backoff(attempts: number): number {
    return Math.min(
      this.baseBackoffMs * 2 ** Math.max(attempts - 1, 0),
      this.maxBackoffMs,
    );
  }

  private track(work: Promise<void>): void {
    const tracked = work
      .catch((error: unknown) => this.logger.warn(errorText(error)))
      .finally(() => this.inFlight.delete(tracked));

    this.inFlight.add(tracked);
  }
}

/** What a failure means for trying again. Anything unforeseen is tried again. */
export function failureOf(error: unknown): { code: string; kind: FailureKind } {
  if (error instanceof DeliveryError) {
    return { code: error.code, kind: error.kind };
  }

  return { code: 'delivery_failed', kind: 'retry' };
}

function isSpacePath(path: string): boolean {
  try {
    splitSpacePath(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * `bytes=<start>-` or `bytes=<start>-<end>`, one range, as a half-open
 * `[start, end)`. No header is the whole file.
 */
function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } {
  if (header === undefined) return { start: 0, end: size };

  const match = RANGE.exec(header.trim());
  const start = match ? Number(match[1]) : NaN;
  const last = match?.[2] ? Number(match[2]) : size - 1;

  if (!match || start >= size || last < start) {
    throw new DeliveryException('range_invalid');
  }

  return { start, end: Math.min(last, size - 1) + 1 };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
