import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { messageOf, Resource } from '@/shared/lib/resource'

import { getSystemSnapshot, type SystemSnapshot, type TailscaleState } from './system.api'

/** The part of the snapshot that is a connection state. It arrives by the live channel. */
export type SystemStatus = Pick<SystemSnapshot, 'tailscale' | 'tailnetHttps'>

/**
 * The Root's state, shared on purpose: the onboarding shell, each of its steps
 * and the home screen all read the same snapshot. Views decide when to refresh
 * it and pass on the status the live channel brings; this only holds the answer.
 */
export const useSystemStore = defineStore('system', () => {
  const snapshot = ref<Resource<SystemSnapshot>>(Resource.loading())
  /** Counts the statuses that were pushed, to tell when one overtook a refresh. */
  let pushes = 0
  let pushed: SystemStatus | null = null

  const isRootReady = computed(() => snapshot.value.data?.readiness.status === 'ready')
  const tailscale = computed<TailscaleState | null>(() => snapshot.value.data?.tailscale ?? null)
  const tailnetHttps = computed(() => snapshot.value.data?.tailnetHttps ?? null)
  const cubicleName = computed(() => snapshot.value.data?.info.cubicle.name ?? 'Cubik')

  async function refresh(): Promise<void> {
    const seen = pushes

    try {
      const next = await getSystemSnapshot()

      // A status pushed while this was being read is newer than what was read.
      snapshot.value = Resource.success(seen === pushes || !pushed ? next : { ...next, ...pushed })
    } catch (error) {
      // Keeps the last good answer on screen while the Root is unreachable.
      snapshot.value = Resource.error(messageOf(error), snapshot.value.data)
    }
  }

  /** The connection state as the live channel says it, with no call to make. */
  function applyStatus(status: SystemStatus): void {
    pushes++
    pushed = status

    // Before the first snapshot there is nothing to put it in: the refresh will.
    if (snapshot.value.data) {
      snapshot.value = Resource.success({ ...snapshot.value.data, ...status })
    }
  }

  return { snapshot, isRootReady, tailscale, tailnetHttps, cubicleName, refresh, applyStatus }
})
