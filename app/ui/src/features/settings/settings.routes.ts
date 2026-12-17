import { sectionRoutes } from '@/shared/lib/sectionRoutes'

export const settingsRoutes = sectionRoutes([
  {
    path: 'settings',
    name: 'settings',
    component: () => import('./views/Settings.view.vue'),
    meta: { sectionId: 'settings' },
  },
])
