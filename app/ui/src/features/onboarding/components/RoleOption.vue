<script setup lang="ts">
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

/**
 * One of the things this computer can be. `unavailable` is a role that is
 * planned but cannot be chosen yet: it shows, so the shape of the product is
 * visible, and it says so instead of failing on click.
 */
defineProps<{
  title: string
  description: string
  iconPath: string
  selected?: boolean
  unavailable?: boolean
}>()

defineEmits<{ select: [] }>()
</script>

<template>
  <button
    type="button"
    role="radio"
    :aria-checked="selected ?? false"
    :disabled="unavailable"
    class="flex h-full flex-col gap-3 rounded-lg border p-5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg disabled:cursor-not-allowed"
    :class="selected ? 'border-fg bg-surface' : 'border-line enabled:hover:bg-surface'"
    @click="$emit('select')"
  >
    <span class="flex items-center justify-between gap-3">
      <span
        class="flex size-10 items-center justify-center rounded-full"
        :class="selected ? 'bg-accent text-on-accent' : 'bg-surface text-fg-muted'"
      >
        <Icon :path="iconPath" />
      </span>

      <Icon v-if="selected" :path="ICON.check" class="text-fg" />
      <span
        v-else-if="unavailable"
        class="rounded-full border border-line px-2.5 py-0.5 text-label-sm text-fg-subtle"
      >
        Disponible pronto
      </span>
    </span>

    <span class="text-title-md" :class="unavailable ? 'text-fg-muted' : 'text-fg'">
      {{ title }}
    </span>
    <span class="text-body-md" :class="unavailable ? 'text-fg-subtle' : 'text-fg-muted'">
      {{ description }}
    </span>
  </button>
</template>
