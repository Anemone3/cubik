<script setup lang="ts">
const active = defineModel<string>({ required: true })

defineProps<{
  label: string
  items: readonly { value: string; label: string; disabled?: boolean }[]
}>()
</script>

<template>
  <div role="group" :aria-label="label" class="flex flex-wrap gap-x-5 border-b border-line-subtle">
    <button
      v-for="item in items"
      :key="item.value"
      type="button"
      :aria-pressed="item.value === active"
      :disabled="item.disabled"
      class="min-h-10 border-b-2 px-1 text-body-md transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fg disabled:opacity-50"
      :class="
        item.value === active
          ? 'border-fg text-fg'
          : 'border-transparent text-fg-subtle enabled:hover:text-fg'
      "
      @click="active = item.value"
    >
      {{ item.label }}
    </button>
  </div>
</template>
