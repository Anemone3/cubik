<script setup lang="ts">
import { formatBytes } from '@/shared/lib/format'
import Icon from '@/shared/ui/Icon.vue'

import { FILE_KINDS } from '../files.kinds'
import type { KindUsage } from '../files.models'

/**
 * One kind of file: how many there are and how much they weigh. It is also a
 * filter: pressing it narrows the list to that kind, pressing again clears it.
 */
defineProps<{ usage: KindUsage; selected: boolean }>()

defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    type="button"
    :aria-pressed="selected"
    class="flex w-full flex-col gap-4 rounded-lg border bg-surface p-4 text-left transition-colors hover:border-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
    :class="selected ? 'border-fg' : 'border-transparent'"
    @click="$emit('toggle')"
  >
    <span class="flex items-center gap-3">
      <span class="h-9 w-1 rounded-full" :class="FILE_KINDS[usage.kind].fill" />
      <span class="flex size-9 items-center justify-center rounded-md bg-panel text-fg">
        <Icon :path="FILE_KINDS[usage.kind].iconPath" />
      </span>
    </span>

    <span class="flex items-baseline justify-between gap-3">
      <span class="text-title-sm text-fg">{{ FILE_KINDS[usage.kind].label }}</span>
      <span class="text-body-sm text-fg-subtle">
        {{ usage.files.toLocaleString('es') }} {{ usage.files === 1 ? 'archivo' : 'archivos' }}
      </span>
    </span>

    <span class="rounded-sm bg-panel px-3 py-2 text-body-sm text-fg-muted">
      <span class="text-title-sm text-fg">{{ formatBytes(usage.bytes) }}</span> usados
    </span>
  </button>
</template>
