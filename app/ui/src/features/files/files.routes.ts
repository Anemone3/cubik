import { sectionRoutes } from '@/shared/lib/sectionRoutes'

export const filesRoutes = sectionRoutes([
  {
    path: 'files',
    name: 'files',
    component: () => import('./views/Files.view.vue'),
    meta: { sectionId: 'files' },
  },
])
