<script setup lang="ts">
import { computed, ref } from 'vue'

import { PairingQr } from '@/features/pairing'
import { useLive } from '@/shared/composables/useLive'
import { messageOf, Resource } from '@/shared/lib/resource'
import Alert from '@/shared/ui/Alert.vue'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Modal from '@/shared/ui/Modal.vue'
import PageHeader from '@/shared/ui/PageHeader.vue'

import DeviceCard from '../components/DeviceCard.vue'
import { listDevices, removeDevice, type Device } from '../devices.api'

const devices = ref<Resource<Device[]>>(Resource.loading())
const error = ref<string | null>(null)
const isPairingOpen = ref(false)

async function load(): Promise<void> {
  try {
    devices.value = Resource.success(await listDevices())
  } catch (failure) {
    devices.value = Resource.error(messageOf(failure), devices.value.data)
  }
}

// Who is connected changes on its own: the backend says when, and the list
// is read again.
useLive(load, ['devices.changed'])

const summary = computed(() => {
  const list = devices.value.data ?? []
  const connected = list.filter((device) => device.online).length

  if (list.length === 0) return 'Los celulares y computadoras enlazados a tu cubículo.'
  if (list.some((device) => device.online === null)) {
    return `${list.length} enlazados. Tailscale no responde, así que no se sabe cuáles están conectados.`
  }

  return `${connected} de ${list.length} conectados ahora.`
})

async function remove(id: string): Promise<void> {
  error.value = null

  try {
    await removeDevice(id)
    await load()
  } catch (failure) {
    error.value = messageOf(failure)
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-3xl flex-col gap-8">
    <PageHeader title="Dispositivos" :subtitle="summary">
      <template #actions>
        <Button @click="isPairingOpen = true">
          <template #icon><Icon :path="ICON.plus" /></template>
          Enlazar dispositivo
        </Button>
      </template>
    </PageHeader>

    <Alert v-if="error" :message="error" />

    <AsyncSection :resource="devices" :retry="load">
      <template #default="{ data }">
        <p
          v-if="data.length === 0"
          class="rounded-lg border border-dashed border-line px-6 py-10 text-center text-body-md text-fg-muted"
        >
          Todavía no hay dispositivos. Un celular aparece aquí cuando escanea el código de enlace, y
          una computadora cuando se une desde su propio Cubik.
        </p>

        <ul v-else class="flex flex-col gap-4">
          <li v-for="device in data" :key="device.id">
            <DeviceCard :device="device" @remove="remove(device.id)" />
          </li>
        </ul>
      </template>
    </AsyncSection>

    <Modal :open="isPairingOpen" title="Enlazar dispositivo" @close="isPairingOpen = false">
      <div class="flex flex-col gap-5 text-body-md text-fg-muted">
        <div>
          <p class="mb-3 text-title-sm text-fg">Un celular</p>
          <p class="mb-4">Escanea este código desde la app de Cubik.</p>
          <PairingQr />
        </div>
        <div>
          <p class="mb-1 text-title-sm text-fg">Una computadora</p>
          <p>
            Instala Cubik en ella, elige «Unirme a un cubículo» y escribe el nombre de este Root en
            tu red de Tailscale.
          </p>
        </div>
      </div>
    </Modal>
  </div>
</template>
