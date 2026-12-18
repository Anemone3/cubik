<script setup lang="ts">
import { computed, ref } from 'vue'

import { formatBytes } from '@/shared/lib/format'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

import { fileContentUrl, filePreviewUrl } from '../files.api'
import { FILE_KINDS } from '../files.kinds'
import { isPreviewableImage, type FileEntry, type Storage } from '../files.models'
import FileActionButton from './FileActionButton.vue'
import FileCheckbox from './FileCheckbox.vue'

/** The files as rows. Filtering and ordering belong to whoever hands them over. */
const props = defineProps<{ files: FileEntry[]; storages: Storage[] }>()
const emit = defineEmits<{
  view: [file: FileEntry]
  rename: [file: FileEntry]
  move: [file: FileEntry]
  trash: [file: FileEntry]
}>()

function canView(file: FileEntry): boolean {
  const extension = file.extension ?? ''

  return (
    isPreviewableImage(file) ||
    (file.kind === 'videos' && ['mp4', 'webm'].includes(extension)) ||
    (file.kind === 'audio' && ['mp3', 'wav', 'ogg', 'flac'].includes(extension))
  )
}

/** The ids of the selected files. */
const selected = defineModel<string[]>('selected', { required: true })

const failedThumbnails = ref(new Set<string>())

function thumbnailKey(file: FileEntry): string {
  return `${file.id}:${file.version}`
}

function thumbnailFailed(file: FileEntry): void {
  failedThumbnails.value = new Set(failedThumbnails.value).add(thumbnailKey(file))
}

const storageNames = computed(
  () => new Map(props.storages.map((storage) => [storage.id, storage.name])),
)

const date = new Intl.DateTimeFormat('es', { dateStyle: 'medium' })

const STATE_LABEL = {
  live: 'En vivo',
  cached: 'En caché',
  preview: 'Solo vista previa',
  unavailable: 'No disponible',
} as const

function toggle(id: string, checked: boolean): void {
  selected.value = checked
    ? [...selected.value, id]
    : selected.value.filter((other) => other !== id)
}
</script>

<template>
  <div class="overflow-x-auto rounded-lg bg-surface">
    <table class="w-full min-w-[40rem] border-collapse text-left text-body-md">
      <thead class="text-label-md text-fg-subtle">
        <tr class="border-b border-line-subtle">
          <th scope="col" class="w-10 py-3 pl-4"><span class="sr-only">Seleccionar</span></th>
          <th scope="col" class="px-3 py-3 font-medium">Nombre</th>
          <th scope="col" class="px-3 py-3 font-medium">Tipo</th>
          <th scope="col" class="px-3 py-3 text-right font-medium">Tamaño</th>
          <th scope="col" class="hidden px-3 py-3 font-medium lg:table-cell">Subido</th>
          <th scope="col" class="px-3 py-3 font-medium">Modificado</th>
          <th scope="col" class="hidden px-3 py-3 font-medium md:table-cell">Categoría</th>
          <th scope="col" class="px-3 py-3 font-medium">Estado</th>
          <th scope="col" class="py-3 pr-4 pl-3 font-medium">Espacio</th>
          <th scope="col" class="py-3 pr-4 pl-3 text-right font-medium">Acciones</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="file in files"
          :key="file.id"
          class="border-b border-line-subtle last:border-b-0"
          :class="{ 'bg-panel': selected.includes(file.id) }"
        >
          <td class="py-3 pl-4 align-middle">
            <FileCheckbox
              :model-value="selected.includes(file.id)"
              :label="`Seleccionar ${file.name}`"
              @update:model-value="toggle(file.id, $event)"
            />
          </td>
          <th scope="row" class="max-w-64 px-3 py-3 font-normal">
            <span class="flex items-center gap-3">
              <span
                class="flex size-8 shrink-0 items-center justify-center rounded-sm bg-panel text-fg-muted"
              >
                <img
                  v-if="isPreviewableImage(file) && !failedThumbnails.has(thumbnailKey(file))"
                  :src="filePreviewUrl(file.id, 'thumb', file.version)"
                  :alt="''"
                  loading="lazy"
                  class="size-8 rounded-sm object-cover"
                  @error="thumbnailFailed(file)"
                />
                <Icon v-else :path="FILE_KINDS[file.kind].iconPath" class="size-4" />
              </span>
              <span class="min-w-0">
                <span class="block truncate text-fg" :title="file.name">{{ file.name }}</span>
                <span v-if="file.folder" class="block truncate text-body-sm text-fg-subtle">
                  {{ file.folder }}
                </span>
              </span>
            </span>
          </th>
          <td class="px-3 py-3 text-fg-muted uppercase">{{ file.extension ?? '—' }}</td>
          <td class="px-3 py-3 text-right whitespace-nowrap text-fg-muted tabular-nums">
            {{ formatBytes(file.sizeBytes) }}
          </td>
          <td class="hidden px-3 py-3 whitespace-nowrap text-fg-muted lg:table-cell">
            {{ date.format(file.uploadedAt) }}
          </td>
          <td class="px-3 py-3 whitespace-nowrap text-fg-muted">
            {{ date.format(file.modifiedAt) }}
          </td>
          <td class="hidden px-3 py-3 md:table-cell">
            <span class="flex items-center gap-2 text-fg-muted">
              <span class="size-2 rounded-full" :class="FILE_KINDS[file.kind].fill" />
              {{ FILE_KINDS[file.kind].label }}
            </span>
          </td>
          <td class="px-3 py-3 whitespace-nowrap text-fg-muted">
            {{ STATE_LABEL[file.state] }}
          </td>
          <td class="py-3 pr-4 pl-3 whitespace-nowrap text-fg-muted">
            {{ storageNames.get(file.storageId) ?? '—' }}
          </td>
          <td class="py-3 pr-4 pl-3">
            <div class="flex justify-end gap-1">
              <FileActionButton
                v-if="canView(file)"
                label="Ver"
                icon="search"
                @click="emit('view', file)"
              />
              <FileActionButton label="Renombrar" icon="ellipsis" @click="emit('rename', file)" />
              <FileActionButton label="Mover" icon="folder" @click="emit('move', file)" />
              <FileActionButton
                label="Enviar a la papelera"
                icon="trash"
                @click="emit('trash', file)"
              />
              <a
                :href="fileContentUrl(file.id)"
                :download="file.name"
                class="inline-flex size-9 items-center justify-center rounded-sm hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
                :aria-label="`Descargar ${file.name}`"
                :title="`Descargar ${file.name}`"
              >
                <Icon :path="ICON.download" class="size-4" />
              </a>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
