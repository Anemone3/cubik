<script setup lang="ts">
import FileIcon from './FileIcon.vue'

defineProps<{ brand: string; label: string }>()
</script>

<template>
  <aside class="w-full space-y-8 rounded-2xl bg-zinc-50 p-4 text-zinc-900 sm:w-64">
    <header class="flex items-center gap-3 px-2 text-xl font-semibold tracking-tight">
      <slot name="logo">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-xl bg-linear-to-b from-emerald-500 to-emerald-800 text-white"
        >
          <FileIcon name="folder" />
        </span>
      </slot>
      <span class="min-w-0 wrap-break-word">{{ brand }}</span>
    </header>
    <nav :aria-label="label" class="space-y-7">
      <slot />
    </nav>
  </aside>
</template>
