<script setup lang="ts">
import AsyncSection from '@/shared/ui/AsyncSection.vue'

import { useSpacesStore } from '../spaces.store'
import SpaceCard from './SpaceCard.vue'

/**
 * On a member: the Spaces of its Root. They are shown and never changed from
 * here, because they live on the Root. Whoever mounts this decides when to ask
 * again (views poll); this only renders the last answer.
 */
const store = useSpacesStore()
</script>

<template>
  <AsyncSection :resource="store.rootSpaces" :retry="store.loadRoot">
    <template #default="{ data }">
      <p
        v-if="data.length === 0"
        class="rounded-lg border border-dashed border-line px-6 py-10 text-center text-body-md text-fg-muted"
      >
        El Root todavía no tiene espacios. Se crean allá, desde el Cubik del Root.
      </p>

      <ul v-else class="flex flex-col gap-4">
        <li v-for="space in data" :key="space.id">
          <SpaceCard :space="space" readonly />
        </li>
      </ul>
    </template>
  </AsyncSection>
</template>
