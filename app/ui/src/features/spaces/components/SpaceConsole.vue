<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from 'vue'

import Spinner from '@/shared/ui/Spinner.vue'

/** A log read as it is written. `busy` means more lines are expected. */
const props = defineProps<{ lines: string[]; busy?: boolean }>()

const box = useTemplateRef<HTMLElement>('box')

// Keeps the newest line in view, like a terminal.
watch(
  () => props.lines.length,
  async () => {
    await nextTick()
    if (box.value) box.value.scrollTop = box.value.scrollHeight
  },
)
</script>

<template>
  <!-- Dark in both modes on purpose: it is a terminal, and it reads as one. -->
  <div
    ref="box"
    role="log"
    aria-live="polite"
    aria-label="Registro del espacio"
    class="max-h-60 overflow-y-auto rounded-md bg-rail px-4 py-3 font-mono text-body-sm text-on-rail"
  >
    <p v-for="(line, index) in lines" :key="index" class="break-words whitespace-pre-wrap">
      {{ line }}
    </p>
    <p v-if="busy" class="mt-1 flex items-center gap-2 text-on-rail-muted">
      <Spinner />
      <span>Trabajando…</span>
    </p>
  </div>
</template>
