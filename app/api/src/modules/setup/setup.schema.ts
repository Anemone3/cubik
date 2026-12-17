import { z } from 'zod';

const displayName = z.string().trim().min(1).max(60);

export const configureCubicleSchema = z.object({
  cubicleName: displayName,
  ownerName: displayName,
});

export type ConfigureCubicle = z.infer<typeof configureCubicleSchema>;

export const joinRootSchema = z.object({
  /** The Root's address in the tailnet, as the person has it. */
  rootUrl: z.string().trim().min(1).max(2048),
  /** How the Root will list this machine. */
  deviceName: displayName,
});

export type JoinRoot = z.infer<typeof joinRootSchema>;

export interface SetupState {
  /** `ready` once the cubicle has an owner, or this machine has joined one. */
  configuration: 'pending' | 'ready';
  /**
   * `root`: this machine holds the cubicle. `member`: it joined the cubicle of
   * a Root somewhere else. `null` until one of the two is chosen.
   */
  role: 'root' | 'member' | null;
  /** The cubicle this machine belongs to: its own, or the one it joined. */
  cubicleName: string;
  ownerName: string | null;
}

/** How the link of a member with its Root is doing right now. */
export interface RootLinkStatus {
  cubicleName: string;
  rootUrl: string;
  deviceName: string;
  joinedAt: number;
  /** This machine is signed in to Tailscale. */
  tailscaleConnected: boolean;
  /** What Tailscale says about the Root. `null` when Tailscale cannot be asked. */
  rootOnline: boolean | null;
  /** The Root answered a call just now. */
  reachable: boolean;
}

/** What leaving a cubicle left behind. */
export interface LeaveResult {
  /** What this machine is now: not configured, ready to be set up again. */
  state: SetupState;
  /**
   * `false` when the Root could not be told, so it still lists this machine
   * among its devices until somebody removes it there.
   */
  removedFromRoot: boolean;
}

export type JoinProblem =
  | 'already_configured'
  | 'url_invalid'
  | 'tailscale_not_connected'
  | 'root_not_in_tailnet'
  | 'root_is_this_machine'
  | 'root_offline'
  | 'root_unreachable'
  | 'not_a_cubik_root'
  | 'root_not_configured'
  | 'registration_refused'
  | 'not_a_member'
  | 'local_only';
