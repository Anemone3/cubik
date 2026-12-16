<script setup lang="ts">
import FileIcon from './FileIcon.vue'

defineProps<{ label: string }>()
</script>

<template>
  <span
    class="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-700"
  >
    <FileIcon name="lock" class="size-3.5" />
    <span class="wrap-break-word">{{ label }}</span>
  </span>
</template>
