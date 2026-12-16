import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { messageOf, Resource } from '@/shared/lib/resource'

import {
  configureCubicle,
  getSetupState,
  type ConfigureCubicle,
  type SetupState,
} from './setup.api'

/**
 * Whether this cubicle is configured. The Root owns the answer, so it is the
 * same from every browser and survives clearing this one.
 */
export const useSetupStore = defineStore('setup', () => {
  const state = ref<Resource<SetupState>>(Resource.loading())

  const isConfigured = computed(() => state.value.data?.configuration === 'ready')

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

  return { state, isConfigured, load, ensureLoaded, configure }
})
