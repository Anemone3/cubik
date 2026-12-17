import { sectionRoutes } from '@/shared/lib/sectionRoutes'

export const homeRoutes = sectionRoutes([
  {
    path: '',
    name: 'home',
    component: () => import('./views/Home.view.vue'),
    meta: { sectionId: 'home' },
  },
])
