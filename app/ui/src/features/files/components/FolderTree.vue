<script setup lang="ts">
defineProps<{ label: string }>()
</script>

<template>
  <nav :aria-label="label" class="overflow-auto rounded-lg bg-rail p-2 text-on-rail scheme-dark">
    <ul class="min-w-28 space-y-0.5">
      <slot />
    </ul>
  </nav>
</template>
