// Public API of the feature. Other features import from here, never from inside.
export { default as AppearancePanel } from './components/AppearancePanel.vue'
export { useAppearance } from './useAppearance'
export type { NavigationLabel, NavigationPosition, NavigationStyle } from './appearance'
