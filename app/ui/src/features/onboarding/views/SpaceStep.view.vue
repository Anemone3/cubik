<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { SpaceCard, SpaceCreator, useSpacesStore } from '@/features/spaces'

const spaces = useSpacesStore()

/**
 * Decided once, on arrival. The list fills in the moment a Space is created,
 * and switching views then would take the creation log away mid-sentence.
 */
const view = ref<'loading' | 'create' | 'list'>('loading')

onMounted(async () => {
  await spaces.load()
  view.value = spaces.hasSpaces ? 'list' : 'create'
})
</script>

<template>
  <section>
    <h1 class="mb-2 text-headline-lg">Tu primer espacio</h1>
    <p class="mb-8 text-body-lg text-fg-muted">
      Un espacio es una carpeta de este equipo donde Cubik guarda archivos. Tú decides cuál, qué se
      puede guardar y cuánto. Podrás crear más después.
    </p>

    <!-- Coming back to this step shows what already exists instead of a second form. -->
    <p v-if="view === 'loading'" class="text-body-md text-fg-subtle">Cargando…</p>

    <ul v-else-if="view === 'list'" class="flex flex-col gap-4">
      <li v-for="space in spaces.spaces.data" :key="space.id">
        <SpaceCard :space="space" />
      </li>
    </ul>

    <SpaceCreator v-else />
  </section>
</template>
