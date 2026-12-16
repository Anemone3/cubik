import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useSetupStore } from '@/features/setup'
import { useSystemStore } from '@/features/system'
import { HttpError } from '@/shared/lib/http'
import { messageOf } from '@/shared/lib/resource'

import { ONBOARDING_STEPS, type OnboardingStep } from './onboarding'
import { useOnboardingStore } from './onboarding.store'

/** State and actions of the wizard. The views only render what this returns. */
export function useOnboarding() {
  const system = useSystemStore()
  const setup = useSetupStore()
  const draft = useOnboardingStore()
  const route = useRoute()
  const router = useRouter()

  // The URL owns which step is open, so a reload lands exactly where it was.
  const step = computed<OnboardingStep>(() => route.meta.onboardingStep ?? 'welcome')
  const stepIndex = computed(() => ONBOARDING_STEPS.indexOf(step.value))
  const isLastStep = computed(() => stepIndex.value === ONBOARDING_STEPS.length - 1)

  /** The cubicle step still has to save: its fields are a draft until then. */
  const isNamingCubicle = computed(() => step.value === 'cubicle' && !setup.isConfigured)

  /** Tailscale never blocks the setup: without it the step is skipped, not stuck. */
  const isSkipping = computed(() => step.value === 'tailscale' && system.tailscale !== 'connected')

  const canContinue = computed(() => {
    if (draft.isSaving) return false
    if (!isNamingCubicle.value) return true

    return draft.cubicleName.trim() !== '' && draft.ownerName.trim() !== ''
  })

  // Once the cubicle exists the welcome is behind: that screen is where one is
  // created, so there is nothing to go back to.
  const canGoBack = computed(() => stepIndex.value > (setup.isConfigured ? 1 : 0))

  const continueLabel = computed(() => {
    if (draft.isSaving) return 'Guardando…'
    if (isLastStep.value) return 'Finalizar'
    return isSkipping.value ? 'Omitir por ahora' : 'Continuar'
  })

  /** `true` when the cubicle ends up configured, by this call or by another tab. */
  async function saveCubicle(): Promise<boolean> {
    draft.isSaving = true
    draft.error = null

    try {
      await setup.configure({
        cubicleName: draft.cubicleName.trim(),
        ownerName: draft.ownerName.trim(),
      })
      // The rail and the home screen show the name the Root now has.
      await system.refresh()
      return true
    } catch (error) {
      // 409: it was configured meanwhile. Show what the Root has instead.
      if (error instanceof HttpError && error.status === 409) {
        await setup.load()
        return setup.isConfigured
      }

      draft.error = messageOf(error)
      return false
    } finally {
      draft.isSaving = false
    }
  }

  async function goNext(): Promise<void> {
    if (isNamingCubicle.value && !(await saveCubicle())) return

    const next = ONBOARDING_STEPS[stepIndex.value + 1]

    await router.push({ name: next ? `onboarding-${next}` : 'home' })
  }

  async function goBack(): Promise<void> {
    const previous = ONBOARDING_STEPS[stepIndex.value - 1]

    if (previous && canGoBack.value) await router.push({ name: `onboarding-${previous}` })
  }

  return {
    step,
    stepNumber: computed(() => stepIndex.value + 1),
    totalSteps: ONBOARDING_STEPS.length,
    canGoBack,
    canContinue,
    isSkipping,
    continueLabel,
    goNext,
    goBack,
  }
}
