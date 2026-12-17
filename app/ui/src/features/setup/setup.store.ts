import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { messageOf, Resource } from '@/shared/lib/resource'

import {
  configureCubicle,
  getSetupState,
  joinRoot,
  renameCubicle,
  type ConfigureCubicle,
  type JoinRoot,
  type SetupState,
} from './setup.api'

/**
 * Whether this machine is configured and as what. The backend owns the answer,
 * so it is the same from every browser and survives clearing this one.
 */
export const useSetupStore = defineStore('setup', () => {
  const state = ref<Resource<SetupState>>(Resource.loading())

  const isConfigured = computed(() => state.value.data?.configuration === 'ready')
  /** `true` when this machine joined the cubicle of a Root somewhere else. */
  const isMember = computed(() => state.value.data?.role === 'member')

  async function load(): Promise<void> {
    try {
      state.value = Resource.success(await getSetupState())
    } catch (error) {
      state.value = Resource.error(messageOf(error), state.value.data)
    }
  }

  /** Asks the Root until it answers once, then replies from memory. */
  async function ensureLoaded(): Promise<void> {
    if (state.value.status !== 'success') await load()
  }

  /** Throws when the Root refuses, so the caller can word the failure. */
  async function configure(input: ConfigureCubicle): Promise<void> {
    state.value = Resource.success(await configureCubicle(input))
  }

  /** Throws when the Root refuses, so the caller can word the failure. */
  async function rename(input: ConfigureCubicle): Promise<void> {
    state.value = Resource.success(await renameCubicle(input))
  }

  /** Throws when the join is refused, so the caller can word the failure. */
  async function join(input: JoinRoot): Promise<void> {
    state.value = Resource.success(await joinRoot(input))
  }

  return { state, isConfigured, isMember, load, ensureLoaded, configure, rename, join }
})
