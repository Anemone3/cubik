import type { RouteMeta, RouteRecordRaw } from 'vue-router'

type SectionRoute = RouteRecordRaw & { meta: RouteMeta & { sectionId: string } }

/**
 * Wraps the routes of a feature that lives inside the app shell, so a forgotten
 * `meta.sectionId` (a navigation rail that quietly stops highlighting) is a
 * build error instead.
 */
export function sectionRoutes(routes: SectionRoute[]): RouteRecordRaw[] {
  return routes
}
