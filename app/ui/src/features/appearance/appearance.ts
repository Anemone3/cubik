/**
 * Palette and mode are independent axes owning different roles. The palette is
 * the ACCENT (buttons, selection, lines); the mode is the NEUTRAL ramp
 * (backgrounds, the rail, the ink). A theme is an identity, not a set of
 * colours: the values live in `assets/main.css`, so switching either axis is
 * one attribute and the cascade repaints everything.
 */
export const THEME_IDS = ['purple', 'deep-purple', 'rose', 'amber', 'teal'] as const
export type ThemeId = (typeof THEME_IDS)[number]

export const COLOR_MODE_IDS = ['light', 'dark', 'system'] as const
export type ColorMode = (typeof COLOR_MODE_IDS)[number]

/** What `data-mode` can actually be. `system` resolves to one of these. */
export type ResolvedColorMode = Exclude<ColorMode, 'system'>

/**
 * Three skins over the same navigation tree. Only the class strings differ:
 *
 *   rail      one dark pill holding everything
 *   floating  the pill dissolves; each group becomes its own card
 *   soft      no column at all, the controls sit straight on the page
 */
export const NAVIGATION_IDS = ['rail', 'floating', 'soft'] as const
export type NavigationStyle = (typeof NAVIGATION_IDS)[number]

/** Whether each control says what it is, or leans on the icon plus a tooltip. */
export const NAVIGATION_LABEL_IDS = ['hidden', 'expanded'] as const
export type NavigationLabel = (typeof NAVIGATION_LABEL_IDS)[number]

/** Where the section icons sit. The brand stays on top and settings at the bottom. */
export const NAVIGATION_POSITION_IDS = ['top', 'center'] as const
export type NavigationPosition = (typeof NAVIGATION_POSITION_IDS)[number]

export interface Option<Id extends string> {
  id: Id
  label: string
}

export const THEMES: Option<ThemeId>[] = [
  { id: 'purple', label: 'Morado' },
  { id: 'deep-purple', label: 'Morado intenso' },
  { id: 'rose', label: 'Rosa' },
  { id: 'amber', label: 'Ámbar' },
  { id: 'teal', label: 'Turquesa' },
]

export const COLOR_MODES: Option<ColorMode>[] = [
  { id: 'light', label: 'Claro' },
  { id: 'dark', label: 'Oscuro' },
  { id: 'system', label: 'Sistema' },
]

export const NAVIGATIONS: Option<NavigationStyle>[] = [
  { id: 'rail', label: 'Barra' },
  { id: 'floating', label: 'Flotante' },
  { id: 'soft', label: 'Suave' },
]

export const NAVIGATION_LABELS: Option<NavigationLabel>[] = [
  { id: 'hidden', label: 'Ocultas' },
  { id: 'expanded', label: 'Visibles' },
]

export const NAVIGATION_POSITIONS: Option<NavigationPosition>[] = [
  { id: 'top', label: 'Arriba' },
  { id: 'center', label: 'Centro' },
]

export interface AppearancePreference {
  theme: ThemeId
  mode: ColorMode
  navigation: NavigationStyle
  position: NavigationPosition
  label: NavigationLabel
}

/** Following the operating system is the only default nobody has to correct. */
export const DEFAULT_PREFERENCE: AppearancePreference = {
  theme: 'purple',
  mode: 'system',
  navigation: 'rail',
  position: 'top',
  label: 'hidden',
}

/** Narrows a stored string to one of `ids`, falling back when it is not one. */
export function oneOf<Id extends string>(
  ids: readonly Id[],
  value: string | null,
  fallback: Id,
): Id {
  return ids.includes(value as Id) ? (value as Id) : fallback
}
