<script setup lang="ts">
import { ref } from 'vue'

import { usePolling } from '@/shared/composables/usePolling'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Drawer from '@/shared/ui/Drawer.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import PageHeader from '@/shared/ui/PageHeader.vue'

import SpaceCard from '../components/SpaceCard.vue'
import SpaceCreator from '../components/SpaceCreator.vue'
import { useSpacesStore } from '../spaces.store'

const store = useSpacesStore()

const isCreating = ref(false)

usePolling(store.load, 5000)
</script>

<template>
  <div class="mx-auto flex max-w-3xl flex-col gap-8">
    <PageHeader
      title="Espacios"
      subtitle="Cada espacio es una carpeta de este equipo donde Cubik guarda archivos."
    >
      <template #actions>
        <Button @click="isCreating = true">
          <template #icon><Icon :path="ICON.plus" /></template>
          Nuevo espacio
        </Button>
      </template>
    </PageHeader>

    <AsyncSection :resource="store.spaces" :retry="store.load">
      <template #default="{ data }">
        <p
          v-if="data.length === 0"
          class="rounded-lg border border-dashed border-line px-6 py-10 text-center text-body-md text-fg-muted"
        >
          Todavía no hay espacios. Crea el primero para empezar a guardar archivos.
        </p>

        <ul v-else class="flex flex-col gap-4">
          <li v-for="space in data" :key="space.id">
            <SpaceCard :space="space" />
          </li>
        </ul>
      </template>
    </AsyncSection>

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
