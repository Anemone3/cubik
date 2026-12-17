<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { useSetupStore } from '@/features/setup'
import { getStorageUsage, useSystemStore, type StorageUsage } from '@/features/system'
import { formatBytes } from '@/shared/lib/format'
import Alert from '@/shared/ui/Alert.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import TextField from '@/shared/ui/TextField.vue'

import { useOnboardingStore } from '../onboarding.store'

const system = useSystemStore()
const setup = useSetupStore()
const draft = useOnboardingStore()

// Nice to know, not needed to continue: when it cannot be read it is left out.
const storage = ref<StorageUsage | null>(null)

onMounted(async () => {
  // Starts from the name the Root already has, so there is always a valid one.
  if (!draft.cubicleName) draft.cubicleName = system.cubicleName

  storage.value = await getStorageUsage().catch(() => null)
})
</script>

<template>
  <section>
    <h1 class="mb-2 text-headline-lg">Tu cubículo</h1>
    <p class="mb-8 text-body-lg text-fg-muted">
      Ponle un nombre para reconocerlo en tus dispositivos y dinos quién es su propietario.
    </p>

    <div class="flex flex-col gap-6">
      <!-- Saved once. After that the Root's values are shown, not a draft. -->
      <dl v-if="setup.isConfigured" class="grid gap-4 sm:grid-cols-2">
        <div class="rounded-md bg-surface px-4 py-3">
          <dt class="text-label-md text-fg-subtle">Nombre del cubículo</dt>
          <dd class="text-body-lg text-fg">{{ setup.state.data?.cubicleName }}</dd>
        </div>
        <div class="rounded-md bg-surface px-4 py-3">
          <dt class="text-label-md text-fg-subtle">Propietario</dt>
          <dd class="text-body-lg text-fg">{{ setup.state.data?.ownerName }}</dd>
        </div>
      </dl>

      <template v-else>
        <TextField
          v-model="draft.cubicleName"
          label="Nombre del cubículo"
          placeholder="Casa"
          hint="Así aparecerá en tus dispositivos."
        />
        <TextField
          v-model="draft.ownerName"
          label="Tu nombre"
          placeholder="Ana Gómez"
          autocomplete="name"
          hint="Quedarás como propietario de este cubículo."
        />
      </template>

      <Alert v-if="draft.error" :message="draft.error" />

      <div v-if="storage" class="flex items-center gap-4 rounded-md bg-surface px-4 py-3">
        <span
          class="flex size-8 shrink-0 items-center justify-center rounded-full bg-panel text-fg-muted"
        >
          <Icon :path="ICON.hardDrive" />
        </span>
        <div class="min-w-0">
          <p class="text-title-sm text-fg">Espacio para tus archivos</p>
          <p class="text-body-sm text-fg-muted">
            {{ formatBytes(storage.availableBytes) }} libres de
            {{ formatBytes(storage.totalBytes) }}
          </p>
        </div>
      </div>
    </div>
  </section>
</template>
