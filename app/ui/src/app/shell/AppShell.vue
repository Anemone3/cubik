<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'

import { useAppearance } from '@/features/appearance'
import { useSetupStore } from '@/features/setup'
import { useSystemStore } from '@/features/system'

import NavigationRail from './components/NavigationRail.vue'
import NavigationSubmenu from './components/NavigationSubmenu.vue'
import type { RailBrand } from './navigation'
import { useNavigation } from './useNavigation'

// Container: the only one that knows the composables; children just take props.
const {
  sections,
  activeSection,
  submenuItems,
  isSubmenuVisible,
  openSection,
  openItem,
  toggleSubmenu,
  isActiveItem,
} = useNavigation()

const { activeNavigation, activePosition, activeLabel } = useAppearance()

const system = useSystemStore()
const setup = useSetupStore()
const router = useRouter()

const visibleSections = computed(() =>
  sections.filter((section) => !(section.rootOnly && setup.isMember)),
)

// A member shows the cubicle it joined, not the name its own install was born with.
const brand = computed<RailBrand>(() => ({
  name: setup.state.data?.cubicleName ?? system.cubicleName,
  routeName: 'home',
}))
</script>

<template>
  <div class="flex h-screen gap-3 bg-canvas p-3 text-fg">
    <NavigationRail
      :brand="brand"
      :sections="visibleSections"
      :active-section-id="activeSection?.id ?? null"
      :navigation="activeNavigation"
      :position="activePosition"
      :label="activeLabel"
      @select-brand="router.push({ name: brand.routeName })"
      @select="openSection"
    />

    <div class="flex flex-1 overflow-hidden rounded-xl bg-panel">
      <NavigationSubmenu
        v-if="isSubmenuVisible && activeSection"
        :title="activeSection.label"
        :items="submenuItems"
        :is-active="isActiveItem"
        @select="openItem"
        @collapse="toggleSubmenu"
      />

      <main class="flex-1 overflow-y-auto px-10 py-8">
        <RouterView />
      </main>
    </div>
  </div>
</template>
