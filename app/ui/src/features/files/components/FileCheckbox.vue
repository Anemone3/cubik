<script setup lang="ts">
const checked = defineModel<boolean>({ required: true })

defineProps<{ label: string; indeterminate?: boolean; disabled?: boolean }>()
</script>

<template>
  <input
    v-model="checked"
    type="checkbox"
    :aria-label="label"
    :indeterminate.prop="indeterminate ?? false"
    :disabled="disabled"
    class="size-4.5 shrink-0 cursor-pointer accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg disabled:cursor-default disabled:opacity-50"
  />
</template>
