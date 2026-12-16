<script setup lang="ts">
export interface Tab {
  id: string
  label: string
  /** Shown as a badge. Zero still shows, because "0 alerts" is information. */
  count?: number
}

defineProps<{ tabs: Tab[]; modelValue: string }>()

defineEmits<{ 'update:modelValue': [id: string] }>()
</script>

<template>
  <!--
    Tabs are not Chips: a Chip filters a list of many things, a Tab switches
    between views of one thing.
  -->
  <div role="tablist" class="flex gap-6 border-b border-line-subtle">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      type="button"
      role="tab"
      :aria-selected="modelValue === tab.id"
      class="-mb-px flex items-center gap-2 border-b-2 pb-3 text-label-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
      :class="
        modelValue === tab.id
          ? 'border-fg text-fg'
          : 'border-transparent text-fg-subtle hover:text-fg'
      "
      @click="$emit('update:modelValue', tab.id)"
    >
      {{ tab.label }}
      <span
        v-if="tab.count !== undefined"
        class="rounded-full bg-surface px-1.5 text-label-sm text-fg-muted"
        >{{ tab.count }}</span
      >
    </button>
  </div>
</template>
