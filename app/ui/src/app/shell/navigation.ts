import { ICON } from '@/shared/ui/icons'

export interface NavigationItem {
  label: string
  /** Absent while the destination does not exist yet: the item shows, disabled. */
  routeName?: string
  /** Nested entries. An item that has them is a group: a heading, not a destination. */
  items?: NavigationItem[]
}

/** A submenu row, already flattened for rendering: indentation is data, not nested markup. */
export interface SubmenuRow {
  label: string
  routeName?: string
  depth: number
  isGroup: boolean
}

export interface NavigationSection {
  id: string
  label: string
  /** SVG path 'd' attribute, rendered by the rail. */
  iconPath: string
  /** Route opened on click. Absent for a section that only reveals its submenu. */
  routeName?: string
  /** Empty means the section has no submenu panel. */
  items: NavigationItem[]
  /** Hidden on a machine that joined someone else's cubicle. */
  rootOnly?: boolean
}

/** The mark at the top of the rail. It names the cubicle and opens its overview. */
export interface RailBrand {
  name: string
  routeName: string
}

/**
 * Single source of truth for the left navigation. Adding a module is one entry
 * here plus its routes, and the rail wires itself.
 */
export const NAVIGATION_SECTIONS: NavigationSection[] = [
  { id: 'home', label: 'Inicio', iconPath: ICON.home, routeName: 'home', items: [] },
  { id: 'files', label: 'Archivos', iconPath: ICON.folder, routeName: 'files', items: [] },
  {
    id: 'deliveries',
    label: 'Entregas',
    iconPath: ICON.upload,
    routeName: 'deliveries',
    items: [],
  },
  { id: 'spaces', label: 'Espacios', iconPath: ICON.hardDrive, routeName: 'spaces', items: [] },
  {
    id: 'cloud',
    label: 'Nube',
    iconPath: ICON.cloud,
    routeName: 'cloud',
    // On every machine: each one backs up its own Spaces.
    items: [],
  },
  {
    id: 'devices',
    label: 'Dispositivos',
    iconPath: ICON.monitor,
    routeName: 'devices',
    items: [],
    // The Root is the one that keeps the list. A member is one of its entries.
    rootOnly: true,
  },
]
