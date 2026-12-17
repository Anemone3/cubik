import { z } from 'zod';

/**
 * A name Tailscale takes as it is: one DNS label. The dashboard turns what the
 * person types into one; this only checks it.
 */
export const MACHINE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const machineNameSchema = z.object({
  name: z.string().trim().toLowerCase().regex(MACHINE_NAME_PATTERN),
});

export type SetMachineName = z.infer<typeof machineNameSchema>;

/** How this machine is called in the private network. */
export interface MachineName {
  /** The name asked of Tailscale. `null` when Tailscale cannot be asked. */
  name: string | null;
  /**
   * The full name in the tailnet, once connected. Tailscale adds a number to a
   * name another machine already has, so it can differ from `name`.
   */
  dnsName: string | null;
  /** `false` where nobody applies a change, which is the case outside Docker. */
  editable: boolean;
  /**
   * Someone picked the name in the dashboard. Until then the machine carries
   * the one it was born with, which every install shares.
   */
  chosen: boolean;
}

export type MachineNameProblem =
  /** Nobody applies a change here. */
  | 'not_editable'
  /** Asked from the tailnet. The name is changed at the machine itself. */
  | 'local_only'
  /** The name was saved, but Tailscale did not take it in time. */
  | 'name_not_applied';
