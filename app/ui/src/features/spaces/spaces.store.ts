import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { messageOf, Resource } from '@/shared/lib/resource'

import {
  createSpace,
  deleteSpace,
  getSpaceOptions,
  listRootSpaces,
  listSpaces,
  updateSpace,
  type Space,
  type SpaceInput,
  type SpaceOptions,
  type SpaceUpdate,
} from './spaces.api'
import { spaceProblemOf } from './spaces.messages'

/**
 * The Spaces of this machine. Shared on purpose: the wizard, the Spaces screen
 * and the form that creates one all look at the same list.
 */
export const useSpacesStore = defineStore('spaces', () => {
  const spaces = ref<Resource<Space[]>>(Resource.loading())
  /** On a member: the Spaces of its Root. They live there and are only read here. */
  const rootSpaces = ref<Resource<Space[]>>(Resource.loading())
  const options = ref<Resource<SpaceOptions>>(Resource.loading())

  const hasSpaces = computed(() => (spaces.value.data?.length ?? 0) > 0)

  /** `false` when this machine cannot create Spaces right now, whatever the reason. */
  const canCreate = computed(
    () => options.value.data?.supported === true && options.value.data.dockerAvailable,
  )

  async function load(): Promise<void> {
    try {
      spaces.value = Resource.success(await listSpaces())
    } catch (error) {
      spaces.value = Resource.error(messageOf(error), spaces.value.data)
    }
  }

  /** A Root that does not answer keeps the last list on screen, with the reason. */
  async function loadRoot(): Promise<void> {
    try {
      rootSpaces.value = Resource.success(await listRootSpaces())
    } catch (error) {
      rootSpaces.value = Resource.error(spaceProblemOf(error), rootSpaces.value.data)
    }
  }

  async function loadOptions(): Promise<void> {
    try {
      options.value = Resource.success(await getSpaceOptions())
    } catch (error) {
      options.value = Resource.error(messageOf(error), options.value.data)
    }
  }

  /** Throws when the Root refuses, so the caller can word the failure. */
  async function create(input: SpaceInput): Promise<Space> {
    const space = await createSpace(input)
    await load()
    return space
  }

  /** Throws when the Root refuses, so the caller can word the failure. */
  async function update(id: string, input: SpaceUpdate): Promise<void> {
    await updateSpace(id, input)
    await load()
  }

  async function remove(id: string): Promise<void> {
    await deleteSpace(id)
    await load()
  }

  return {
    spaces,
    rootSpaces,
    options,
    hasSpaces,
    canCreate,
    load,
    loadRoot,
    loadOptions,
    create,
    update,
    remove,
  }
})
