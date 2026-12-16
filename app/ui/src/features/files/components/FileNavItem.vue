<script setup lang="ts">
import type { FileIconName } from './icons'
import FileIcon from './FileIcon.vue'

defineProps<{
  label: string
  icon: FileIconName
  href?: string
  active?: boolean
}>()

defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
  <li>
    <component
      :is="href ? 'a' : 'button'"
      :href="href"
      :type="href ? undefined : 'button'"
      :aria-current="active ? 'page' : undefined"
      class="flex w-full items-center gap-3 rounded-sm px-3 py-2.5 text-left text-body-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
      :class="active ? 'bg-accent text-on-accent' : 'text-fg-muted hover:bg-surface'"
      @click="$emit('click', $event)"
    >
      <FileIcon :name="icon" />
      <span class="min-w-0 wrap-break-word">{{ label }}</span>
    </component>
  </li>
</template>
