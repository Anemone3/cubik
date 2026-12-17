<script setup lang="ts">
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

import type { SubmenuRow } from '../navigation'

defineProps<{
  title: string
  items: SubmenuRow[]
  isActive: (routeName?: string) => boolean
}>()

defineEmits<{
  select: [routeName: string]
  collapse: []
}>()

/**
 * Indentation comes from the row's depth, not from nested `<ul>`s. One flat
 * list keeps every row a sibling, so keyboard order matches reading order
 * however deep the tree gets.
 */
const INDENT = ['pl-4', 'pl-8', 'pl-12']

function indentOf(depth: number): string {
  return INDENT[Math.min(depth, INDENT.length - 1)] ?? 'pl-4'
}
</script>

<template>
  <aside class="flex w-56 shrink-0 flex-col border-r border-line-subtle px-3 py-6">
    <header class="mb-4 flex items-center justify-between px-2">
      <h2 class="text-title-sm text-fg">{{ title }}</h2>
      <button
        type="button"
        aria-label="Contraer menú"
        class="flex size-6 items-center justify-center rounded-full border border-line text-fg-subtle hover:text-fg"
        @click="$emit('collapse')"
      >
        <Icon :path="ICON.chevronLeft" class="size-4" />
      </button>
    </header>

    <ul class="flex flex-col gap-1">
      <li v-for="item in items" :key="`${item.depth}-${item.label}`">
        <!-- A group holds rows; it goes nowhere. A heading keeps it out of the tab order. -->
        <p
          v-if="item.isGroup"
          class="py-2 pr-4 text-label-md text-fg-subtle"
          :class="indentOf(item.depth)"
        >
          {{ item.label }}
        </p>

        <button
          v-else
          type="button"
          :disabled="!item.routeName"
          :title="item.routeName ? undefined : 'Aún no disponible'"
          class="w-full rounded-full py-2 pr-4 text-left text-label-lg transition-colors disabled:cursor-not-allowed disabled:text-fg-subtle disabled:hover:bg-transparent"
          :class="[
            indentOf(item.depth),
            isActive(item.routeName)
              ? 'bg-accent text-on-accent'
              : 'text-fg-muted hover:bg-surface hover:text-fg',
          ]"
          @click="item.routeName && $emit('select', item.routeName)"
        >
          {{ item.label }}
        </button>
      </li>
    </ul>
  </aside>
</template>
