import { defineStore } from 'pinia'
import { ref } from 'vue'

/**
 * What the user has typed so far. Shared on purpose: the step renders the
 * fields and the shell's Continue button is what saves them. State only; the
 * saving lives in `useOnboarding`.
 */
export const useOnboardingStore = defineStore('onboarding', () => {
  const cubicleName = ref('')
  const ownerName = ref('')
  const isSaving = ref(false)
  const error = ref<string | null>(null)

  return { cubicleName, ownerName, isSaving, error }
})
