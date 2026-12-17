import { sectionRoutes } from '@/shared/lib/sectionRoutes'

export const cloudRoutes = sectionRoutes([
  {
    path: 'cloud',
    name: 'cloud',
    component: () => import('./views/Cloud.view.vue'),
    meta: { sectionId: 'cloud' },
  },
])
