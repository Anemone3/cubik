<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { HttpError } from '@/shared/lib/http'
import { messageOf, Resource } from '@/shared/lib/resource'
import AsyncSection from '@/shared/ui/AsyncSection.vue'

import { getPairingPayload, pairingQrUrl, type PairingPayload } from '../pairing.api'

const payload = ref<Resource<PairingPayload>>(Resource.loading())

async function load(): Promise<void> {
  payload.value = Resource.loading(payload.value.data)

  try {
    payload.value = Resource.success(await getPairingPayload())
  } catch (error) {
    // 503 is the Root saying it has no private address yet, not a failure.
    const message =
      error instanceof HttpError && error.status === 503
        ? 'El código aparece cuando Tailscale está conectado. Vincúlalo y vuelve a intentarlo.'
        : messageOf(error)

    payload.value = Resource.error(message)
  }
}

onMounted(load)
</script>

<template>
  <AsyncSection :resource="payload" :retry="load">
    <template #default="{ data }">
      <div class="flex flex-col items-center gap-5 text-center">
        <!-- White on purpose in both modes: a scanner needs dark modules on a light field. -->
        <img
          :src="pairingQrUrl(data.baseUrl)"
          :alt="`Código QR para enlazar un dispositivo con ${data.name}`"
          width="240"
          height="240"
          class="size-60 rounded-md bg-white"
        />

        <div class="flex flex-col gap-1">
          <p class="text-label-md text-fg-subtle">Dirección de tu Root</p>
          <p class="text-body-md break-all text-fg select-all">{{ data.baseUrl }}</p>
        </div>
      </div>
    </template>
  </AsyncSection>
</template>
