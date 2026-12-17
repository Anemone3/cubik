<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'

import { formatBytes } from '@/shared/lib/format'
import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Drawer from '@/shared/ui/Drawer.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Modal from '@/shared/ui/Modal.vue'

import { followSpaceLogs, type Space } from '../spaces.api'
import { FILE_KIND_LABELS, SPACE_STATE_LABELS, spaceProblemOf } from '../spaces.messages'
import { useSpacesStore } from '../spaces.store'
import SpaceConsole from './SpaceConsole.vue'
import SpaceEditor from './SpaceEditor.vue'

/**
 * `readonly` is for a Space that lives on another machine, like the ones of
 * the Root seen from a member: it is shown, and changed only where it lives.
 */
const props = defineProps<{ space: Space; readonly?: boolean }>()

const store = useSpacesStore()

const lines = ref<string[]>([])
const isLogOpen = ref(false)
const isFollowing = ref(false)
const isConfirmingRemoval = ref(false)
const isEditing = ref(false)
const error = ref<string | null>(null)

let logs: AbortController | undefined

const kinds = computed(() =>
  props.space.allowedKinds.length === 0
    ? 'Cualquier tipo de archivo'
    : props.space.allowedKinds.map((kind) => FILE_KIND_LABELS[kind]).join(', '),
)

/** Only the limits that were set: an absent limit is not worth a line. */
const limits = computed(() =>
  [
    props.space.maxBytes !== null && `Hasta ${formatBytes(props.space.maxBytes)}`,
    props.space.maxFiles !== null && `Hasta ${props.space.maxFiles.toLocaleString('es')} archivos`,
    props.space.maxFileBytes !== null && `${formatBytes(props.space.maxFileBytes)} por archivo`,
  ].filter((limit) => limit !== false),
)

/** How full the disk under the folder is. `null` while the Space cannot say. */
const diskUsedPercent = computed(() => {
  const usage = props.space.usage

  if (!usage || usage.totalBytes <= 0) return null

  const used = ((usage.totalBytes - usage.availableBytes) / usage.totalBytes) * 100

  return Math.round(Math.min(100, Math.max(0, used)))
})

function closeLog(): void {
  logs?.abort()
  isLogOpen.value = false
}

async function toggleLog(): Promise<void> {
  if (isLogOpen.value) return closeLog()

  logs = new AbortController()
  lines.value = []
  isLogOpen.value = true
  isFollowing.value = true

  // Ends when the Space stops or the log is closed. Neither is an error here.
  await followSpaceLogs(props.space.id, (line) => lines.value.push(line), logs.signal).catch(
    () => undefined,
  )

  isFollowing.value = false
}

async function remove(): Promise<void> {
  isConfirmingRemoval.value = false
  error.value = null
  closeLog()

  try {
    await store.remove(props.space.id)
  } catch (failure) {
    error.value = spaceProblemOf(failure)
  }
}

onUnmounted(() => logs?.abort())
</script>

<template>
  <article class="flex flex-col gap-4 rounded-lg bg-surface p-5">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-4">
        <span
          class="flex size-10 shrink-0 items-center justify-center rounded-full"
          :class="space.state === 'ready' ? 'bg-accent text-on-accent' : 'bg-panel text-fg-muted'"
        >
          <Icon :path="ICON.hardDrive" />
        </span>
        <div class="min-w-0">
          <h3 class="truncate text-title-md text-fg">{{ space.name }}</h3>
          <p class="text-body-sm break-all text-fg-muted">{{ space.path }}</p>
        </div>
      </div>

      <!-- Text plus colour, so the state never depends on colour alone. -->
      <span
        class="rounded-full border px-3 py-1 text-label-md"
        :class="
          space.state === 'failed'
            ? 'border-error-line bg-error-container text-error'
            : 'border-line text-fg-muted'
        "
      >
        {{ SPACE_STATE_LABELS[space.state] }}
      </span>
    </header>

    <dl class="grid gap-x-6 gap-y-2 text-body-sm sm:grid-cols-2">
      <div>
        <dt class="text-fg-subtle">Acepta</dt>
        <dd class="text-fg">{{ kinds }}</dd>
      </div>
      <div>
        <dt class="text-fg-subtle">Límites</dt>
        <dd class="text-fg">{{ limits.length > 0 ? limits.join(' · ') : 'Sin límites' }}</dd>
      </div>
    </dl>

    <div v-if="space.usage" class="flex flex-col gap-1.5 text-body-sm">
      <div class="flex flex-wrap justify-between gap-x-4">
        <span class="text-fg-subtle">Disco</span>
        <span class="text-fg">
          {{ formatBytes(space.usage.availableBytes) }} libres de
          {{ formatBytes(space.usage.totalBytes) }}
        </span>
      </div>
      <!-- The text above already says it, so the bar is decoration for a reader. -->
      <div
        v-if="diskUsedPercent !== null"
        class="h-1.5 overflow-hidden rounded-full bg-panel"
        aria-hidden="true"
      >
        <div class="h-full rounded-full bg-accent" :style="{ width: `${diskUsedPercent}%` }" />
      </div>
    </div>

    <Alert v-if="error" :message="error" />

    <SpaceConsole v-if="isLogOpen" :lines="lines" :busy="isFollowing && lines.length === 0" />

    <footer v-if="!readonly" class="flex flex-wrap gap-2">
      <Button variant="outlined" @click="isEditing = true">Editar</Button>
      <Button variant="text" @click="toggleLog">
        {{ isLogOpen ? 'Ocultar registro' : 'Ver registro' }}
      </Button>
      <Button variant="text" @click="isConfirmingRemoval = true">Quitar espacio</Button>
    </footer>

    <Drawer
      :open="isEditing"
      :title="`Editar «${space.name}»`"
      subtitle="Cambia el nombre, qué se puede guardar y cuánto."
      width="min(36rem, 100vw)"
      @close="isEditing = false"
    >
      <div class="flex-1 overflow-y-auto px-5 py-5">
        <!-- Mounted on open, so the form always starts from what the Space has. -->
        <SpaceEditor
          v-if="isEditing"
          :space="space"
          @saved="isEditing = false"
          @cancel="isEditing = false"
        />
      </div>
    </Drawer>

    <Modal
      :open="isConfirmingRemoval"
      :title="`Quitar «${space.name}»`"
      @close="isConfirmingRemoval = false"
    >
      <p class="text-body-md text-fg-muted">
        Cubik dejará de usar este espacio. La carpeta y los archivos que tenga se quedan en tu
        disco, sin cambios.
      </p>
      <template #actions>
        <Button variant="text" @click="isConfirmingRemoval = false">Cancelar</Button>
        <Button @click="remove">Quitar espacio</Button>
      </template>
    </Modal>
  </article>
</template>
