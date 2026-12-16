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
    class="inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-lg border text-sm font-medium text-zinc-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50"
    :class="[
      showLabel ? 'px-3' : 'size-9',
      {
        'border-transparent enabled:hover:bg-zinc-100': variant === 'quiet',
        'border-zinc-200 bg-white enabled:hover:bg-zinc-50': variant === 'outline',
        'border-transparent bg-zinc-100 enabled:hover:bg-zinc-200': variant === 'soft',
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
