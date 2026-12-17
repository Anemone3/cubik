<script setup lang="ts">
/**
 * Renders a 24x24 stroke icon from a path. Keeps the svg boilerplate (viewBox,
 * stroke setup, aria-hidden) in exactly one place.
 */
defineProps<{ path: string; strokeWidth?: number }>()
</script>

<template>
  <svg
    class="size-5 shrink-0"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth ?? 1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="path" />
  </svg>
</template>
