import 'vue-router'

import type { OnboardingStep } from '@/features/onboarding/onboarding'

declare module 'vue-router' {
  interface RouteMeta {
    /** Links the route to a navigation section so the rail can highlight it. */
    sectionId?: string
    /** Marks the wizard's routes, which run full screen outside the shell. */
    onboarding?: boolean
    /** Which step of the wizard the route shows. */
    onboardingStep?: OnboardingStep
  }
}
