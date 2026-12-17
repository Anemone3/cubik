<script setup lang="ts">
import { computed, ref } from 'vue'

import type { NavigationLabel, NavigationPosition, NavigationStyle } from '@/features/appearance'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Tooltip from '@/shared/ui/Tooltip.vue'

import type { NavigationSection, RailBrand } from '../navigation'
import RailSettingsMenu from './RailSettingsMenu.vue'

const props = defineProps<{
  brand: RailBrand
  sections: NavigationSection[]
  activeSectionId: string | null
  navigation: NavigationStyle
  position: NavigationPosition
  label: NavigationLabel
}>()

defineEmits<{
  selectBrand: []
  select: [section: NavigationSection]
}>()

// Whether a popover is open is presentation, not application state.
const isSettingsOpen = ref(false)

/**
 * The skins, side by side. Same markup and same tree in all three: only these
 * strings change. Named keys rather than an index signature, so a forgotten
 * entry is a type error and not a control that renders unstyled.
 *
 * Colour only. Size, alignment and placement belong to the other two axes
 * below, so a skin never has to know whether labels are showing.
 */
interface RailSkin {
  shell: string
  group: string
  brand: string
  itemIdle: string
  /* Selection is always the accent, in every skin: the same concept as a
     selected Chip, and one concept gets one colour. */
  itemActive: string
  /** The gear has no active state to lean on, so it keeps its own resting fill. */
  footerIdle: string
  focus: string
}

const SKINS: Record<NavigationStyle, RailSkin> = {
  rail: {
    shell: 'bg-rail py-4',
    group: 'gap-1',
    brand: 'mb-5 rounded-lg bg-rail-active text-on-rail hover:bg-rail-hover',
    itemIdle: 'text-on-rail-muted hover:bg-rail-hover hover:text-on-rail',
    itemActive: 'bg-accent text-on-accent',
    footerIdle: 'text-on-rail-muted hover:bg-rail-hover hover:text-on-rail',
    focus: 'focus-visible:outline-accent',
  },
  floating: {
    // Pill-shaped cards: at 56px wide the 28px radius closes into a full pill.
    shell: 'gap-3 py-1',
    group: 'gap-2 rounded-xl bg-panel px-1.5 py-2 shadow-sm ring-1 ring-line',
    brand: 'rounded-lg bg-panel text-fg shadow-sm ring-1 ring-line hover:bg-surface',
    itemIdle: 'text-fg-subtle hover:bg-surface hover:text-fg',
    itemActive: 'bg-accent text-on-accent',
    footerIdle: 'text-fg-subtle hover:bg-surface hover:text-fg',
    focus: 'focus-visible:outline-fg',
  },
  soft: {
    // No column at all: the controls sit straight on the page.
    shell: 'py-4',
    group: 'gap-2',
    brand: 'mb-5 rounded-full bg-accent text-on-accent hover:brightness-95',
    // Hover presses the icon into the page with an inset shadow instead of
    // painting a new shape on top of it.
    itemIdle: 'text-fg-muted hover:inset-shadow-sm hover:text-fg',
    itemActive: 'bg-accent text-on-accent',
    footerIdle: 'bg-panel text-fg-muted hover:inset-shadow-sm hover:text-fg',
    focus: 'focus-visible:outline-fg',
  },
}

/**
 * Only the section group moves. `my-auto` splits the free space evenly above
 * and below it, which `justify-center` could not do without dragging the brand
 * and the footer along.
 */
const POSITIONS: Record<NavigationPosition, { sections: string; footer: string }> = {
  top: { sections: '', footer: 'mt-auto' },
  center: { sections: 'my-auto', footer: '' },
}

/**
 * Width, alignment and the shell's own shape, kept apart from the skins: every
 * skin has to work in both label states. The radius lives here because it
 * follows the shape's proportions, not its colour.
 */
const LABELS: Record<NavigationLabel, { shell: string; group: string; control: string }> = {
  hidden: {
    shell: 'w-[76px] items-center rounded-xl',
    group: 'items-center',
    control: 'size-11 justify-center',
  },
  expanded: {
    shell: 'w-56 items-stretch rounded-lg px-3',
    group: 'items-stretch',
    control: 'h-11 w-full justify-start gap-3 px-3',
  },
}

const skin = computed(() => SKINS[props.navigation])
const placement = computed(() => POSITIONS[props.position])
const sizing = computed(() => LABELS[props.label])
const isExpanded = computed(() => props.label === 'expanded')
</script>

<template>
  <nav
    aria-label="Navegación principal"
    class="flex shrink-0 flex-col transition-[width]"
    :class="[skin.shell, sizing.shell]"
  >
    <!-- The cubicle's mark. It sits above the sections because it is not one:
         it answers "which cubicle am I looking at". -->
    <div class="group relative flex" :class="sizing.group">
      <button
        type="button"
        :aria-label="brand.name"
        class="flex shrink-0 items-center overflow-hidden transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
        :class="[skin.brand, skin.focus, sizing.control]"
        @click="$emit('selectBrand')"
      >
        <Icon :path="ICON.brand" />
        <span v-if="isExpanded" class="truncate text-label-lg">{{ brand.name }}</span>
      </button>

      <!-- Expanded, the name is already on screen; repeating it is noise. -->
      <Tooltip v-if="!isExpanded" :label="brand.name" />
    </div>

    <div class="flex flex-col" :class="[skin.group, sizing.group, placement.sections]">
      <div v-for="section in sections" :key="section.id" class="group relative flex">
        <button
          type="button"
          :aria-current="section.id === activeSectionId ? 'page' : undefined"
          class="flex items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          :class="[
            skin.focus,
            sizing.control,
            section.id === activeSectionId ? skin.itemActive : skin.itemIdle,
          ]"
          @click="$emit('select', section)"
        >
          <Icon :path="section.iconPath" />
          <!-- The visible name IS the accessible name when it is showing.
               Collapsed, it comes back as screen-reader-only text. -->
          <span v-if="isExpanded" class="truncate text-label-lg">{{ section.label }}</span>
          <span v-else class="sr-only">{{ section.label }}</span>
        </button>

        <Tooltip v-if="!isExpanded" :label="section.label" />
      </div>
    </div>

    <div class="flex flex-col" :class="[skin.group, sizing.group, placement.footer]">
      <div class="group relative flex">
        <button
          type="button"
          aria-haspopup="true"
          :aria-expanded="isSettingsOpen"
          class="flex items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          :class="[skin.focus, sizing.control, isSettingsOpen ? skin.itemActive : skin.footerIdle]"
          @click="isSettingsOpen = !isSettingsOpen"
        >
          <Icon :path="ICON.settings" />
          <span v-if="isExpanded" class="truncate text-label-lg">Ajustes</span>
          <span v-else class="sr-only">Ajustes</span>
        </button>

        <!-- Hidden while the popover is open: the panel already says where you are. -->
        <Tooltip v-if="!isExpanded && !isSettingsOpen" label="Ajustes" />

        <RailSettingsMenu v-if="isSettingsOpen" @close="isSettingsOpen = false" />
      </div>
    </div>
  </nav>
</template>
