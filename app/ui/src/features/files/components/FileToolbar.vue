<script setup lang="ts">
import FileActionButton from './FileActionButton.vue'
import FileIcon from './FileIcon.vue'

const query = defineModel<string>({ required: true })

defineProps<{
  searchLabel: string
  placeholder?: string
  filterLabel?: string
  refreshLabel?: string
}>()

defineEmits<{ filter: [event: MouseEvent]; refresh: [event: MouseEvent] }>()
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <label
      class="flex min-h-9 min-w-36 max-w-80 flex-1 items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-zinc-600 focus-within:border-emerald-700 focus-within:ring-1 focus-within:ring-emerald-700"
    >
      <FileIcon name="search" class="size-4" />
      <input
        v-model="query"
        type="search"
        :aria-label="searchLabel"
        :placeholder="placeholder"
        class="w-full min-w-0 bg-transparent py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-500"
      />
    </label>
    <FileActionButton
      v-if="filterLabel"
      icon="filter"
      :label="filterLabel"
      variant="outline"
      show-label
      @click="$emit('filter', $event)"
    />
    <FileActionButton
      v-if="refreshLabel"
      icon="refresh"
      :label="refreshLabel"
      @click="$emit('refresh', $event)"
    />
    <slot />
  </div>
</template>
