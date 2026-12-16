import { sectionRoutes } from '@/shared/lib/sectionRoutes'

export const devicesRoutes = sectionRoutes([
  {
    path: 'devices',
    name: 'devices',
    component: () => import('./views/Devices.view.vue'),
    meta: { sectionId: 'devices' },
  },
])
