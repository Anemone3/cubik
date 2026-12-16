import { apiUrl, getJson } from '@/shared/lib/http'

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

/**
 * The Root renders the QR on request, so the image is just a URL. `version`
 * changes it whenever the payload does, which is what makes the browser refetch.
 */
export function pairingQrUrl(version: string): string {
  return `${apiUrl('/setup/qr.png')}?v=${encodeURIComponent(version)}`
}
