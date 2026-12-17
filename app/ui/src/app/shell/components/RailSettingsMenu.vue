<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import { AppearancePanel } from '@/features/appearance'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

const emit = defineEmits<{ close: [] }>()

const router = useRouter()

type OptionId = 'settings' | 'appearance'

/** `available: false` is a planned destination: the row shows, disabled. */
const OPTIONS: { id: OptionId; label: string; iconPath: string; available: boolean }[] = [
  { id: 'settings', label: 'Ajustes', iconPath: ICON.settings, available: true },
  { id: 'appearance', label: 'Apariencia', iconPath: ICON.palette, available: true },
]

/**
 * Two pages behind one anchor. Appearance is not a separate popover: it opens
 * where the menu was, so the gear stays the single thing the panel points at.
 */
const page = ref<'menu' | 'appearance'>('menu')

function select(id: OptionId): void {
  if (id === 'appearance') {
    page.value = 'appearance'
    return
  }

  // Settings is a page of its own: the menu has done its part.
  emit('close')
  void router.push({ name: 'settings' })
}
</script>

<template>
  <!-- Backdrop first: clicking anywhere else is the normal way out of a menu. -->
  <div class="fixed inset-0 z-40" @click="$emit('close')" />

  <div
    class="absolute bottom-0 left-full z-50 ml-3 w-80 rounded-lg bg-panel p-4 text-fg shadow-lg ring-1 ring-line"
    @keydown.esc="$emit('close')"
  >
    <ul v-if="page === 'menu'" class="flex flex-col gap-1">
      <li v-for="option in OPTIONS" :key="option.id">
        <button
          type="button"
          :disabled="!option.available"
          :title="option.available ? undefined : 'Aún no disponible'"
          class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-label-lg text-fg-muted transition-colors hover:bg-surface hover:text-fg disabled:cursor-not-allowed disabled:text-fg-subtle disabled:hover:bg-transparent"
          @click="select(option.id)"
        >
          <Icon :path="option.iconPath" />
          {{ option.label }}
        </button>
      </li>
    </ul>

    <AppearancePanel v-else @back="page = 'menu'" />
  </div>
</template>
