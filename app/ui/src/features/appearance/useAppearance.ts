import { computed, readonly, ref, watchEffect } from 'vue'

import { readStored, writeStored } from '@/shared/lib/storage'

import {
  COLOR_MODE_IDS,
  COLOR_MODES,
  DEFAULT_PREFERENCE,
  NAVIGATION_IDS,
  NAVIGATION_LABEL_IDS,
  NAVIGATION_LABELS,
  NAVIGATION_POSITION_IDS,
  NAVIGATION_POSITIONS,
  NAVIGATIONS,
  oneOf,
  THEME_IDS,
  THEMES,
  type ColorMode,
  type NavigationLabel,
  type NavigationPosition,
  type NavigationStyle,
  type ResolvedColorMode,
  type ThemeId,
} from './appearance'

// Each axis has its own key and falls back on its own: a palette renamed in a
// later release should not also throw away a working light/dark choice.
const KEYS = {
  theme: 'theme',
  mode: 'color-mode',
  navigation: 'navigation-style',
  position: 'navigation-position',
  label: 'navigation-label',
} as const

/**
 * One document, one appearance, so the state is module scoped: every caller
 * reads and writes the same value. It is read synchronously on import, before
 * the first paint, so a reload never flashes the default palette.
 */
const themeId = ref<ThemeId>(oneOf(THEME_IDS, readStored(KEYS.theme), DEFAULT_PREFERENCE.theme))
const mode = ref<ColorMode>(oneOf(COLOR_MODE_IDS, readStored(KEYS.mode), DEFAULT_PREFERENCE.mode))
const navigation = ref<NavigationStyle>(
  oneOf(NAVIGATION_IDS, readStored(KEYS.navigation), DEFAULT_PREFERENCE.navigation),
)
const position = ref<NavigationPosition>(
  oneOf(NAVIGATION_POSITION_IDS, readStored(KEYS.position), DEFAULT_PREFERENCE.position),
)
const label = ref<NavigationLabel>(
  oneOf(NAVIGATION_LABEL_IDS, readStored(KEYS.label), DEFAULT_PREFERENCE.label),
)

// Kept live rather than read once, so a machine that flips to dark at sunset
// takes the app with it while it is still open.
const systemQuery = window.matchMedia('(prefers-color-scheme: dark)')
const systemPrefersDark = ref(systemQuery.matches)
systemQuery.addEventListener('change', (event) => {
  systemPrefersDark.value = event.matches
})

const resolvedMode = computed<ResolvedColorMode>(() => {
  if (mode.value !== 'system') return mode.value
  return systemPrefersDark.value ? 'dark' : 'light'
})

// Colour is two attributes and nothing else: the cascade does the repaint, so
// no component subscribes to the palette. The navigation style cannot work
// that way (it changes which elements are drawn), so the rail reads it as props.
watchEffect(() => {
  const root = document.documentElement
  root.dataset.theme = themeId.value
  root.dataset.mode = resolvedMode.value
})

export function useAppearance() {
  function selectTheme(id: ThemeId): void {
    themeId.value = id
    writeStored(KEYS.theme, id)
  }

  function selectMode(next: ColorMode): void {
    mode.value = next
    writeStored(KEYS.mode, next)
  }

  function selectNavigation(next: NavigationStyle): void {
    navigation.value = next
    writeStored(KEYS.navigation, next)
  }

  function selectPosition(next: NavigationPosition): void {
    position.value = next
    writeStored(KEYS.position, next)
  }

  function selectLabel(next: NavigationLabel): void {
    label.value = next
    writeStored(KEYS.label, next)
  }

  return {
    themes: THEMES,
    modes: COLOR_MODES,
    navigations: NAVIGATIONS,
    positions: NAVIGATION_POSITIONS,
    labels: NAVIGATION_LABELS,
    activeThemeId: readonly(themeId),
    activeMode: readonly(mode),
    activeNavigation: readonly(navigation),
    activePosition: readonly(position),
    activeLabel: readonly(label),
    selectTheme,
    selectMode,
    selectNavigation,
    selectPosition,
    selectLabel,
  }
}
