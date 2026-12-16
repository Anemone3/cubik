<script setup lang="ts">
import { ref } from 'vue'

import { PairingQr, TailscaleLink } from '@/features/pairing'
import { ReadinessChecklist, useSystemStore } from '@/features/system'
import { usePolling } from '@/shared/composables/usePolling'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Modal from '@/shared/ui/Modal.vue'
import PageHeader from '@/shared/ui/PageHeader.vue'

const system = useSystemStore()

const isPairingOpen = ref(false)

usePolling(system.refresh, 5000)
</script>

<template>
  <div class="mx-auto flex max-w-3xl flex-col gap-8">
    <PageHeader :title="system.cubicleName" subtitle="Estado de tu Root y de su red privada.">
      <template #actions>
        <Button @click="isPairingOpen = true">
          <template #icon><Icon :path="ICON.smartphone" /></template>
          Enlazar dispositivo
        </Button>
      </template>
    </PageHeader>

    <AsyncSection :resource="system.snapshot" :retry="system.refresh">
      <template #default="{ data }">
        <div class="flex flex-col gap-8">
          <section class="flex flex-col gap-3">
            <h2 class="text-title-md text-fg">Root</h2>
            <ReadinessChecklist :readiness="data.readiness" />
          </section>

          <section class="flex flex-col gap-3">
            <h2 class="text-title-md text-fg">Red privada</h2>
            <TailscaleLink :state="data.tailscale" />
          </section>
        </div>
      </template>
    </AsyncSection>

    <Modal :open="isPairingOpen" title="Enlazar dispositivo" @close="isPairingOpen = false">
      <p class="mb-5 text-body-md text-fg-muted">
        Escanea este código desde la app de Cubik en tu celular.
      </p>
      <PairingQr />
    </Modal>
  </div>
</template>
