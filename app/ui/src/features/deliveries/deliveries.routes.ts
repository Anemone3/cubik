import { sectionRoutes } from '@/shared/lib/sectionRoutes'

export const deliveriesRoutes = sectionRoutes([
  {
    path: 'deliveries',
    name: 'deliveries',
    component: () => import('./views/Deliveries.view.vue'),
    meta: { sectionId: 'deliveries' },
  },
])
