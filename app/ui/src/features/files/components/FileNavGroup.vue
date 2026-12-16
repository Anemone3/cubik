<script setup lang="ts">
defineProps<{ label: string }>()
</script>

<template>
  <section class="space-y-2">
    <h2 class="px-3 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{{ label }}</h2>
    <ul class="space-y-1">
      <slot />
    </ul>
  </section>
</template>
