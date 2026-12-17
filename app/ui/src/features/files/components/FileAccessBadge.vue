<script setup lang="ts">
import FileIcon from './FileIcon.vue'

defineProps<{ label: string }>()
</script>

<template>
  <span
    class="inline-flex min-w-0 items-center gap-1.5 rounded-xs border border-line px-2 py-1 text-body-sm text-fg-muted"
  >
    <FileIcon name="lock" class="size-3.5" />
    <span class="wrap-break-word">{{ label }}</span>
  </span>
</template>
