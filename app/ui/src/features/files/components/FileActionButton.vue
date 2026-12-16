<script setup lang="ts">
import type { FileIconName } from './icons'
import FileIcon from './FileIcon.vue'

withDefaults(
  defineProps<{
    label: string
    icon: FileIconName
    showLabel?: boolean
    variant?: 'quiet' | 'outline' | 'soft'
    disabled?: boolean
  }>(),
  { variant: 'quiet' },
)

defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
  <button
    type="button"
    class="inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-sm border text-label-lg text-fg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg disabled:opacity-50"
    :class="[
      showLabel ? 'px-3' : 'size-9',
      {
        'border-transparent enabled:hover:bg-surface': variant === 'quiet',
        'border-line bg-panel enabled:hover:bg-surface': variant === 'outline',
        'border-transparent bg-surface enabled:hover:bg-canvas': variant === 'soft',
      },
    ]"
    :aria-label="showLabel ? undefined : label"
    :title="showLabel ? undefined : label"
    :disabled="disabled"
    @click="$emit('click', $event)"
  >
    <FileIcon :name="icon" class="size-4" />
    <span v-if="showLabel">{{ label }}</span>
  </button>
</template>
