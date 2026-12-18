import type { RootLinkStatus } from '../setup/setup.schema';

/**
 * A connection state. It travels with its value, so whoever listens shows it
 * as it arrives, without asking for anything.
 */
export type StateEvent =
  | {
      type: 'system.status';
      data: { tailscale: string; tailnetHttps: boolean | null };
    }
  /** On a member only: how its link with the Root is doing. */
  | { type: 'root.link'; data: RootLinkStatus };

export type ChangedResource =
  | 'system'
  | 'setup'
  | 'spaces'
  | 'root-spaces'
  | 'devices'
  | 'files'
  | 'deliveries';

/**
 * A notice that something is no longer what it was. It carries no data on
 * purpose: whoever cares reads it again over HTTP, the one way to read it.
 */
export interface ChangeEvent {
  type: `${ChangedResource}.changed`;
}

export type CubikEvent = StateEvent | ChangeEvent;
