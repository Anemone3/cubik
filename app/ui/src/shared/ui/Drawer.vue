<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import Icon from './Icon.vue'
import IconButton from './IconButton.vue'
import { ICON } from './icons'

const props = withDefaults(
  defineProps<{ open: boolean; title: string; subtitle?: string; width?: string }>(),
  { width: 'min(30rem, 100vw)' },
)

const emit = defineEmits<{ close: [] }>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')

/**
 * Still a native `<dialog>` opened with `showModal()`, only anchored to one
 * edge instead of centred, so the platform keeps supplying the focus trap, the
 * Escape key and the backdrop.
 *
 * `ml-auto` and the full height do the anchoring: Tailwind's preflight zeroes
 * every margin, so the auto margin has to be asked for explicitly.
 */
watch(
  () => props.open,
  (open) => {
    if (open) dialog.value?.showModal()
    else dialog.value?.close()
  },
)
</script>

<template>
  <dialog
    ref="dialog"
    class="mr-0 ml-auto h-dvh max-h-dvh rounded-none bg-panel p-0 text-fg backdrop:bg-black/40 backdrop:backdrop-blur-sm"
    :style="{ width: props.width }"
    @close="emit('close')"
    @cancel.prevent="emit('close')"
  >
    <!-- Children exist only while open, so a closed panel computes nothing. -->
    <div v-if="open" class="flex h-full flex-col">
      <header
        class="flex shrink-0 items-start justify-between gap-4 border-b border-line-subtle px-5 py-4"
      >
        <div class="min-w-0">
          <h2 class="text-title-md text-fg">{{ title }}</h2>
          <p v-if="subtitle" class="mt-0.5 text-body-sm text-fg-muted">{{ subtitle }}</p>
        </div>
        <IconButton label="Cerrar" @click="emit('close')">
          <Icon :path="ICON.close" />
        </IconButton>
      </header>

      <!-- A bare flex child: padding and scrolling belong to whatever fills it. -->
      <div class="flex min-h-0 flex-1"><slot /></div>

      <footer
        v-if="$slots.actions"
        class="flex shrink-0 items-center gap-2 border-t border-line-subtle px-5 py-4"
      >
        <slot name="actions" />
      </footer>
    </div>
  </dialog>
</template>
