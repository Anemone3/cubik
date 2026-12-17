import type { RouteRecordRaw } from 'vue-router'

/**
 * Full screen, outside the app shell: the wizard is the whole screen until it
 * is finished.
 *
 * One route per step, so the URL is the state and a reload returns to the
 * same step.
 */
export const onboardingRoutes: RouteRecordRaw[] = [
  {
    path: '/onboarding',
    component: () => import('./views/OnboardingShell.view.vue'),
    meta: { onboarding: true },
    children: [
      { path: '', redirect: { name: 'onboarding-welcome' } },
      {
        path: 'welcome',
        name: 'onboarding-welcome',
        component: () => import('./views/WelcomeStep.view.vue'),
        meta: { onboardingStep: 'welcome' },
      },
      {
        path: 'cubicle',
        name: 'onboarding-cubicle',
        component: () => import('./views/CubicleStep.view.vue'),
        meta: { onboardingStep: 'cubicle' },
      },
      {
        path: 'join',
        name: 'onboarding-join',
        component: () => import('./views/JoinStep.view.vue'),
        meta: { onboardingStep: 'join' },
      },
      {
        path: 'space',
        name: 'onboarding-space',
        component: () => import('./views/SpaceStep.view.vue'),
        meta: { onboardingStep: 'space' },
      },
      {
        path: 'tailscale',
        name: 'onboarding-tailscale',
        component: () => import('./views/TailscaleStep.view.vue'),
        meta: { onboardingStep: 'tailscale' },
      },
      {
        path: 'pairing',
        name: 'onboarding-pairing',
        component: () => import('./views/PairingStep.view.vue'),
        meta: { onboardingStep: 'pairing' },
      },
    ],
  },
]
