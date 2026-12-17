<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Spinner from '@/shared/ui/Spinner.vue'
import TextField from '@/shared/ui/TextField.vue'

import { FOLDER_FIELD } from '../spaces.messages'
import { useSpacesStore } from '../spaces.store'
import { useSpaceCreation } from '../useSpaceCreation'
import SpaceConsole from './SpaceConsole.vue'
import SpaceLimitFields from './SpaceLimitFields.vue'

const store = useSpacesStore()
const { draft, phase, lines, error, offerCreation, limitErrors, isBusy, canSubmit, submit } =
  useSpaceCreation()

const createIfMissing = ref(false)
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

        <div class="flex flex-col gap-2">
          <TextField
            v-model="draft.path"
            label="Carpeta en este equipo"
            :placeholder="folderField.placeholder"
            hint="Elige una carpeta vacía. Cubik no importa ni sincroniza lo que ya tenga dentro."
          />
          <label v-if="!offerCreation" class="flex items-center gap-2 text-body-md text-fg">
            <input v-model="createIfMissing" type="checkbox" class="size-4 accent-accent" />
            Crear la carpeta si no existe
          </label>
        </div>

        <SpaceLimitFields
          v-model:allowed-kinds="draft.allowedKinds"
          v-model:max-gigabytes="draft.maxGigabytes"
          v-model:max-files="draft.maxFiles"
          v-model:max-file-megabytes="draft.maxFileMegabytes"
          :file-kinds="store.options.data?.fileKinds ?? []"
          :errors="limitErrors"
        />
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
        <Button v-if="offerCreation" :disabled="!canSubmit" @click="submit({ createFolder: true })">
          Crear la carpeta y el espacio
        </Button>
        <Button
          :variant="offerCreation ? 'outlined' : 'filled'"
          :disabled="!canSubmit"
          @click="submit({ createFolder: createIfMissing })"
        >
          <template v-if="isBusy" #icon><Spinner /></template>
          {{ isBusy ? 'Creando…' : phase === 'failed' ? 'Intentar de nuevo' : 'Crear espacio' }}
        </Button>
      </div>
    </template>
  </div>
</template>
