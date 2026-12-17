<script setup lang="ts">
import { ref } from 'vue'

import { useSetupStore } from '@/features/setup'
import { useLive } from '@/shared/composables/useLive'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Drawer from '@/shared/ui/Drawer.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import PageHeader from '@/shared/ui/PageHeader.vue'

import RemoteSpaceCard from '../components/RemoteSpaceCard.vue'
import RootSpaces from '../components/RootSpaces.vue'
import SpaceCard from '../components/SpaceCard.vue'
import SpaceCreator from '../components/SpaceCreator.vue'
import { useSpacesStore } from '../spaces.store'

const store = useSpacesStore()
const setup = useSetupStore()

const isCreating = ref(false)

// Read again when the backend says the list changed, not on a timer.
useLive(store.load, ['spaces.changed'])
// Apart from the list of this machine: a Root that is off takes seconds to
// give up on, and that wait must not hold this one back.
useLive(async () => {
  if (setup.isMember) await store.loadRoot()
}, ['root-spaces.changed'])
useLive(async () => {
  if (setup.state.data?.role === 'root') await store.loadOther()
}, ['files.changed'])
</script>

<template>
  <div class="mx-auto flex max-w-3xl flex-col gap-8">
    <PageHeader
      title="Espacios"
      :subtitle="
        setup.isMember
          ? 'Los espacios del Root y las carpetas que aporta este equipo.'
          : 'Cada espacio es una carpeta de este equipo donde Cubik guarda archivos.'
      "
    >
      <template #actions>
        <Button @click="isCreating = true">
          <template #icon><Icon :path="ICON.plus" /></template>
          Nuevo espacio
        </Button>
      </template>
    </PageHeader>

    <section v-if="setup.isMember" class="flex flex-col gap-3">
      <div>
        <h2 class="text-title-md text-fg">En el Root</h2>
        <p class="text-body-sm text-fg-muted">
          Viven en el Root de «{{ setup.state.data?.cubicleName }}». Aquí se ven; se crean y se
          cambian allá.
        </p>
      </div>
      <RootSpaces />
    </section>

    <section class="flex flex-col gap-3">
      <div v-if="setup.isMember">
        <h2 class="text-title-md text-fg">En este equipo</h2>
        <p class="text-body-sm text-fg-muted">Carpetas de este equipo que Cubik usa.</p>
      </div>

      <AsyncSection :resource="store.spaces" :retry="store.load">
        <template #default="{ data }">
          <p
            v-if="data.length === 0"
            class="rounded-lg border border-dashed border-line px-6 py-10 text-center text-body-md text-fg-muted"
          >
            {{
              setup.isMember
                ? 'Este equipo todavía no aporta ninguna carpeta. Crea un espacio con «Nuevo espacio» si quieres sumar una.'
                : 'Todavía no hay espacios. Crea el primero para empezar a guardar archivos.'
            }}
          </p>

          <ul v-else class="flex flex-col gap-4">
            <li v-for="space in data" :key="space.id">
              <SpaceCard :space="space" />
            </li>
          </ul>
        </template>
      </AsyncSection>
    </section>

    <section v-if="setup.state.data?.role === 'root'" class="flex flex-col gap-3">
      <div>
        <h2 class="text-title-md text-fg">En otras computadoras</h2>
        <p class="text-body-sm text-fg-muted">
          Se administran desde la computadora donde está su carpeta.
        </p>
      </div>

      <AsyncSection :resource="store.otherSpaces" :retry="store.loadOther">
        <template #default="{ data }">
          <p
            v-if="data.length === 0"
            class="rounded-lg border border-dashed border-line px-6 py-10 text-center text-body-md text-fg-muted"
          >
            Ninguna otra computadora aporta espacios ahora.
          </p>
          <ul v-else class="flex flex-col gap-4">
            <li v-for="storage in data" :key="storage.id">
              <RemoteSpaceCard :storage="storage" />
            </li>
          </ul>
        </template>
      </AsyncSection>
    </section>

    <Drawer
      :open="isCreating"
      title="Nuevo espacio"
      subtitle="Elige la carpeta y qué se puede guardar en ella."
      width="min(36rem, 100vw)"
      @close="isCreating = false"
    >
      <div class="flex-1 overflow-y-auto px-5 py-5">
        <SpaceCreator />
      </div>
    </Drawer>
  </div>
</template>
