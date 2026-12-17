import { defineStore } from 'pinia'
import { ref } from 'vue'

import { messageOf, Resource } from '@/shared/lib/resource'

import { listFiles, listStorages } from './files.api'
import type { FileEntry, Storage } from './files.models'

/** The files of the cubicle and the storages that hold them, read together. */
export interface FileLibrary {
  storages: Storage[]
  files: FileEntry[]
}

export const useFilesStore = defineStore('files', () => {
  const library = ref<Resource<FileLibrary>>(Resource.loading())

  async function load(): Promise<void> {
    try {
      const [storages, files] = await Promise.all([listStorages(), listFiles()])

      library.value = Resource.success({ storages, files })
    } catch (error) {
      library.value = Resource.error(messageOf(error), library.value.data)
    }
  }

  return { library, load }
})
