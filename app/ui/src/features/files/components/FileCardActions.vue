<script setup lang="ts">
import FileActionButton from './FileActionButton.vue'

defineProps<{
  downloadLabel?: string
  shareLabel?: string
  moreLabel?: string
}>()

defineEmits<{
  download: [event: MouseEvent]
  share: [event: MouseEvent]
  more: [event: MouseEvent]
}>()
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <FileActionButton
      v-if="downloadLabel"
      :label="downloadLabel"
      icon="download"
      variant="soft"
      @click="$emit('download', $event)"
    />
    <FileActionButton
      v-if="shareLabel"
      :label="shareLabel"
      icon="share"
      variant="soft"
      @click="$emit('share', $event)"
    />
    <FileActionButton
      v-if="moreLabel"
      :label="moreLabel"
      icon="ellipsis"
      variant="soft"
      class="ml-auto"
      @click="$emit('more', $event)"
    />
  </div>
</template>
