<script setup lang="ts">
import { computed } from 'vue'

/**
 * Material 3 icon button. `label` is required: an icon-only control has no
 * accessible name of its own, so there is no way to opt out of giving it one.
 */
type IconButtonVariant = 'filled' | 'tonal' | 'outlined' | 'standard' | 'overlay'

const props = defineProps<{
  label: string
  variant?: IconButtonVariant
  disabled?: boolean
}>()

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  filled: 'bg-accent text-on-accent hover:brightness-95',
  tonal: 'bg-surface text-fg hover:bg-canvas',
  outlined: 'border border-line text-fg-muted hover:bg-surface',
  standard: 'text-fg-muted hover:bg-surface',
  /** Sits on top of imagery, so it carries its own contrast. */
  overlay: 'bg-panel/80 text-fg backdrop-blur-sm hover:bg-panel',
}

const variantClass = computed(() => VARIANT_CLASSES[props.variant ?? 'standard'])
</script>

<template>
  <button
    type="button"
    :aria-label="label"
    :title="label"
    :disabled="disabled"
    class="inline-flex size-10 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg disabled:cursor-not-allowed disabled:opacity-40"
    :class="variantClass"
  >
    <slot />
  </button>
</template>
