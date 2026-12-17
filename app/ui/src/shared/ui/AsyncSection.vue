<script setup lang="ts" generic="T">
import { computed } from 'vue'

import type { Resource } from '@/shared/lib/resource'

const props = defineProps<{
  resource: Resource<T>
  /** Optional. When given, the error branch offers a way out instead of a dead end. */
  retry?: () => void
}>()

defineSlots<{
  default(props: { data: NonNullable<T> }): unknown
}>()

// Stale data keeps rendering while a refresh runs, so the screen never blanks.
// `NonNullable` because unwrapping a ref widens the optional `data` to include
// `undefined` in `T` itself, and the slot only ever renders with a value.
const data = computed(() => props.resource.data as NonNullable<T> | undefined)
const isRefreshing = computed(() => props.resource.status === 'loading' && data.value !== undefined)
</script>

<template>
  <div
    v-if="resource.status === 'error'"
    role="alert"
    class="mb-4 flex items-center justify-between gap-4 rounded-sm border border-error-line bg-error-container px-3 py-2 text-body-md text-error"
  >
    <span>{{ resource.message }}</span>

    <button
      v-if="retry"
      type="button"
      class="shrink-0 rounded-sm border border-error-line px-2.5 py-1 text-label-md transition-colors hover:brightness-95"
      @click="retry()"
    >
      Reintentar
    </button>
  </div>

  <p v-if="resource.status === 'loading' && data === undefined" class="text-body-md text-fg-subtle">
    Cargando…
  </p>

  <div v-if="data !== undefined" :class="{ 'opacity-60 transition-opacity': isRefreshing }">
    <slot :data="data" />
  </div>
</template>
