<script setup lang="ts">
defineProps<{ placeholder?: string }>()

const model = defineModel<string>({ required: true })
</script>

<template>
  <input
    v-model="model"
    type="search"
    :placeholder="placeholder"
    class="w-full rounded-full border border-line bg-transparent px-4 py-2 text-body-md outline-none transition-colors placeholder:text-fg-subtle focus:border-fg"
  />
</template>
