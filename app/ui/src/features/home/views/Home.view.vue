<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'

import { TailscaleLink } from '@/features/pairing'
import { RootLinkCard, useSetupStore } from '@/features/setup'
import { ReadinessChecklist, useSystemStore } from '@/features/system'
import { usePolling } from '@/shared/composables/usePolling'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import PageHeader from '@/shared/ui/PageHeader.vue'

const system = useSystemStore()
const setup = useSetupStore()
const router = useRouter()

usePolling(system.refresh, 5000)

// A member shows the cubicle it joined, which lives on the Root.
const title = computed(() => setup.state.data?.cubicleName ?? system.cubicleName)
</script>

<template>
  <div class="mx-auto flex max-w-3xl flex-col gap-8">
    <PageHeader
      :title="title"
      :subtitle="
        setup.isMember
          ? 'Este equipo forma parte de este cubículo. El Root está en otro equipo.'
          : 'Estado de tu Root y de su red privada.'
      "
    >
      <template v-if="!setup.isMember" #actions>
        <Button @click="router.push({ name: 'devices' })">
          <template #icon><Icon :path="ICON.monitor" /></template>
          Dispositivos
        </Button>
      </template>
    </PageHeader>

    <section v-if="setup.isMember" class="flex flex-col gap-3">
      <h2 class="text-title-md text-fg">Vínculo con el Root</h2>
      <RootLinkCard />
    </section>

    <AsyncSection :resource="system.snapshot" :retry="system.refresh">
      <template #default="{ data }">
        <div class="flex flex-col gap-8">
          <section class="flex flex-col gap-3">
            <h2 class="text-title-md text-fg">{{ setup.isMember ? 'Este equipo' : 'Root' }}</h2>
            <ReadinessChecklist :readiness="data.readiness" />
          </section>

          <section class="flex flex-col gap-3">
            <h2 class="text-title-md text-fg">Red privada</h2>
            <TailscaleLink
              :state="data.tailscale"
              :https="setup.isMember ? undefined : data.tailnetHttps"
            />
          </section>
        </div>
      </template>
    </AsyncSection>
  </div>
</template>
