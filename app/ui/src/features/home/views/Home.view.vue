<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'

import { TailscaleLink } from '@/features/pairing'
import { RootLinkCard, rootLinkStatusOf, useSetupStore } from '@/features/setup'
import { RootSpaces, useSpacesStore } from '@/features/spaces'
import { ReadinessChecklist, useSystemStore, type SystemStatus } from '@/features/system'
import { useEvent, useLive } from '@/shared/composables/useLive'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import PageHeader from '@/shared/ui/PageHeader.vue'

const system = useSystemStore()
const setup = useSetupStore()
const spaces = useSpacesStore()
const router = useRouter()

// The connection state arrives by itself. The rest is read again when the
// backend says it changed.
useEvent<SystemStatus>('system.status', system.applyStatus)
useLive(system.refresh, ['system.changed'])
// Only a member has a Root to ask.
useLive(async () => {
  if (setup.isMember) await spaces.loadRoot()
}, ['root-spaces.changed'])

// A member shows the cubicle it joined, which lives on the Root.
const title = computed(() => setup.state.data?.cubicleName ?? system.cubicleName)

/** Next to the name, so whether the cubicle is within reach is the first thing read. */
const linkStatus = computed(() => (setup.isMember ? rootLinkStatusOf(setup.link.data) : null))

/** How many Spaces the Root has and how many answer. Empty until it is known. */
const rootSpacesSummary = computed(() => {
  const list = spaces.rootSpaces.data

  if (!list) return ''
  if (list.length === 0) return 'Lo que el cubículo guarda vive en ellos.'

  const ready = list.filter((space) => space.state === 'ready').length

  return list.length === 1
    ? `1 espacio, ${ready === 1 ? 'activo' : 'no activo ahora'}.`
    : `${list.length} espacios, ${ready} activos.`
})

/**
 * On a member this screen is about the cubicle. How this machine is doing
 * lives in Settings, and shows up here only when it needs somebody: a failed
 * check, or Tailscale waiting for something only a person can do.
 */
const attention = computed(() => {
  if (!setup.isMember || !system.snapshot.data) return null
  if (!system.isRootReady) return 'Una comprobación de este equipo falló.'

  // Starting sorts itself out in a few seconds.
  return system.tailscale === 'connected' || system.tailscale === 'starting'
    ? null
    : 'Tailscale no está conectado, así que este equipo no puede hablar con el Root.'
})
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
      <!-- Text plus a dot, so the state never depends on colour alone. -->
      <template v-if="linkStatus" #status>
        <span
          class="flex items-center gap-2 rounded-full border border-line px-3 py-1 text-label-md"
          :class="linkStatus.ok ? 'text-fg' : 'text-fg-muted'"
        >
          <span
            class="size-2 rounded-full"
            :class="linkStatus.ok ? 'bg-fg' : 'border border-fg-subtle'"
          />
          {{ linkStatus.ok ? 'Conectado' : 'Sin conexión con el Root' }}
        </span>
      </template>

      <template v-if="!setup.isMember" #actions>
        <Button @click="router.push({ name: 'devices' })">
          <template #icon><Icon :path="ICON.monitor" /></template>
          Dispositivos
        </Button>
      </template>
    </PageHeader>

    <template v-if="setup.isMember">
      <div
        v-if="attention"
        role="status"
        class="flex flex-wrap items-center gap-4 rounded-md border border-error-line bg-error-container px-4 py-3 text-error"
      >
        <Icon :path="ICON.alert" />
        <div class="min-w-0 flex-1">
          <p class="text-title-sm">Este equipo necesita atención</p>
          <p class="text-body-sm">{{ attention }}</p>
        </div>
        <Button variant="outlined" @click="router.push({ name: 'settings' })"
          >Ver en Ajustes</Button
        >
      </div>

      <section class="flex flex-col gap-3">
        <h2 class="text-title-md text-fg">Vínculo con el Root</h2>
        <RootLinkCard />
      </section>

      <section class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div class="min-w-0">
            <h2 class="text-title-md text-fg">Espacios del Root</h2>
            <p v-if="rootSpacesSummary" class="text-body-sm text-fg-muted">
              {{ rootSpacesSummary }}
            </p>
          </div>
          <Button variant="outlined" @click="router.push({ name: 'spaces' })">
            <template #icon><Icon :path="ICON.hardDrive" /></template>
            Ir a Espacios
          </Button>
        </div>
        <RootSpaces />
      </section>
    </template>

    <!-- A Root is the cubicle, so how it is doing is what its first screen is about. -->
    <AsyncSection v-else :resource="system.snapshot" :retry="system.refresh">
      <template #default="{ data }">
        <div class="flex flex-col gap-8">
          <section class="flex flex-col gap-3">
            <h2 class="text-title-md text-fg">Root</h2>
            <ReadinessChecklist :readiness="data.readiness" />
          </section>

          <section class="flex flex-col gap-3">
            <h2 class="text-title-md text-fg">Red privada</h2>
            <TailscaleLink :state="data.tailscale" :https="data.tailnetHttps" />
          </section>
        </div>
      </template>
    </AsyncSection>
  </div>
</template>
