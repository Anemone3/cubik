<script setup lang="ts">
import Chip from '@/shared/ui/Chip.vue'
import Icon from '@/shared/ui/Icon.vue'
import IconButton from '@/shared/ui/IconButton.vue'
import { ICON } from '@/shared/ui/icons'

import { useAppearance } from '../useAppearance'

defineEmits<{ back: [] }>()

const {
  themes,
  modes,
  navigations,
  positions,
  labels,
  activeThemeId,
  activeMode,
  activeNavigation,
  activePosition,
  activeLabel,
  selectTheme,
  selectMode,
  selectNavigation,
  selectPosition,
  selectLabel,
} = useAppearance()
</script>

<template>
  <div class="flex flex-col gap-5">
    <header class="flex items-center gap-2">
      <IconButton label="Volver a ajustes" @click="$emit('back')">
        <Icon :path="ICON.chevronLeft" />
      </IconButton>
      <Icon :path="ICON.palette" />
      <h2 class="text-title-md text-fg">Apariencia</h2>
    </header>

    <!--
      Each swatch carries its own `data-theme`, so `bg-accent` resolves against
      that palette right here while `to-rail` still inherits the document's
      mode. The preview is the real thing, not a copy of its colours.
    -->
    <ul class="flex flex-wrap gap-3">
      <li v-for="theme in themes" :key="theme.id">
        <button
          type="button"
          :data-theme="theme.id"
          :aria-label="theme.label"
          :title="theme.label"
          :aria-pressed="activeThemeId === theme.id"
          class="size-14 rounded-full bg-linear-to-br from-accent to-rail transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
          :class="
            activeThemeId === theme.id ? 'ring-2 ring-fg ring-offset-2 ring-offset-panel' : ''
          "
          @click="selectTheme(theme.id)"
        />
      </li>
    </ul>

    <section class="flex flex-col gap-3">
      <h3 class="text-label-md text-fg-subtle">Modo</h3>
      <ul class="flex flex-wrap gap-2">
        <li v-for="option in modes" :key="option.id">
          <Chip :selected="activeMode === option.id" @click="selectMode(option.id)">
            {{ option.label }}
          </Chip>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-3">
      <h3 class="text-label-md text-fg-subtle">Navegación</h3>
      <ul class="flex flex-wrap gap-2">
        <li v-for="option in navigations" :key="option.id">
          <Chip :selected="activeNavigation === option.id" @click="selectNavigation(option.id)">
            {{ option.label }}
          </Chip>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-3">
      <h3 class="text-label-md text-fg-subtle">Etiquetas</h3>
      <ul class="flex flex-wrap gap-2">
        <li v-for="option in labels" :key="option.id">
          <Chip :selected="activeLabel === option.id" @click="selectLabel(option.id)">
            {{ option.label }}
          </Chip>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-3">
      <h3 class="text-label-md text-fg-subtle">Posición</h3>
      <ul class="flex flex-wrap gap-2">
        <li v-for="option in positions" :key="option.id">
          <Chip :selected="activePosition === option.id" @click="selectPosition(option.id)">
            {{ option.label }}
          </Chip>
        </li>
      </ul>
    </section>
  </div>
</template>
