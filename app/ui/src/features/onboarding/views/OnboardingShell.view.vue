<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'

import { useSetupStore } from '@/features/setup'
import { ReadinessChecklist, useSystemStore, type SystemStatus } from '@/features/system'
import { useEvent, useLive } from '@/shared/composables/useLive'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import IconButton from '@/shared/ui/IconButton.vue'
import { ICON } from '@/shared/ui/icons'
import Spinner from '@/shared/ui/Spinner.vue'

import { useOnboarding } from '../useOnboarding'

// Container: owns the wizard and keeps the Root's state fresh for every step.
const system = useSystemStore()
const setup = useSetupStore()
const router = useRouter()
const {
  step,
  stepNumber,
  totalSteps,
  isOffPath,
  canGoBack,
  canContinue,
  isSkipping,
  continueLabel,
  goNext,
  goBack,
} = useOnboarding()

// Tailscale's state arrives by itself, which is what the sign-in step waits
// for. While the Root is still starting there is no channel yet, and this asks
// on a timer instead.
useEvent<SystemStatus>('system.status', system.applyStatus)
useLive(
  () => Promise.all([system.refresh(), setup.ensureLoaded()]),
  ['system.changed', 'setup.changed'],
  3000,
)

/**
 * Starting the Root is not a step: nobody has to do anything. The wizard just
 * waits for it and only talks about it when a check fails.
 */
const readiness = computed(() => system.snapshot.data?.readiness)
const hasBooted = computed(() => readiness.value !== undefined && setup.state.data !== undefined)
const bootProblem = computed(() =>
  system.snapshot.status === 'error' ? system.snapshot.message : null,
)

// A configured machine has no use for the welcome: that is where its role is
// chosen. The same goes for a step of the other role's path.
watch(
  () => (setup.isConfigured && step.value === 'welcome') || isOffPath.value,
  (isMisplaced) => {
    if (isMisplaced) {
      void router.replace({ name: setup.isConfigured ? 'home' : 'onboarding-welcome' })
    }
  },
  { immediate: true },
)
</script>

<template>
  <div class="min-h-screen bg-canvas text-fg">
    <header v-if="hasBooted && system.isRootReady" class="border-b border-line-subtle px-6 py-4">
      <div class="mx-auto flex max-w-3xl items-center gap-2">
        <span
          v-for="index in totalSteps"
          :key="index"
          class="h-1 flex-1 rounded-full transition-colors"
          :class="index <= stepNumber ? 'bg-rail' : 'bg-line'"
        />
      </div>

      <div class="mx-auto mt-4 flex max-w-3xl items-center justify-between">
        <IconButton label="Atrás" variant="outlined" :disabled="!canGoBack" @click="goBack">
          <Icon :path="ICON.arrowLeft" />
        </IconButton>

        <span class="text-label-lg text-fg-subtle">Paso {{ stepNumber }} de {{ totalSteps }}</span>

        <Button
          :variant="isSkipping ? 'outlined' : 'filled'"
          :disabled="!canContinue"
          @click="goNext"
        >
          {{ continueLabel }}
        </Button>
      </div>
    </header>

    <main class="mx-auto my-8 max-w-3xl rounded-xl bg-panel px-8 py-10">
      <div
        v-if="!hasBooted"
        class="flex flex-col items-center gap-3 py-12 text-center"
        aria-live="polite"
      >
        <Spinner />
        <p class="text-title-md text-fg">Preparando tu cubículo…</p>
        <p v-if="bootProblem" class="text-body-md text-fg-muted">{{ bootProblem }}</p>
      </div>

      <section v-else-if="readiness && !system.isRootReady">
        <h1 class="mb-2 text-headline-lg">El Root no pudo iniciarse</h1>
        <p class="mb-8 text-body-lg text-fg-muted">
          Reinicia Cubik. Si sigue igual, revisa que la carpeta de almacenamiento tenga permisos de
          escritura. Esta pantalla se actualiza sola.
        </p>
        <ReadinessChecklist :readiness="readiness" />
      </section>

      <RouterView v-else />
    </main>
  </div>
</template>
