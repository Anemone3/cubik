import { getJson, HttpError } from '@/shared/lib/http'

export type Availability = 'ready' | 'unavailable'

export interface Readiness {
  status: 'ready' | 'not_ready'
  checks: {
    directories: Availability
    database: Availability
    migrations: Availability
    identity: Availability
  }
}

export type TailscaleState =
  | 'connected'
  | 'needs_login'
  | 'needs_approval'
  | 'starting'
  | 'disconnected'
  | 'unavailable'

export interface SystemInfo {
  cubicle: { name: string; id: string }
  root: { id: string }
  version: string
  protocolVersion: number
}

/** Everything the UI needs to know about the Root, read in one go. */
export interface SystemSnapshot {
  readiness: Readiness
  tailscale: TailscaleState
  /**
   * Whether the tailnet issues HTTPS certificates, which is how the devices
   * reach a Root. `null` while Tailscale is not connected.
   */
  tailnetHttps: boolean | null
  info: SystemInfo
}

function isReadiness(body: unknown): body is Readiness {
  return typeof body === 'object' && body !== null && 'checks' in body
}

/** The Root answers 503 while it is not ready, with the same body as a 200. */
async function getReadiness(): Promise<Readiness> {
  try {
    return await getJson<Readiness>('/system/readiness')
  } catch (error) {
    if (error instanceof HttpError && error.status === 503 && isReadiness(error.body)) {
      return error.body
    }
    throw error
  }
}

export async function getSystemSnapshot(): Promise<SystemSnapshot> {
  const [readiness, status, info] = await Promise.all([
    getReadiness(),
    getJson<{ tailscale: TailscaleState; tailnetHttps: boolean | null }>('/system/status'),
    getJson<SystemInfo>('/system/info'),
  ])

  return { readiness, tailscale: status.tailscale, tailnetHttps: status.tailnetHttps, info }
}

export interface StorageUsage {
  totalBytes: number
  usedBytes: number
  availableBytes: number
}

/** Space on the disk that holds the cubicle's files. */
export async function getStorageUsage(): Promise<StorageUsage> {
  const resources = await getJson<{ storage: { persistent: StorageUsage } }>('/system/resources')

  return resources.storage.persistent
}
