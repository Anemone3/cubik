import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { messageOf, Resource } from '@/shared/lib/resource'

import {
  configureCubicle,
  getRootLink,
  getSetupState,
  joinRoot,
  renameCubicle,
  type ConfigureCubicle,
  type JoinRoot,
  type RootLink,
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

  /**
   * On a member: how its link with the Root is doing. Shared on purpose: the
   * card that explains it and the mark next to the cubicle's name read the same.
   */
  const link = ref<Resource<RootLink>>(Resource.loading())
  /** Counts the links that were pushed, to tell when one overtook a read. */
  let linkPushes = 0

  /** Asked for once, to have something to show before the live channel speaks. */
  async function loadLink(): Promise<void> {
    const seen = linkPushes

    try {
      const data = await getRootLink()

      if (seen === linkPushes) link.value = Resource.success(data)
    } catch (error) {
      if (seen === linkPushes) link.value = Resource.error(messageOf(error), link.value.data)
    }
  }

  /** The link as the live channel says it, with no call to make. */
  function applyLink(data: RootLink): void {
    linkPushes++
    link.value = Resource.success(data)
  }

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

  return {
    state,
    link,
    isConfigured,
    isMember,
    load,
    ensureLoaded,
    loadLink,
    applyLink,
    configure,
    rename,
    join,
  }
})
