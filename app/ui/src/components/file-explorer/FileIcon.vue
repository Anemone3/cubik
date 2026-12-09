<script setup lang="ts">
import { icons, type FileIconName } from './icons'

defineProps<{ name: FileIconName }>()
</script>

<template>
  <span
    aria-hidden="true"
    class="inline-block size-5 shrink-0 bg-current [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain] forced-colors:[background-color:CanvasText] forced-colors:forced-color-adjust-none"
    :style="{ maskImage: `url(${JSON.stringify(icons[name])})` }"
  />
</template>
