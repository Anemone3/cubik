import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { messageOf, Resource } from '@/shared/lib/resource'

import { getSystemSnapshot, type SystemSnapshot, type TailscaleState } from './system.api'

/**
 * The Root's state, shared on purpose: the onboarding shell, each of its steps
 * and the home screen all read the same snapshot. Views decide when to refresh
 * it (they poll while mounted); this only holds the answer.
 */
export const useSystemStore = defineStore('system', () => {
  const snapshot = ref<Resource<SystemSnapshot>>(Resource.loading())

  const isRootReady = computed(() => snapshot.value.data?.readiness.status === 'ready')
  const tailscale = computed<TailscaleState | null>(() => snapshot.value.data?.tailscale ?? null)
  const tailnetHttps = computed(() => snapshot.value.data?.tailnetHttps ?? null)
  const cubicleName = computed(() => snapshot.value.data?.info.cubicle.name ?? 'Cubik')

  async function refresh(): Promise<void> {
    try {
      snapshot.value = Resource.success(await getSystemSnapshot())
    } catch (error) {
      // Keeps the last good answer on screen while the Root is unreachable.
      snapshot.value = Resource.error(messageOf(error), snapshot.value.data)
    }
  }

  return { snapshot, isRootReady, tailscale, tailnetHttps, cubicleName, refresh }
})
