<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { FILE_KIND_LABELS } from '@/features/spaces'
import { formatBytes } from '@/shared/lib/format'
import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Drawer from '@/shared/ui/Drawer.vue'

import { kindOfFileName } from '../files.kinds'
import type { Storage } from '../files.models'
import { cancelUpload, createUploadTask, startUpload, type UploadTask } from '../files.upload'

const props = defineProps<{ open: boolean; storages: Storage[] }>()
const emit = defineEmits<{ close: [] }>()

const tasks = ref<UploadTask[]>([])
const storageId = ref('')
const dragging = ref(false)

const readyStorages = computed(() => props.storages.filter((storage) => storage.state === 'ready'))
const storage = computed(
  () => readyStorages.value.find((item) => item.id === storageId.value) ?? null,
)
const waiting = computed(() =>
  tasks.value.filter((task) => task.state === 'pending' || task.state === 'canceled'),
)
const hasActive = computed(() =>
  tasks.value.some((task) => task.state === 'uploading' || task.state === 'canceling'),
)

watch(
  readyStorages,
  (available) => {
    if (!available.some((item) => item.id === storageId.value)) {
      storageId.value = available[0]?.id ?? ''
    }
  },
  { immediate: true },
)

function addFiles(files: FileList | File[]): void {
  const existing = new Set(
    tasks.value.map((task) => `${task.file.name}:${task.file.size}:${task.file.lastModified}`),
  )

  for (const file of Array.from(files)) {
    const key = `${file.name}:${file.size}:${file.lastModified}`
    if (!existing.has(key)) {
      tasks.value.push(createUploadTask(file))
      existing.add(key)
    }
  }
}

function choose(event: Event): void {
  const input = event.target as HTMLInputElement
  if (input.files) addFiles(input.files)
  input.value = ''
}

function drop(event: DragEvent): void {
  dragging.value = false
  if (event.dataTransfer?.files) addFiles(event.dataTransfer.files)
}

function warningOf(task: UploadTask): string | null {
  const destination = storage.value
  if (!destination || destination.allowedKinds.length === 0) return null

  const kind = kindOfFileName(task.file.name)
  return destination.allowedKinds.includes(kind)
    ? null
    : `Este espacio no admite ${FILE_KIND_LABELS[kind].toLowerCase()}. La API decidirá al iniciar.`
}

async function uploadWaiting(): Promise<void> {
  const destination = storage.value
  if (!destination) return

  await Promise.all(waiting.value.map((task) => startUpload(task, destination)))
}

function retry(task: UploadTask): void {
  const destination = storage.value
  if (destination) void startUpload(task, destination)
}
</script>

<template>
  <Drawer
    :open="open"
    title="Subir archivos"
    subtitle="Llegan primero al buzón del Root y después se entregan al espacio."
    width="min(42rem, 100vw)"
    @close="emit('close')"
  >
    <div class="flex flex-1 flex-col gap-6 overflow-y-auto px-5 py-5">
      <label class="flex flex-col gap-2 text-body-sm text-fg">
        <span class="text-label-lg">Espacio de destino</span>
        <select
          v-model="storageId"
          class="h-11 rounded-sm border border-line bg-panel px-3 text-body-md text-fg"
        >
          <option
            v-for="item in storages"
            :key="item.id"
            :value="item.id"
            :disabled="item.state !== 'ready'"
          >
            {{ item.name }} · {{ item.deviceName
            }}{{ item.state === 'ready' ? '' : ' · No disponible' }}
          </option>
        </select>
      </label>

      <dl v-if="storage" class="grid gap-3 rounded-lg bg-surface p-4 text-body-sm sm:grid-cols-2">
        <div>
          <dt class="text-fg-subtle">Equipo</dt>
          <dd class="text-fg">{{ storage.deviceName }}</dd>
        </div>
        <div>
          <dt class="text-fg-subtle">Espacio libre</dt>
          <dd class="text-fg">
            {{
              storage.availableBytes === null ? 'Sin informar' : formatBytes(storage.availableBytes)
            }}
          </dd>
        </div>
        <div class="sm:col-span-2">
          <dt class="text-fg-subtle">Tipos admitidos</dt>
          <dd class="text-fg">
            {{
              storage.allowedKinds.length === 0
                ? 'Cualquier tipo de archivo'
                : storage.allowedKinds.map((kind) => FILE_KIND_LABELS[kind]).join(', ')
            }}
          </dd>
        </div>
      </dl>

      <label
        class="grid min-h-36 cursor-pointer place-items-center rounded-lg border border-dashed px-5 py-8 text-center transition-colors"
        :class="dragging ? 'border-accent bg-surface' : 'border-line'"
        @dragenter.prevent="dragging = true"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="drop"
      >
        <span>
          <strong class="block text-title-sm text-fg">Arrastra archivos aquí</strong>
          <span class="mt-1 block text-body-sm text-fg-muted"
            >o pulsa para elegir uno o varios</span
          >
        </span>
        <input type="file" multiple class="sr-only" @change="choose" />
      </label>

      <ul v-if="tasks.length > 0" class="flex flex-col gap-3">
        <li
          v-for="task in tasks"
          :key="task.id"
          class="flex flex-col gap-2 rounded-lg bg-surface p-4"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="truncate text-body-md text-fg">{{ task.file.name }}</p>
              <p class="text-body-sm text-fg-muted">{{ formatBytes(task.file.size) }}</p>
            </div>
            <span class="shrink-0 text-label-md text-fg-muted">
              {{
                task.state === 'completed'
                  ? 'En el buzón'
                  : task.state === 'failed'
                    ? 'Falló'
                    : task.state === 'canceling'
                      ? 'Cancelando…'
                      : task.state === 'canceled'
                        ? 'Cancelada'
                        : task.state === 'uploading'
                          ? `${task.progress} %`
                          : 'Pendiente'
              }}
            </span>
          </div>

          <div class="h-1.5 overflow-hidden rounded-full bg-panel" aria-hidden="true">
            <div
              class="h-full rounded-full bg-accent transition-all"
              :style="{ width: `${task.progress}%` }"
            />
          </div>

          <p v-if="warningOf(task)" class="text-body-sm text-fg-muted">{{ warningOf(task) }}</p>
          <Alert v-if="task.error" :message="task.error" />
          <p v-if="task.state === 'completed'" class="text-body-sm text-fg-muted">
            Cubik lo entregará al espacio.
            <RouterLink class="text-accent underline" :to="{ name: 'deliveries' }">
              Ver la entrega
            </RouterLink>
          </p>

          <div class="flex justify-end gap-2">
            <Button v-if="task.state === 'uploading'" variant="text" @click="cancelUpload(task)">
              Cancelar
            </Button>
            <Button
              v-else-if="task.state === 'failed' || task.state === 'canceled'"
              variant="text"
              @click="retry(task)"
            >
              Reintentar
            </Button>
          </div>
        </li>
      </ul>
    </div>

    <template #actions>
      <Button variant="text" @click="emit('close')">Cerrar</Button>
      <Button :disabled="!storage || waiting.length === 0 || hasActive" @click="uploadWaiting">
        Subir {{ waiting.length || '' }}
      </Button>
    </template>
  </Drawer>
</template>
