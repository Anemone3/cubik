// Public API of the feature. Other features import from here, never from inside.
export { default as RootSpaces } from './components/RootSpaces.vue'
export { default as SpaceCard } from './components/SpaceCard.vue'
export { default as SpaceCreator } from './components/SpaceCreator.vue'
export { FILE_KIND_LABELS, SPACE_STATE_LABELS } from './spaces.messages'
export { useSpacesStore } from './spaces.store'
export type { FileKind, Space, SpaceState } from './spaces.api'
