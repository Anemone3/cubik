import type { Readable } from 'node:stream';

import { DeliveryError, type DeliveryOffer } from './deliveries.schema';
import type { IncomingTarget } from './space-agent.client';

/** Where the bytes of a delivery are read from: the Root's mailbox. */
export interface DeliverySource {
  /** The file from byte `offset` to its end. */
  open(offset: number): Promise<Readable>;
}

/** Tries within one attempt, each from where the previous one was cut. */
const PASSES = 3;

/**
 * Takes one file from its source into a Space, the same way on the Root and
 * on a member: the Space says how much of it already arrived, only the rest
 * is read, and the Space checks the whole file against its hash before giving
 * it its name.
 *
 * Doing it again is harmless. A file the Space already holds, by name and
 * hash, is found and nothing is read.
 */
export async function receiveDelivery(
  offer: DeliveryOffer,
  source: DeliverySource,
  target: IncomingTarget,
): Promise<{ path: string; sha256: string }> {
  const incoming = { path: offer.path, sha256: offer.sha256, size: offer.size };
  let lastError: unknown = null;

  for (let pass = 0; pass < PASSES; pass++) {
    const status = await target.status(offer.transferId, incoming);

    if (status.state === 'stored') {
      return { path: status.path, sha256: offer.sha256 };
    }

    let offset = status.offset;

    if (offset < offer.size) {
      try {
        offset = await target.append(
          offer.transferId,
          offset,
          offer.size,
          await source.open(offset),
        );
      } catch (error) {
        if (!(error instanceof DeliveryError) || error.kind !== 'retry') {
          throw error;
        }
        lastError = error;
        continue;
      }
    }
    // The source ended early without saying so. Another pass goes on.
    if (offset < offer.size) {
      lastError = new DeliveryError('transfer_interrupted', 'retry');
      continue;
    }

    try {
      const { path } = await target.commit(offer.transferId, incoming);

      return { path, sha256: offer.sha256 };
    } catch (error) {
      // The Space has fewer bytes than it said: another pass sends the rest.
      // A wrong hash ends the attempt instead, since the partial file is gone
      // and the next pass would read the whole file again right away.
      if (error instanceof DeliveryError && error.code === 'incomplete') {
        lastError = error;
        continue;
      }
      throw error;
    }
  }

  throw lastError instanceof DeliveryError
    ? lastError
    : new DeliveryError('transfer_interrupted', 'retry');
}
