import { sectionRoutes } from '@/shared/lib/sectionRoutes'

export const spacesRoutes = sectionRoutes([
  {
    path: 'spaces',
    name: 'spaces',
    component: () => import('./views/Spaces.view.vue'),
    meta: { sectionId: 'spaces' },
  },
])
