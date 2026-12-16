<script setup lang="ts">
defineProps<{ label: string }>()
</script>

<template>
  <nav
    :aria-label="label"
    class="overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-2 text-zinc-100 scheme-dark"
  >
    <ul class="min-w-28 space-y-0.5">
      <slot />
    </ul>
  </nav>
</template>
