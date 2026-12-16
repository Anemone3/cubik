<script setup lang="ts">
import { computed, onMounted } from 'vue'

import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Chip from '@/shared/ui/Chip.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Spinner from '@/shared/ui/Spinner.vue'
import TextField from '@/shared/ui/TextField.vue'

import { FILE_KIND_LABELS, FOLDER_FIELD } from '../spaces.messages'
import { useSpacesStore } from '../spaces.store'
import { useSpaceCreation } from '../useSpaceCreation'
import SpaceConsole from './SpaceConsole.vue'

const store = useSpacesStore()
const {
  draft,
  phase,
  lines,
  error,
  folderMissing,
  limitErrors,
  isBusy,
  canSubmit,
  toggleKind,
  submit,
} = useSpaceCreation()

const folderField = computed(() => FOLDER_FIELD[store.options.data?.hostOs ?? 'linux'])

onMounted(async () => {
  await store.loadOptions()

  // Offered, not imposed: only fills a field the user has not touched.
  if (!draft.path) draft.path = store.options.data?.suggestedPath ?? ''
})
</script>

<template>
  <div class="flex flex-col gap-6">
    <p v-if="store.options.status === 'loading'" class="text-body-md text-fg-subtle">Cargando…</p>

    <Alert
      v-else-if="store.options.data && !store.options.data.supported"
      message="Cubik todavía no puede crear espacios en este sistema operativo. Por ahora funciona en Linux y Windows."
    />
    <Alert
      v-else-if="!store.canCreate"
      message="Cubik no puede hablar con Docker, así que no puede crear espacios. Comprueba que Cubik se haya iniciado completo."
    />

    <template v-else>
      <!-- A created Space is not edited here: the form gives way to its log. -->
      <fieldset v-if="phase !== 'ready'" :disabled="isBusy" class="flex flex-col gap-6">
        <TextField v-model="draft.name" label="Nombre del espacio" placeholder="Mis archivos" />

        <TextField
          v-model="draft.path"
          label="Carpeta en este equipo"
          :placeholder="folderField.placeholder"
          hint="Si no existe, Cubik puede crearla. Mejor si está vacía: Cubik no importa ni sincroniza lo que tenga dentro."
        />

        <div>
          <p id="kinds-label" class="mb-2 text-body-sm text-fg-muted">Tipos de archivo</p>
          <div role="group" aria-labelledby="kinds-label" class="flex flex-wrap gap-2">
            <Chip :selected="draft.allowedKinds.length === 0" @click="draft.allowedKinds = []">
              Cualquiera
            </Chip>
            <Chip
              v-for="kind in store.options.data?.fileKinds ?? []"
              :key="kind"
              :selected="draft.allowedKinds.includes(kind)"
              @click="toggleKind(kind)"
            >
              {{ FILE_KIND_LABELS[kind] }}
            </Chip>
          </div>
        </div>

        <div>
          <p class="mb-3 text-body-sm text-fg-muted">
            Límites. Déjalos vacíos para no poner límite.
          </p>
          <div class="grid gap-4 sm:grid-cols-3">
            <TextField
              v-model="draft.maxGigabytes"
              label="Espacio máximo (GB)"
              placeholder="Sin límite"
              :error="limitErrors.maxGigabytes"
            />
            <TextField
              v-model="draft.maxFiles"
              label="Cantidad de archivos"
              placeholder="Sin límite"
              :error="limitErrors.maxFiles"
            />
            <TextField
              v-model="draft.maxFileMegabytes"
              label="Tamaño por archivo (MB)"
              placeholder="Sin límite"
              :error="limitErrors.maxFileMegabytes"
            />
          </div>
        </div>
      </fieldset>

      <Alert v-if="error" :message="error" />

      <SpaceConsole v-if="lines.length > 0" :lines="lines" :busy="isBusy" />

      <p v-if="phase === 'ready'" class="flex items-center gap-2 text-body-md text-fg">
        <span class="flex size-6 items-center justify-center rounded-full bg-accent text-on-accent">
          <Icon :path="ICON.check" class="size-4" />
        </span>
        El espacio «{{ draft.name }}» está listo.
      </p>

      <div v-else class="flex flex-wrap gap-3">
        <!-- Asked for, never assumed: a mistyped path would leave a stray folder. -->
        <Button v-if="folderMissing" :disabled="!canSubmit" @click="submit({ createFolder: true })">
          Crear la carpeta y el espacio
        </Button>
        <Button
          :variant="folderMissing ? 'outlined' : 'filled'"
          :disabled="!canSubmit"
          @click="submit()"
        >
          <template v-if="isBusy" #icon><Spinner /></template>
          {{ isBusy ? 'Creando…' : phase === 'failed' ? 'Intentar de nuevo' : 'Crear espacio' }}
        </Button>
      </div>
    </template>
  </div>
</template>
