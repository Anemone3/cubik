<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { FileKind } from '@/features/spaces'
import { useLive } from '@/shared/composables/useLive'
import { formatBytes } from '@/shared/lib/format'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Chip from '@/shared/ui/Chip.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import PageHeader from '@/shared/ui/PageHeader.vue'

import FileKindCard from '../components/FileKindCard.vue'
import FileSelectionBar from '../components/FileSelectionBar.vue'
import FileSortControls from '../components/FileSortControls.vue'
import FileTable from '../components/FileTable.vue'
import FileToolbar from '../components/FileToolbar.vue'
import StorageUsageBar from '../components/StorageUsageBar.vue'
import UploadDrawer from '../components/UploadDrawer.vue'
import { HttpError } from '@/shared/lib/http'
import {
  fileContentUrl,
  filePreviewUrl,
  listTrash,
  moveFile,
  renameFile,
  restoreFile,
  trashFile,
} from '../files.api'
import { FILE_KINDS } from '../files.kinds'
import {
  filterFiles,
  isPreviewableImage,
  sortFiles,
  summarize,
  type FileEntry,
  type FileSort,
  type TrashEntry,
} from '../files.models'
import { useFilesStore } from '../files.store'

const store = useFilesStore()

useLive(store.load, ['files.changed'])

const SORT_OPTIONS: { value: FileSort; label: string }[] = [
  { value: 'modified', label: 'Modificado' },
  { value: 'uploaded', label: 'Subido' },
  { value: 'name', label: 'Nombre' },
  { value: 'size', label: 'Tamaño' },
]

/** `null` means every storage. */
const storageId = ref<string | null>(null)
/** `null` means every kind. Set from the cards, which double as a filter. */
const kind = ref<FileKind | null>(null)
const query = ref('')
const sort = ref<string>('modified')
const selected = ref<string[]>([])
const viewed = ref<FileEntry | null>(null)
const uploadOpen = ref(false)
const previewFailed = ref(false)
const originalFailed = ref(false)

watch(viewed, () => {
  previewFailed.value = false
  originalFailed.value = false
})

const storages = computed(() => store.library.data?.storages ?? [])
const readyStorages = computed(() => storages.value.filter((storage) => storage.state === 'ready'))
const files = computed(() => store.library.data?.files ?? [])

/** The numbers describe the chosen storage, whatever the list is narrowed to. */
const summary = computed(() =>
  summarize(
    storageId.value === null
      ? storages.value
      : storages.value.filter((storage) => storage.id === storageId.value),
    filterFiles(files.value, { storageId: storageId.value, kind: null, query: '' }),
  ),
)

const visibleFiles = computed(() =>
  sortFiles(
    filterFiles(files.value, { storageId: storageId.value, kind: kind.value, query: query.value }),
    sort.value as FileSort,
  ),
)

// An action applies to what is on screen, so a file that a filter hides
// leaves the selection.
watch(visibleFiles, (visible) => {
  const ids = new Set(visible.map((file) => file.id))

  selected.value = selected.value.filter((id) => ids.has(id))
})

// A kind the chosen storage does not have would leave an empty list behind.
watch(storageId, () => {
  if (kind.value && !summary.value.byKind.some((usage) => usage.kind === kind.value)) {
    kind.value = null
  }
})

const allSelected = computed({
  get: () => visibleFiles.value.length > 0 && selected.value.length === visibleFiles.value.length,
  set: (all: boolean) => {
    selected.value = all ? visibleFiles.value.map((file) => file.id) : []
  },
})

const usedLabel = computed(() =>
  summary.value.capacityBytes === null
    ? `${formatBytes(summary.value.usedBytes)} usados`
    : `${formatBytes(summary.value.usedBytes)} de ${formatBytes(summary.value.capacityBytes)} usados`,
)

const section = ref<'files' | 'trash'>('files')
const trash = ref<TrashEntry[]>([])
const busy = ref(false)
const actionMessage = ref('')

const CODE_MESSAGE: Record<string, string> = {
  name_taken: 'Ya existe un archivo con ese nombre.',
  filename_invalid: 'Ese nombre no es válido.',
  path_invalid: 'Esa carpeta no es válida.',
  path_symlink: 'La ruta atraviesa un enlace simbólico y no se puede usar.',
  target_not_file: 'Solo se puede operar sobre archivos.',
  owner_offline: 'El equipo dueño está apagado.',
  owner_outdated: 'El equipo dueño necesita actualizar Cubik.',
  move_unsupported: 'Este sistema de archivos no permite mover sin riesgo de sobrescribir.',
  trash_not_found: 'Ese archivo ya no está en la papelera.',
}

function messageOfAction(error: unknown): string {
  if (
    error instanceof HttpError &&
    error.body &&
    typeof error.body === 'object' &&
    'code' in error.body
  ) {
    const code = String((error.body as { code: unknown }).code)
    return CODE_MESSAGE[code] ?? `No se pudo completar la acción (${code}).`
  }
  return error instanceof Error ? error.message : 'No se pudo completar la acción.'
}

async function runAction(action: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = true
  actionMessage.value = ''
  try {
    await action()
  } catch (error) {
    actionMessage.value = messageOfAction(error)
  } finally {
    busy.value = false
  }
}

function askRename(file: FileEntry): void {
  const name = window.prompt('Nuevo nombre', file.name)
  if (name === null || name === file.name) return
  void runAction(async () => {
    await renameFile(file.id, name)
    await store.load()
  })
}

function askMove(file: FileEntry): void {
  const folder = window.prompt('Carpeta dentro del mismo espacio (puede ser nueva)', file.folder)
  if (folder === null || folder === file.folder) return
  void runAction(async () => {
    await moveFile(file.id, folder)
    await store.load()
  })
}

function sendToTrash(file: FileEntry): void {
  if (!window.confirm(`¿Enviar «${file.name}» a la papelera?`)) return
  void runAction(async () => {
    await trashFile(file.id)
    selected.value = selected.value.filter((id) => id !== file.id)
    await store.load()
  })
}

function trashSelected(): void {
  const ids = [...selected.value]
  if (!window.confirm(`¿Enviar ${ids.length} archivo(s) a la papelera?`)) return
  void runAction(async () => {
    const failures = new Map<string, number>()
    try {
      for (const id of ids) {
        try {
          await trashFile(id)
          selected.value = selected.value.filter((selectedId) => selectedId !== id)
        } catch (error) {
          const message = messageOfAction(error)
          failures.set(message, (failures.get(message) ?? 0) + 1)
        }
      }
      if (failures.size > 0) {
        const detail = [...failures].map(([message, count]) => `${count}× ${message}`).join(' ')
        actionMessage.value = `${[...failures.values()].reduce((total, count) => total + count, 0)} archivo(s) no se enviaron a la papelera. ${detail}`
      }
    } finally {
      await store.load()
    }
  })
}

function showTrash(): void {
  section.value = 'trash'
  void runAction(async () => {
    trash.value = await listTrash()
  })
}

function restore(entry: TrashEntry): void {
  void runAction(async () => {
    await restoreFile(entry.id)
    trash.value = await listTrash()
    await store.load()
  })
}
</script>

<template>
  <div class="mx-auto flex max-w-5xl flex-col gap-8">
    <PageHeader title="Archivos" subtitle="Lo que guarda el cubículo, por tipo y por espacio.">
      <template #actions>
        <Button variant="text" :disabled="busy" @click="showTrash">Papelera</Button>
        <Button
          :disabled="readyStorages.length === 0"
          :title="
            readyStorages.length === 0 ? 'No hay espacios listos para recibir archivos' : undefined
          "
          @click="uploadOpen = true"
        >
          <template #icon><Icon :path="ICON.upload" /></template>
          Subir
        </Button>
      </template>
    </PageHeader>

    <AsyncSection :resource="store.library" :retry="store.load">
      <template #default>
        <div v-if="section === 'files'" class="flex flex-col gap-10">
          <div role="group" aria-label="Espacio" class="flex flex-wrap gap-2">
            <Chip :selected="storageId === null" @click="storageId = null">Todos</Chip>
            <Chip
              v-for="storage in storages"
              :key="storage.id"
              :selected="storageId === storage.id"
              @click="storageId = storage.id"
            >
              {{ storage.name }}
            </Chip>
          </div>

          <section class="flex flex-col gap-4">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 class="text-title-md text-fg">Almacenamiento</h2>
              <p class="text-body-md text-fg-muted">{{ usedLabel }}</p>
            </div>

            <StorageUsageBar :summary="summary" />

            <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <li v-for="usage in summary.byKind" :key="usage.kind">
                <FileKindCard
                  :usage="usage"
                  :selected="kind === usage.kind"
                  @toggle="kind = kind === usage.kind ? null : usage.kind"
                />
              </li>
            </ul>
          </section>

          <section class="flex flex-col gap-4">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 class="text-title-md text-fg">Archivos</h2>
              <p class="text-body-md text-fg-muted">
                {{ visibleFiles.length }} de {{ summary.files }}
              </p>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <FileToolbar
                v-model="query"
                search-label="Buscar archivos por nombre"
                placeholder="Buscar por nombre"
              />
              <FileSortControls
                v-model="sort"
                v-model:selected="allSelected"
                sort-label="Ordenar por"
                selection-label="Seleccionar todos los archivos de la lista"
                :options="SORT_OPTIONS"
                :indeterminate="selected.length > 0 && !allSelected"
                :selection-disabled="visibleFiles.length === 0"
              />
            </div>

            <p
              v-if="visibleFiles.length === 0"
              class="rounded-lg border border-dashed border-line px-6 py-10 text-center text-body-md text-fg-muted"
            >
              Ningún archivo coincide con lo que buscas.
            </p>
            <FileTable
              v-else
              v-model:selected="selected"
              :files="visibleFiles"
              :storages="storages"
              @view="viewed = $event"
              @rename="askRename"
              @move="askMove"
              @trash="sendToTrash"
            />
          </section>

          <FileSelectionBar
            v-if="selected.length > 0"
            :count="selected.length"
            :busy="busy"
            @trash="trashSelected"
            @clear="selected = []"
          />
        </div>

        <section v-else class="flex flex-col gap-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-title-md text-fg">Papelera</h2>
              <p class="text-body-md text-fg-muted">Los archivos siguen ocupando espacio.</p>
            </div>
            <Button variant="text" @click="section = 'files'">Volver a Archivos</Button>
          </div>
          <p
            v-if="trash.length === 0"
            class="rounded-lg border border-dashed border-line p-8 text-center text-fg-muted"
          >
            La papelera está vacía.
          </p>
          <ul v-else class="divide-y divide-line-subtle rounded-lg bg-surface">
            <li
              v-for="entry in trash"
              :key="entry.id"
              class="flex items-center justify-between gap-4 p-4"
            >
              <div class="min-w-0">
                <p class="truncate text-fg">{{ entry.name }}</p>
                <p class="truncate text-body-sm text-fg-muted">
                  {{ entry.folder || 'Raíz del espacio' }} · {{ formatBytes(entry.sizeBytes) }}
                </p>
              </div>
              <Button variant="text" :disabled="busy" @click="restore(entry)">Restaurar</Button>
            </li>
          </ul>
        </section>

        <p
          v-if="actionMessage"
          role="alert"
          class="rounded-sm bg-danger-soft p-3 text-body-md text-danger"
        >
          {{ actionMessage }}
        </p>
      </template>
    </AsyncSection>

    <UploadDrawer :open="uploadOpen" :storages="storages" @close="uploadOpen = false" />

    <div
      v-if="viewed"
      class="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      :aria-label="`Vista de ${viewed.name}`"
      @click.self="viewed = null"
    >
      <div
        class="flex max-h-full w-full max-w-4xl flex-col gap-4 overflow-auto rounded-lg bg-panel p-4"
      >
        <div class="flex items-center justify-between gap-4">
          <h2 class="truncate text-title-md text-fg">{{ viewed.name }}</h2>
          <Button variant="text" @click="viewed = null">Cerrar</Button>
        </div>
        <img
          v-if="isPreviewableImage(viewed) && !previewFailed"
          :src="filePreviewUrl(viewed.id, 'medium', viewed.version)"
          :alt="viewed.name"
          class="max-h-[75vh] w-full object-contain"
          @error="previewFailed = true"
        />
        <img
          v-else-if="isPreviewableImage(viewed) && !originalFailed"
          :src="fileContentUrl(viewed.id)"
          :alt="viewed.name"
          class="max-h-[75vh] w-full object-contain"
          @error="originalFailed = true"
        />
        <div
          v-else-if="viewed.kind === 'images'"
          class="grid min-h-64 place-items-center rounded-lg bg-surface text-fg-muted"
        >
          <Icon :path="FILE_KINDS[viewed.kind].iconPath" class="size-16" />
        </div>
        <a
          v-if="viewed.kind === 'images'"
          :href="fileContentUrl(viewed.id)"
          target="_blank"
          rel="noopener"
          class="self-end text-body-md text-fg underline"
        >
          Abrir original
        </a>
        <video
          v-else-if="viewed.kind === 'videos'"
          :src="fileContentUrl(viewed.id)"
          class="max-h-[75vh] w-full bg-black"
          controls
          autoplay
        />
        <audio
          v-else-if="viewed.kind === 'audio'"
          :src="fileContentUrl(viewed.id)"
          class="w-full"
          controls
          autoplay
        />
      </div>
    </div>
  </div>
</template>
