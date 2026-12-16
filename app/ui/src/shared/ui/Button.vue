<script setup lang="ts">
import { computed } from 'vue'

/**
 * Material 3 button. Shape, type and colour come from tokens in `main.css`:
 * never hardcode a radius, size or colour here.
 *
 * With `href` it renders a link that opens in a new tab, for actions that
 * leave Cubik (signing in to Tailscale) and must not lose the current screen.
 */
type ButtonVariant = 'filled' | 'tonal' | 'outlined' | 'text'

const props = defineProps<{
  variant?: ButtonVariant
  type?: 'button' | 'submit' | 'reset'
  disabled?: boolean
  href?: string
}>()

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  filled: 'bg-accent text-on-accent hover:brightness-95',
  tonal: 'bg-surface text-fg hover:bg-canvas',
  outlined: 'border border-line text-fg hover:bg-surface',
  text: 'text-fg hover:bg-surface',
}

const variantClass = computed(() => VARIANT_CLASSES[props.variant ?? 'filled'])

const attributes = computed(() =>
  props.href
    ? { href: props.href, target: '_blank', rel: 'noopener noreferrer' }
    : { type: props.type ?? 'button', disabled: props.disabled },
)
</script>

<template>
  <component
    :is="href ? 'a' : 'button'"
    v-bind="attributes"
    class="inline-flex h-10 items-center justify-center gap-2 rounded-full px-6 text-label-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg disabled:cursor-not-allowed disabled:opacity-40"
    :class="variantClass"
  >
    <slot name="icon" />
    <slot />
  </component>
</template>
