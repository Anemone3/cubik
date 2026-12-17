<script setup lang="ts">
import { ref } from 'vue'

import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Modal from '@/shared/ui/Modal.vue'
import Spinner from '@/shared/ui/Spinner.vue'

import { leaveCubicle } from '../setup.api'
import { joinProblemOf } from '../setup.messages'
import { useSetupStore } from '../setup.store'

/**
 * On a member: takes this machine out of the cubicle it joined. Asked twice,
 * because it sends the machine back to the first-run setup.
 */
const setup = useSetupStore()

const isConfirming = ref(false)
const isLeaving = ref(false)
const error = ref<string | null>(null)
/** It left, but the Root could not be told. Said before moving on. */
const rootWasNotTold = ref(false)

/**
 * A full load, not a route change: nothing that was read from the cubicle it
 * left may stay on screen, and the setup starts from what the backend says.
 */
function goToSetup(): void {
  window.location.assign(import.meta.env.BASE_URL)
}

async function leave(): Promise<void> {
  isLeaving.value = true
  error.value = null

  try {
    const { removedFromRoot } = await leaveCubicle()

    if (removedFromRoot) return goToSetup()

    rootWasNotTold.value = true
  } catch (failure) {
    error.value = joinProblemOf(failure)
  } finally {
    isLeaving.value = false
  }
}

/** Once it has left there is no screen to go back to. */
function close(): void {
  if (rootWasNotTold.value) return goToSetup()
  if (!isLeaving.value) isConfirming.value = false
}
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-4 rounded-md bg-surface px-4 py-3">
    <div class="min-w-0 flex-1">
      <p class="text-title-sm text-fg">Salir del cubículo</p>
      <p class="text-body-sm text-fg-muted">
        Este equipo deja de pertenecer a «{{ setup.state.data?.cubicleName }}» y vuelve a la
        configuración inicial.
      </p>
    </div>
    <Button variant="outlined" @click="isConfirming = true">Salir del cubículo</Button>
  </div>

  <Modal
    :open="isConfirming"
    :title="rootWasNotTold ? 'Saliste del cubículo' : `Salir de «${setup.state.data?.cubicleName}»`"
    @close="close"
  >
    <p v-if="rootWasNotTold" class="text-body-md text-fg-muted">
      El Root no respondió, así que todavía muestra este equipo en su lista. Quítalo allí, en
      «Dispositivos», cuando vuelva a estar conectado.
    </p>

    <div v-else class="flex flex-col gap-3 text-body-md text-fg-muted">
      <p>
        Este equipo dejará de ver los espacios del Root, y el Root lo quitará de sus dispositivos.
        Después podrás unirlo a otro cubículo o crear uno aquí.
      </p>
      <p>
        Los espacios de este equipo, sus carpetas y sus archivos se quedan como están. También sigue
        conectado a Tailscale.
      </p>
      <Alert v-if="error" :message="error" />
    </div>

    <template #actions>
      <Button v-if="rootWasNotTold" @click="goToSetup">Continuar</Button>
      <template v-else>
        <Button variant="text" :disabled="isLeaving" @click="close">Cancelar</Button>
        <Button :disabled="isLeaving" @click="leave">
          <template v-if="isLeaving" #icon><Spinner /></template>
          {{ isLeaving ? 'Saliendo…' : 'Salir del cubículo' }}
        </Button>
      </template>
    </template>
  </Modal>
</template>
