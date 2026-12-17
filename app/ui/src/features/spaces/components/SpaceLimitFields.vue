<script setup lang="ts">
import { useId } from 'vue'

import Chip from '@/shared/ui/Chip.vue'
import TextField from '@/shared/ui/TextField.vue'

import type { SpaceLimitErrors } from '../space-limits'
import type { FileKind } from '../spaces.api'
import { FILE_KIND_LABELS } from '../spaces.messages'

/**
 * What a Space accepts and how much. The same fields when a Space is created
 * and when it is edited, so the two can never ask for different things.
 */
defineProps<{ fileKinds: readonly FileKind[]; errors: SpaceLimitErrors }>()

const allowedKinds = defineModel<FileKind[]>('allowedKinds', { required: true })
const maxGigabytes = defineModel<string>('maxGigabytes', { required: true })
const maxFiles = defineModel<string>('maxFiles', { required: true })
const maxFileMegabytes = defineModel<string>('maxFileMegabytes', { required: true })

// The form that creates a Space and the one that edits it can be on screen at
// once, so the label cannot have a fixed id.
const kindsLabelId = useId()

function toggleKind(kind: FileKind): void {
  allowedKinds.value = allowedKinds.value.includes(kind)
    ? allowedKinds.value.filter((current) => current !== kind)
    : [...allowedKinds.value, kind]
}
</script>

<template>
  <div>
    <p :id="kindsLabelId" class="mb-2 text-body-sm text-fg-muted">Tipos de archivo</p>
    <div role="group" :aria-labelledby="kindsLabelId" class="flex flex-wrap gap-2">
      <Chip :selected="allowedKinds.length === 0" @click="allowedKinds = []">Cualquiera</Chip>
      <Chip
        v-for="kind in fileKinds"
        :key="kind"
        :selected="allowedKinds.includes(kind)"
        @click="toggleKind(kind)"
      >
        {{ FILE_KIND_LABELS[kind] }}
      </Chip>
    </div>
  </div>

  <div>
    <p class="mb-3 text-body-sm text-fg-muted">Límites. Déjalos vacíos para no poner límite.</p>
    <div class="grid gap-4 sm:grid-cols-3">
      <TextField
        v-model="maxGigabytes"
        label="Espacio máximo (GB)"
        placeholder="Sin límite"
        :error="errors.maxGigabytes"
      />
      <TextField
        v-model="maxFiles"
        label="Cantidad de archivos"
        placeholder="Sin límite"
        :error="errors.maxFiles"
      />
      <TextField
        v-model="maxFileMegabytes"
        label="Tamaño por archivo (MB)"
        placeholder="Sin límite"
        :error="errors.maxFileMegabytes"
      />
    </div>
  </div>
</template>
