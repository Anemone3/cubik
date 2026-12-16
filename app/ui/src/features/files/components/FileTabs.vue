<script setup lang="ts">
const active = defineModel<string>({ required: true })

defineProps<{
  label: string
  items: readonly { value: string; label: string; disabled?: boolean }[]
}>()
</script>

<template>
  <div role="group" :aria-label="label" class="flex flex-wrap gap-x-5 border-b border-zinc-200">
    <button
      v-for="item in items"
      :key="item.value"
      type="button"
      :aria-pressed="item.value === active"
      :disabled="item.disabled"
      class="min-h-10 border-b-2 px-1 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50"
      :class="
        item.value === active
          ? 'border-emerald-600 font-semibold text-emerald-900'
          : 'border-transparent text-zinc-600 enabled:hover:text-zinc-950'
      "
      @click="active = item.value"
    >
      {{ item.label }}
    </button>
  </div>
</template>
