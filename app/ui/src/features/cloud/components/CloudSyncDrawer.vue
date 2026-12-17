<script setup lang="ts">
import { computed, reactive, ref } from 'vue'

import Button from '@/shared/ui/Button.vue'
import Chip from '@/shared/ui/Chip.vue'
import Drawer from '@/shared/ui/Drawer.vue'
import TextField from '@/shared/ui/TextField.vue'

import {
  parseCount,
  parseLimit,
  SYNC_FREQUENCY_LABELS,
  type CloudSyncSettings,
  type SyncFrequency,
} from '../cloud.models'

/**
 * When and what this machine backs up. It edits a draft: nothing changes
 * until it is saved, and closing it throws the draft away.
 */
const props = defineProps<{
  open: boolean
  settings: CloudSyncSettings
  /** The Spaces of this machine, to choose which ones are backed up. */
  spaces: { id: string; name: string }[]
}>()

const emit = defineEmits<{ close: []; save: [settings: CloudSyncSettings] }>()

const FREQUENCIES = Object.keys(SYNC_FREQUENCY_LABELS) as SyncFrequency[]

const text = (value: number | null) => (value === null ? '' : String(value))

// Mounted on open by the parent, so the draft always starts from what is saved.
const draft = reactive({
  enabled: props.settings.enabled,
  frequency: props.settings.frequency,
  dailyAt: props.settings.dailyAt,
  spaces: [...props.settings.spaces],
})
// Text while it is being typed; a number once it is saved.
const maxFileMegabytes = ref(text(props.settings.maxFileMegabytes))
const uploadLimitKbps = ref(text(props.settings.uploadLimitKbps))
const keepDaily = ref(String(props.settings.retention.daily))
const keepWeekly = ref(String(props.settings.retention.weekly))
const keepMonthly = ref(String(props.settings.retention.monthly))

const parsed = computed(() => ({
  maxFileMegabytes: parseLimit(maxFileMegabytes.value),
  uploadLimitKbps: parseLimit(uploadLimitKbps.value),
  daily: parseCount(keepDaily.value),
  weekly: parseCount(keepWeekly.value),
  monthly: parseCount(keepMonthly.value),
}))
const canSave = computed(() => Object.values(parsed.value).every((value) => value !== undefined))

const NOT_A_LIMIT = 'Escribe un número entero mayor que cero, o deja el campo vacío.'
const NOT_A_COUNT = 'Un número entero, de 0 a 999.'

function toggleSpace(id: string): void {
  draft.spaces = draft.spaces.includes(id)
    ? draft.spaces.filter((other) => other !== id)
    : [...draft.spaces, id]
}

function save(): void {
  const { maxFileMegabytes, uploadLimitKbps, daily, weekly, monthly } = parsed.value

  if (
    maxFileMegabytes === undefined ||
    uploadLimitKbps === undefined ||
    daily === undefined ||
    weekly === undefined ||
    monthly === undefined
  ) {
    return
  }

  emit('save', {
    ...draft,
    spaces: [...draft.spaces],
    maxFileMegabytes,
    uploadLimitKbps,
    retention: { daily, weekly, monthly },
  })
}

const FIELD = 'flex flex-col gap-2'
const LEGEND = 'text-title-sm text-fg'
const HELP = 'text-body-sm text-fg-subtle'
const SELECT =
  'min-h-10 rounded-sm border border-line bg-panel px-3 text-body-md text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg'
</script>

<template>
  <Drawer
    :open="open"
    title="Respaldo"
    subtitle="Cuándo y qué respalda este equipo."
    width="min(34rem, 100vw)"
    @close="emit('close')"
  >
    <form class="flex flex-1 flex-col gap-7 overflow-y-auto px-5 py-5" @submit.prevent="save">
      <label class="flex items-start gap-3">
        <input v-model="draft.enabled" type="checkbox" class="mt-0.5 size-4.5 accent-accent" />
        <span>
          <span class="block text-title-sm text-fg">Respaldar automáticamente</span>
          <span :class="HELP">
            Desactivado, la configuración se conserva y solo se respalda a mano.
          </span>
        </span>
      </label>

      <div :class="FIELD">
        <label for="cloud-frequency" :class="LEGEND">Cada cuánto</label>
        <div class="flex flex-wrap items-center gap-3">
          <select id="cloud-frequency" v-model="draft.frequency" :class="SELECT">
            <option v-for="frequency in FREQUENCIES" :key="frequency" :value="frequency">
              {{ SYNC_FREQUENCY_LABELS[frequency] }}
            </option>
          </select>
          <label v-if="draft.frequency === 'daily'" class="flex items-center gap-2 text-body-md">
            <span class="text-fg-muted">a las</span>
            <input v-model="draft.dailyAt" type="time" required :class="SELECT" />
          </label>
        </div>
        <p :class="HELP">
          La hora es la del reloj de este equipo. Si a esa hora está apagado, respalda al volver a
          encenderse.
        </p>
      </div>

      <div :class="FIELD">
        <p id="cloud-spaces" :class="LEGEND">Qué espacios</p>
        <p v-if="spaces.length === 0" :class="HELP">
          Este equipo todavía no tiene espacios. Créalos en «Espacios».
        </p>
        <template v-else>
          <div role="group" aria-labelledby="cloud-spaces" class="flex flex-wrap gap-2">
            <Chip
              v-for="space in spaces"
              :key="space.id"
              :selected="draft.spaces.includes(space.id)"
              @click="toggleSpace(space.id)"
            >
              {{ space.name }}
            </Chip>
          </div>
          <p :class="HELP">
            {{
              draft.spaces.length === 0
                ? 'Sin marcar ninguno se respaldan todos los de este equipo.'
                : 'Solo se respaldan los marcados.'
            }}
          </p>
        </template>
      </div>

      <fieldset :class="FIELD">
        <legend :class="LEGEND">Cuántos respaldos se conservan</legend>
        <div class="grid gap-4 sm:grid-cols-3">
          <TextField
            v-model="keepDaily"
            label="Diarios"
            :error="parsed.daily === undefined ? NOT_A_COUNT : null"
          />
          <TextField
            v-model="keepWeekly"
            label="Semanales"
            :error="parsed.weekly === undefined ? NOT_A_COUNT : null"
          />
          <TextField
            v-model="keepMonthly"
            label="Mensuales"
            :error="parsed.monthly === undefined ? NOT_A_COUNT : null"
          />
        </div>
        <p :class="HELP">
          Los más antiguos se borran solos. Con los tres en 0 no se borra ninguno. Cada respaldo
          guarda solo lo que cambió, así que conservar más ocupa poco.
        </p>
      </fieldset>

      <TextField
        v-model="maxFileMegabytes"
        label="Tamaño máximo por archivo (MB)"
        placeholder="Sin límite"
        hint="Los archivos más grandes se quedan fuera del respaldo. Útil con poco espacio gratuito."
        :error="parsed.maxFileMegabytes === undefined ? NOT_A_LIMIT : null"
      />

      <TextField
        v-model="uploadLimitKbps"
        label="Límite de subida (KB/s)"
        placeholder="Sin límite"
        hint="Para que el respaldo no ocupe toda la conexión de este equipo."
        :error="parsed.uploadLimitKbps === undefined ? NOT_A_LIMIT : null"
      />
    </form>

    <template #actions>
      <Button variant="text" @click="emit('close')">Cancelar</Button>
      <Button :disabled="!canSave" @click="save">Guardar</Button>
    </template>
  </Drawer>
</template>
