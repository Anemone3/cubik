<script setup lang="ts">
import Button from '@/shared/ui/Button.vue'

import FileActionButton from './FileActionButton.vue'

/**
 * What can be done with the selected files, kept in view while the list
 * scrolls. The actions wait for the backend: they show, and cannot be pressed.
 */
defineProps<{ count: number; busy?: boolean }>()

defineEmits<{ clear: []; trash: [] }>()

const PENDING = 'todavía no disponible'
</script>

<template>
  <div
    role="toolbar"
    aria-label="Acciones sobre la selección"
    class="sticky bottom-4 z-10 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-full border border-line bg-panel py-2 pr-2 pl-5 shadow-lg"
  >
    <span class="text-label-lg text-fg" aria-live="polite">
      {{ count }} {{ count === 1 ? 'seleccionado' : 'seleccionados' }}
    </span>
    <span class="mx-1 h-6 w-px bg-line" />
    <FileActionButton icon="download" :label="`Descargar (${PENDING})`" disabled />
    <FileActionButton icon="share" :label="`Compartir (${PENDING})`" disabled />
    <FileActionButton
      icon="trash"
      label="Enviar a la papelera"
      :disabled="busy"
      @click="$emit('trash')"
    />
    <Button variant="text" @click="$emit('clear')">Quitar selección</Button>
  </div>
</template>
