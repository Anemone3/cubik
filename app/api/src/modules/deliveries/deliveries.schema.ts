import { HttpException } from '@nestjs/common';

import { z } from 'zod';

import { FILE_KINDS, spaceIdSchema } from '../spaces/spaces.schema';

/** The job that takes one file from the mailbox to its Space. */
export const DELIVERY_JOB_KIND = 'delivery';
/**
 * Real attempts: a destination that is off or a Space that is stopped does
 * not use them up, only a delivery that started and went wrong.
 */
export const DELIVERY_MAX_ATTEMPTS = 8;

const SHA256 = /^[a-f0-9]{64}$/;

/** What the Root tells a computer about a file it has for it. */
export const deliveryOfferSchema = z.object({
  transferId: z.uuid(),
  /** This attempt. The answer names it, so a late one is told apart. */
  attempt: z.uuid(),
  spaceId: spaceIdSchema,
  /** Inside the Space, `/` between folders. Checked again by the Space. */
  path: z.string().min(1).max(1024),
  size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  sha256: z.string().regex(SHA256),
});

export type DeliveryOffer = z.infer<typeof deliveryOfferSchema>;

/**
 * How a delivery that did not finish is tried again:
 *
 * - `waiting`: the destination is not there (off, Space stopped). It does not
 *   count as an attempt; it is tried when the destination is back.
 * - `retry`: it started and went wrong (cut, wrong hash). It counts, and the
 *   next try waits longer each time.
 * - `permanent`: it cannot work as asked (the name is a link, the Space was
 *   removed). The file stays in the mailbox.
 */
export const FAILURE_KINDS = ['waiting', 'retry', 'permanent'] as const;

export type FailureKind = (typeof FAILURE_KINDS)[number];

export class DeliveryError extends Error {
  constructor(
    readonly code: string,
    readonly kind: FailureKind,
    message: string = code,
  ) {
    super(message);
  }
}

/** A code as it may travel and be stored: short, lowercase, no free text. */
export const problemCodeSchema = z.string().regex(/^[a-z_]{1,64}$/);

const limit = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/**
 * A Space of another computer, as that computer describes it in `hello`.
 * The Root keeps the last description, so a file can be sent to it while the
 * computer is off. Only what deciding about an upload needs: never its folder.
 */
export const announcedSpaceSchema = z.object({
  id: spaceIdSchema,
  name: z.string().trim().min(1).max(60),
  allowedKinds: z.array(z.enum(FILE_KINDS)).max(FILE_KINDS.length),
  maxBytes: limit.nullable(),
  maxFiles: limit.nullable(),
  maxFileBytes: limit.nullable(),
  state: z.enum(['starting', 'ready', 'stopped', 'failed']),
  /** Free room on its disk when it was described. `null` when unknown. */
  availableBytes: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .nullable(),
});

export type AnnouncedSpace = z.infer<typeof announcedSpaceSchema>;

export type DeliveryProblem =
  | 'local_only'
  | 'device_not_registered'
  | 'transfer_not_found'
  | 'transfer_not_pending'
  | 'delivery_not_failed'
  | 'delivery_in_progress'
  | 'delivery_already_delivered'
  | 'delivery_already_discarded'
  | 'range_invalid'
  | 'mailbox_missing';

const STATUS_BY_PROBLEM: Record<DeliveryProblem, number> = {
  local_only: 403,
  device_not_registered: 403,
  transfer_not_found: 404,
  transfer_not_pending: 410,
  delivery_not_failed: 409,
  delivery_in_progress: 409,
  delivery_already_delivered: 409,
  delivery_already_discarded: 409,
  range_invalid: 416,
  mailbox_missing: 409,
};

/** The UI words the failure from `code`; `message` is for whoever debugs it. */
export class DeliveryException extends HttpException {
  constructor(
    readonly code: DeliveryProblem,
    message: string = code,
  ) {
    super({ code, message }, STATUS_BY_PROBLEM[code]);
  }
}

export type DeliveryState = 'pending' | 'delivering' | 'delivered' | 'failed';

/** A file that went through the mailbox, as `GET /deliveries` shows it. */
export interface DeliverySummary {
  transferId: string;
  name: string;
  sizeBytes: number | null;
  spaceId: string;
  spaceName: string;
  destinationDeviceName: string;
  destinationConnected: boolean;
  /** `null` when it is one of the Root's own Spaces. */
  destinationDeviceId: string | null;
  state: DeliveryState;
  attempts: number;
  /** When it is tried next, while it is pending. */
  nextAttemptAt: number | null;
  lastError: string | null;
  stagedAt: number | null;
  deliveredAt: number | null;
}
