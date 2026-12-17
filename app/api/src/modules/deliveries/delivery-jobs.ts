import { and, eq, isNull, ne } from 'drizzle-orm';

import type { Database } from '../../db/database';
import { deviceEndpoints, devices, jobs } from '../../db/schema';
import { ROOT_DEVICE_KIND } from '../devices/devices.schema';
import type { Caller } from '../network/caller.service';
import { DELIVERY_JOB_KIND, DELIVERY_MAX_ATTEMPTS } from './deliveries.schema';

/**
 * Queues the delivery of a file that is whole in the mailbox. Meant to run in
 * the same transaction that marks it staged, so a file is never in the
 * mailbox with nobody to deliver it. Queuing it twice does nothing: the job
 * is known by its transfer.
 */
export function enqueueDelivery(
  transaction: Pick<Database, 'insert'>,
  transferId: string,
  now: number,
): void {
  transaction
    .insert(jobs)
    .values({
      kind: DELIVERY_JOB_KIND,
      idempotencyKey: transferId,
      transferId,
      createdAt: now,
      runAt: now,
      maxAttempts: DELIVERY_MAX_ATTEMPTS,
    })
    .onConflictDoNothing()
    .run();
}

/**
 * The computer of the cubicle that is calling, as Tailscale says, or `null`.
 * At the machine itself there is no other computer to be.
 */
export function deviceOfCaller(
  database: Pick<Database, 'select'>,
  caller: Caller,
): string | null {
  if (caller.via !== 'tailnet' || !caller.address) return null;

  return (
    database
      .select({ id: devices.id })
      .from(deviceEndpoints)
      .innerJoin(devices, eq(devices.id, deviceEndpoints.deviceId))
      .where(
        and(
          eq(deviceEndpoints.address, caller.address),
          isNull(devices.revokedAt),
          ne(devices.kind, ROOT_DEVICE_KIND),
        ),
      )
      .get()?.id ?? null
  );
}
