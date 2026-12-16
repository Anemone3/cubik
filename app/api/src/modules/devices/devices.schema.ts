import { z } from 'zod';

export const DEVICE_KINDS = ['phone', 'pc'] as const;

export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const registerDeviceSchema = z.object({
  kind: z.enum(DEVICE_KINDS),
  name: z.string().trim().min(1).max(60),
  /**
   * The device's own address in the tailnet: its 100.x address or its MagicDNS
   * name. It only says which machine of the network is asking; what Cubik
   * stores about that machine comes from Tailscale.
   */
  tailnetAddress: z.string().trim().min(1).max(253),
});

export type RegisterDevice = z.infer<typeof registerDeviceSchema>;

export const deviceIdSchema = z.uuid();

/** A device of the cubicle, with what Tailscale says about it right now. */
export interface Device {
  id: string;
  kind: string;
  name: string;
  createdAt: number;
  /** `null` when Tailscale cannot be asked, so nobody reads "offline" into silence. */
  online: boolean | null;
  /** The last time it was on the network. `null` when nobody knows. */
  lastSeenAt: number | null;
  os: string | null;
  /** Its name and address inside the tailnet. */
  tailnetName: string | null;
  address: string | null;
  /** The Tailscale account the device is signed in with. */
  userLogin: string | null;
}

export type DeviceProblem =
  | 'not_a_root'
  | 'tailscale_not_connected'
  | 'device_not_in_tailnet'
  | 'device_is_this_root'
  | 'device_not_found';
