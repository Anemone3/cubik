import { createRouter, createWebHistory } from 'vue-router'

import { cloudRoutes } from '@/features/cloud/cloud.routes'
import { devicesRoutes } from '@/features/devices/devices.routes'
import { deliveriesRoutes } from '@/features/deliveries/deliveries.routes'
import { filesRoutes } from '@/features/files/files.routes'
import { homeRoutes } from '@/features/home/home.routes'
import { onboardingRoutes } from '@/features/onboarding/onboarding.routes'
import { settingsRoutes } from '@/features/settings/settings.routes'
import { useSetupStore } from '@/features/setup'
import { spacesRoutes } from '@/features/spaces/spaces.routes'

import AppShell from './shell/AppShell.vue'

// Each feature exports its own routes; this file only assembles them.
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    ...onboardingRoutes,
    {
      path: '/',
      component: AppShell,
      children: [
        ...homeRoutes,
        ...filesRoutes,
        ...deliveriesRoutes,
        ...spacesRoutes,
        ...cloudRoutes,
        ...devicesRoutes,
        ...settingsRoutes,
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: { name: 'home' } },
  ],
})

/**
 * The dashboard opens only for a configured cubicle. The Root is the one that
 * knows, so the answer is the same from any browser.
 *
 * A Root that does not answer counts as not configured: the wizard is the
 * screen that knows how to wait for it, and it leaves by itself if the cubicle
 * turns out to be configured.
 */
router.beforeEach(async (to) => {
  if (to.meta.onboarding) return true

  const setup = useSetupStore()
  await setup.ensureLoaded()

  return setup.isConfigured ? true : { name: 'onboarding-welcome' }
})

export default router
