import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import {
  NAVIGATION_SECTIONS,
  type NavigationItem,
  type NavigationSection,
  type SubmenuRow,
} from './navigation'

/** Depth-first, so a group is immediately followed by the rows it holds. */
function flatten(items: NavigationItem[], depth = 0): SubmenuRow[] {
  return items.flatMap((item) => {
    const row: SubmenuRow = {
      label: item.label,
      routeName: item.routeName,
      depth,
      isGroup: item.items !== undefined,
    }
    return item.items ? [row, ...flatten(item.items, depth + 1)] : [row]
  })
}

/**
 * Owns the state of the left navigation: which section is open, which item is
 * active and whether the submenu panel is collapsed.
 */
export function useNavigation(sections: NavigationSection[] = NAVIGATION_SECTIONS) {
  const route = useRoute()
  const router = useRouter()

  const isSubmenuCollapsed = ref(false)

  // Each route declares the section it belongs to through `meta.sectionId`.
  const routeSectionId = computed(() => route.meta.sectionId ?? null)

  // A section that is only a grouping has no route, so opening it cannot be
  // expressed by navigation alone. The rail's own choice wins until the user
  // navigates somewhere that belongs to a different section.
  const openedSectionId = ref<string | null>(null)
  watch(routeSectionId, () => {
    openedSectionId.value = null
  })

  const activeSection = computed(
    () =>
      sections.find((section) => section.id === (openedSectionId.value ?? routeSectionId.value)) ??
      null,
  )

  // The view receives the final list. Walking the tree never happens in a template.
  const submenuItems = computed(() => flatten(activeSection.value?.items ?? []))

  const isSubmenuVisible = computed(
    () => submenuItems.value.length > 0 && !isSubmenuCollapsed.value,
  )

  function openSection(section: NavigationSection): void {
    isSubmenuCollapsed.value = false
    openedSectionId.value = section.id
    if (section.routeName) router.push({ name: section.routeName })
  }

  function openItem(routeName: string): void {
    router.push({ name: routeName })
  }

  function toggleSubmenu(): void {
    isSubmenuCollapsed.value = !isSubmenuCollapsed.value
  }

  function isActiveItem(routeName?: string): boolean {
    return routeName !== undefined && route.name === routeName
  }

  return {
    sections,
    activeSection,
    submenuItems,
    isSubmenuVisible,
    openSection,
    openItem,
    toggleSubmenu,
    isActiveItem,
  }
}
