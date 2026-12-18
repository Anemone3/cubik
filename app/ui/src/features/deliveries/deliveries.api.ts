import { deleteResource, getJson, postJson } from '@/shared/lib/http'

export type DeliveryState = 'pending' | 'delivering' | 'delivered' | 'failed'

export interface Delivery {
  transferId: string
  name: string
  sizeBytes: number | null
  spaceId: string
  spaceName: string
  destinationDeviceId: string | null
  destinationDeviceName: string
  destinationConnected: boolean
  state: DeliveryState
  attempts: number
  nextAttemptAt: number | null
  lastError: string | null
  stagedAt: number | null
  deliveredAt: number | null
}

export function listDeliveries(): Promise<Delivery[]> {
  return getJson<Delivery[]>('/deliveries')
}

export async function retryDelivery(transferId: string): Promise<void> {
  await postJson(`/deliveries/${transferId}/retry`, {})
}

export function discardDelivery(transferId: string): Promise<void> {
  return deleteResource(`/deliveries/${transferId}`)
}
