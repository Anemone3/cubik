import { apiUrl, getJson, putJson } from '@/shared/lib/http'

/** What the QR encodes: everything a phone needs to reach this Root. */
export interface PairingPayload {
  version: number
  cubicleId: string
  serverId: string
  name: string
  /** The Root inside the private Tailscale network. Opens the dashboard. */
  baseUrl: string
  /** Where the Root's API answers. What the phone app calls. */
  apiUrl: string
}

/** Fails with 503 while Tailscale is not connected: there is no address yet. */
export function getPairingPayload(): Promise<PairingPayload> {
  return getJson<PairingPayload>('/setup/connection')
}

/** `null` when there is nothing to sign in to: already connected, or not asked yet. */
export async function getTailscaleLoginUrl(): Promise<string | null> {
  const { loginUrl } = await getJson<{ loginUrl: string | null }>('/setup/tailscale/login')
  return loginUrl
}

/** How this machine is called in the private Tailscale network. */
export interface MachineName {
  /** The name asked of Tailscale. `null` when Tailscale cannot be asked. */
  name: string | null
  /**
   * The full name in the network, once connected. Tailscale adds a number to a
   * name another machine already has, so it can differ from `name`.
   */
  dnsName: string | null
  /** `false` where the name cannot be changed from the dashboard. */
  editable: boolean
  /**
   * Someone picked the name in the dashboard. Until then the machine carries
   * the one it was born with, which every install shares.
   */
  chosen: boolean
}

export function getMachineName(): Promise<MachineName> {
  return getJson<MachineName>('/setup/tailscale/name')
}

/** Answers once Tailscale has the name. Only works when called at the machine. */
export function setMachineName(name: string): Promise<MachineName> {
  return putJson<MachineName>('/setup/tailscale/name', { name })
}

/**
 * The Root renders the QR on request, so the image is just a URL. `version`
 * changes it whenever the payload does, which is what makes the browser refetch.
 */
export function pairingQrUrl(version: string): string {
  return `${apiUrl('/setup/qr.png')}?v=${encodeURIComponent(version)}`
}
