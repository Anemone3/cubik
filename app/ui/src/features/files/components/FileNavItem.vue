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
      class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      :class="
        active
          ? 'bg-emerald-100/70 font-semibold text-emerald-950'
          : 'text-zinc-700 hover:bg-zinc-100'
      "
      @click="$emit('click', $event)"
    >
      <FileIcon :name="icon" />
      <span class="min-w-0 wrap-break-word">{{ label }}</span>
    </component>
  </li>
</template>
