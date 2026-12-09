<script setup lang="ts">
import FileCheckbox from './FileCheckbox.vue'
import FileIcon from './FileIcon.vue'

const sort = defineModel<string>({ required: true })
const selected = defineModel<boolean>('selected', { required: true })

defineProps<{
  sortLabel: string
  selectionLabel: string
  options: readonly { value: string; label: string; disabled?: boolean }[]
  indeterminate?: boolean
  selectionDisabled?: boolean
}>()
</script>

<template>
  <div class="flex flex-wrap items-center gap-3 text-sm text-zinc-600">
    <FileCheckbox
      v-model="selected"
      :label="selectionLabel"
      :indeterminate="indeterminate"
      :disabled="selectionDisabled"
    />
    <label class="flex items-center gap-2">
      <span>{{ sortLabel }}</span>
      <span class="relative inline-flex">
        <select
          v-model="sort"
          class="min-h-9 appearance-none rounded-lg border border-zinc-200 bg-white py-1.5 pr-8 pl-3 text-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
        >
          <option
            v-for="option in options"
            :key="option.value"
            :value="option.value"
            :disabled="option.disabled"
          >
            {{ option.label }}
          </option>
        </select>
        <FileIcon
          name="chevronsUpDown"
          class="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2"
        />
      </span>
    </label>
  </div>
</template>
