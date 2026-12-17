<script setup lang="ts">
import { computed } from 'vue'

import { formatBytes } from '@/shared/lib/format'

import { FILE_KINDS } from '../files.kinds'
import type { StorageSummary } from '../files.models'

/** What is used, split by kind of file, against what there is room for. */
const props = defineProps<{ summary: StorageSummary }>()

/** Without a total to fill, the bar shows how the used part is split. */
const total = computed(() => props.summary.capacityBytes ?? props.summary.usedBytes)

function percentOf(bytes: number): number {
  return total.value > 0 ? (bytes / total.value) * 100 : 0
}

function formatPercent(percent: number): string {
  return percent > 0 && percent < 1 ? '<1 %' : `${Math.round(percent)} %`
}

const segments = computed(() =>
  props.summary.byKind.map((usage) => ({
    ...FILE_KINDS[usage.kind],
    kind: usage.kind,
    percent: percentOf(usage.bytes),
  })),
)

const remaining = computed(() =>
  props.summary.capacityBytes === null
    ? null
    : Math.max(0, props.summary.capacityBytes - props.summary.usedBytes),
)

/** The bar in words, for whoever does not see it. */
const description = computed(() =>
  segments.value.map((segment) => `${segment.label} ${formatPercent(segment.percent)}`).join(', '),
)
</script>

<template>
  <div class="flex flex-col gap-3">
    <ul class="flex flex-wrap items-center gap-x-5 gap-y-1 text-body-sm">
      <li v-for="segment in segments" :key="segment.kind" class="flex items-center gap-2">
        <span class="size-2.5 rounded-xs" :class="segment.fill" />
        <span class="text-fg">{{ segment.label }}</span>
        <span class="text-fg-subtle">{{ formatPercent(segment.percent) }}</span>
      </li>
      <li v-if="remaining !== null" class="ml-auto text-fg-muted">
        {{ formatBytes(remaining) }} libres
      </li>
    </ul>

    <!-- The legend above says it in text, so colour is never the only signal. -->
    <div
      role="img"
      :aria-label="description"
      class="flex h-3 gap-0.5 overflow-hidden rounded-full bg-surface"
    >
      <span
        v-for="segment in segments"
        :key="segment.kind"
        class="h-full min-w-1 first:rounded-l-full"
        :class="segment.fill"
        :style="{ width: `${segment.percent}%` }"
      />
    </div>
  </div>
</template>
