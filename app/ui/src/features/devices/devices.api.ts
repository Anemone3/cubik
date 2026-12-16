import { deleteResource, getJson } from '@/shared/lib/http'

/** A phone or a computer of the cubicle, with what Tailscale says about it now. */
export interface Device {
  id: string
  kind: 'phone' | 'pc' | (string & {})
  name: string
  createdAt: number
  /** `null` when Tailscale cannot be asked: unknown is not the same as offline. */
  online: boolean | null
  /** The last time it was on the network. `null` when nobody knows. */
  lastSeenAt: number | null
  os: string | null
  /** Its name and address inside the private network. */
  tailnetName: string | null
  address: string | null
  /** The Tailscale account the device is signed in with. */
  userLogin: string | null
}

export function listDevices(): Promise<Device[]> {
  return getJson<Device[]>('/devices')
}

/** Takes the device off the list. It can add itself again later. */
export function removeDevice(id: string): Promise<void> {
  return deleteResource(`/devices/${id}`)
}
