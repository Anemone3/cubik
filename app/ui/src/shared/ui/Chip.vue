<script setup lang="ts">
/**
 * Material 3 chip. The parent owns selection, so this only renders the state
 * it is handed.
 *
 * Passing `selected` makes it a filter chip and it reports `aria-pressed`.
 * Omitting it makes it a plain action and the attribute disappears, because
 * announcing "not pressed" for something that never toggles is noise.
 */
defineProps<{ selected?: boolean }>()
</script>

<template>
  <button
    type="button"
    :aria-pressed="selected"
    class="inline-flex h-8 items-center gap-2 rounded-full border px-4 text-label-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
    :class="
      selected
        ? 'border-accent bg-accent text-on-accent'
        : 'border-line text-fg-muted hover:bg-surface'
    "
  >
    <slot />
  </button>
</template>
