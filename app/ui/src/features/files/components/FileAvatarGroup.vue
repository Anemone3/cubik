<script setup lang="ts">
defineProps<{
  label: string
  avatars: readonly { name: string; src: string }[]
  overflow?: number
  overflowLabel?: string
}>()
</script>

<template>
  <ul :aria-label="label" class="flex flex-wrap items-center -space-x-2">
    <li v-for="(avatar, index) in avatars" :key="index">
      <img
        :src="avatar.src"
        :alt="avatar.name"
        :title="avatar.name"
        class="size-7 rounded-full border-2 border-panel bg-canvas object-cover"
      />
    </li>
    <li
      v-if="overflow && overflow > 0"
      class="grid min-h-7 min-w-7 place-items-center rounded-full border-2 border-panel bg-surface px-1 text-body-sm tabular-nums text-fg-muted"
    >
      <span v-if="overflowLabel" class="sr-only">{{ overflowLabel }}</span>
      <span :aria-hidden="overflowLabel ? true : undefined">+{{ overflow }}</span>
    </li>
  </ul>
</template>
