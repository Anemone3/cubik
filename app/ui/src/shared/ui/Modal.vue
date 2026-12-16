<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import Icon from './Icon.vue'
import IconButton from './IconButton.vue'
import { ICON } from './icons'

const props = defineProps<{ open: boolean; title: string }>()

const emit = defineEmits<{ close: [] }>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')

/**
 * A native `<dialog>` opened with `showModal()`, not a div with a high z-index.
 * The platform supplies the focus trap, the Escape key, the inert background
 * and the `::backdrop`.
 *
 * `m-auto` is not decoration: a modal dialog centres itself through `margin:
 * auto`, and Tailwind's preflight zeroes every margin in the document.
 */
watch(
  () => props.open,
  (open) => {
    if (open) dialog.value?.showModal()
    else dialog.value?.close()
  },
)

function close(): void {
  emit('close')
}
</script>

<template>
  <dialog
    ref="dialog"
    class="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg bg-panel p-0 text-fg shadow-lg backdrop:bg-black/40 backdrop:backdrop-blur-sm"
    @close="close"
    @cancel.prevent="close"
  >
    <!-- Children exist only while open, so nothing inside loads or polls for a closed dialog. -->
    <template v-if="open">
      <header class="flex items-center justify-between gap-4 border-b border-line-subtle px-5 py-4">
        <h2 class="text-title-md text-fg">{{ title }}</h2>
        <IconButton label="Cerrar" @click="close">
          <Icon :path="ICON.close" />
        </IconButton>
      </header>

      <div class="px-5 py-4"><slot /></div>

      <footer
        v-if="$slots.actions"
        class="flex justify-end gap-2 border-t border-line-subtle px-5 py-4"
      >
        <slot name="actions" />
      </footer>
    </template>
  </dialog>
</template>
