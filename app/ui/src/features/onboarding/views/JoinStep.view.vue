<script setup lang="ts">
import { computed, ref } from 'vue'

import { TailscaleLink, TailscaleName } from '@/features/pairing'
import { joinProblemOf, RootLinkCard, useSetupStore } from '@/features/setup'
import { useSystemStore } from '@/features/system'
import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Spinner from '@/shared/ui/Spinner.vue'
import TextField from '@/shared/ui/TextField.vue'

const system = useSystemStore()
const setup = useSetupStore()

const rootUrl = ref('')
const deviceName = ref('')
const isJoining = ref(false)
const error = ref<string | null>(null)

const isNameReady = ref(false)
// Saving the name asks Tailscale for a new sign-in link, so the one on screen
// is dropped and read again.
const linkVersion = ref(0)

const isConnected = computed(() => system.tailscale === 'connected')
const canJoin = computed(
  () =>
    isConnected.value &&
    !isJoining.value &&
    rootUrl.value.trim() !== '' &&
    deviceName.value.trim() !== '',
)

async function join(): Promise<void> {
  if (!canJoin.value) return

  isJoining.value = true
  error.value = null

  try {
    await setup.join({
      rootUrl: rootUrl.value.trim(),
      // The Root lists a device under at most 60 characters.
      deviceName: deviceName.value.trim().slice(0, 60),
    })
    // The rail and the home screen now belong to the cubicle that was joined.
    await system.refresh()
  } catch (failure) {
    error.value = joinProblemOf(failure)
  } finally {
    isJoining.value = false
  }
}
</script>

<template>
  <section>
    <h1 class="mb-2 text-headline-lg">Únete a tu cubículo</h1>
    <p class="mb-8 text-body-lg text-fg-muted">
      Este equipo se conecta al Root por tu red privada de Tailscale. Solo necesitas el nombre del
      Root en esa red.
    </p>

    <!-- Joined: what is left is to see that the link works. -->
    <div v-if="setup.isMember" class="flex flex-col gap-4">
      <RootLinkCard />
      <p class="text-body-md text-fg-muted">
        Al finalizar verás los espacios del Root. Si quieres que este equipo aporte una carpeta
        propia, la creas después en «Espacios».
      </p>
    </div>

    <div v-else class="flex flex-col gap-8">
      <div class="flex flex-col gap-3">
        <h2 class="text-title-sm text-fg">1. Ponle nombre a este equipo</h2>
        <!-- One name for both places: Tailscale, and the Root's list of devices. -->
        <TailscaleName
          v-model="deviceName"
          v-model:ready="isNameReady"
          :state="system.tailscale"
          fixed-hint="Así aparecerá en la lista de dispositivos del Root."
          @saved="linkVersion++"
        />
      </div>

      <div class="flex flex-col gap-3">
        <h2 class="text-title-sm text-fg">2. Conecta este equipo a Tailscale</h2>
        <TailscaleLink :key="linkVersion" :state="system.tailscale" :login-locked="!isNameReady" />
        <p class="text-body-sm text-fg-subtle">Usa la misma cuenta de Tailscale que el Root.</p>
      </div>

      <form class="flex flex-col gap-6" @submit.prevent="join">
        <h2 class="text-title-sm text-fg">3. Indica dónde está el Root</h2>

        <fieldset :disabled="!isConnected || isJoining" class="flex flex-col gap-6">
          <TextField
            v-model="rootUrl"
            label="Nombre del Root en Tailscale"
            placeholder="cubik-root"
            hint="El nombre con el que aparece en tu lista de equipos de Tailscale. También sirve su dirección completa."
          />
        </fieldset>

        <Alert v-if="error" :message="error" />

        <Button type="submit" class="self-start" :disabled="!canJoin">
          <template v-if="isJoining" #icon><Spinner /></template>
          {{ isJoining ? 'Comprobando…' : 'Unirme al cubículo' }}
        </Button>

        <p class="text-body-sm text-fg-subtle">
          Cubik comprueba que esa dirección sea un equipo conectado a tu red de Tailscale y que en
          él haya un Root. Si no, no se envía nada.
        </p>
      </form>
    </div>
  </section>
</template>
