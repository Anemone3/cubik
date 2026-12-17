<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'

import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Spinner from '@/shared/ui/Spinner.vue'
import TextField from '@/shared/ui/TextField.vue'

import { limitsDraftOf, readLimits } from '../space-limits'
import type { Space } from '../spaces.api'
import { spaceProblemOf } from '../spaces.messages'
import { useSpacesStore } from '../spaces.store'
import SpaceLimitFields from './SpaceLimitFields.vue'

/**
 * Changes what a Space is called, what it accepts and how much. Its folder is
 * shown but cannot be changed: another folder is another Space.
 */
const props = defineProps<{ space: Space }>()

const emit = defineEmits<{ saved: []; cancel: [] }>()

const store = useSpacesStore()

// Starts from what the Space has. Mounted again each time the form opens, so a
// cancelled edit leaves nothing behind.
const draft = reactive({ name: props.space.name, ...limitsDraftOf(props.space) })

const isSaving = ref(false)
const error = ref<string | null>(null)

const typed = computed(() => readLimits(draft))
const canSave = computed(
  () => !isSaving.value && draft.name.trim() !== '' && typed.value.limits !== null,
)

onMounted(() => {
  // The kinds of file to offer come from the Root.
  if (!store.options.data) void store.loadOptions()
})

async function save(): Promise<void> {
  const { limits } = typed.value

  if (!canSave.value || !limits) return

  isSaving.value = true
  error.value = null

  try {
    await store.update(props.space.id, {
      name: draft.name.trim(),
      allowedKinds: draft.allowedKinds,
      ...limits,
    })
    emit('saved')
  } catch (failure) {
    error.value = spaceProblemOf(failure, store.options.data)
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <form class="flex flex-col gap-6" @submit.prevent="save">
    <fieldset :disabled="isSaving" class="flex flex-col gap-6">
      <TextField v-model="draft.name" label="Nombre del espacio" placeholder="Mis archivos" />

      <div>
        <p class="mb-1 text-body-sm text-fg-muted">Carpeta en este equipo</p>
        <p class="break-all text-body-md text-fg">{{ space.path }}</p>
        <p class="mt-1 text-body-sm text-fg-subtle">
          La carpeta no se puede cambiar. Para usar otra, crea otro espacio.
        </p>
      </div>

      <SpaceLimitFields
        v-model:allowed-kinds="draft.allowedKinds"
        v-model:max-gigabytes="draft.maxGigabytes"
        v-model:max-files="draft.maxFiles"
        v-model:max-file-megabytes="draft.maxFileMegabytes"
        :file-kinds="store.options.data?.fileKinds ?? []"
        :errors="typed.errors"
      />
    </fieldset>

    <p class="text-body-sm text-fg-subtle">
      El espacio se reinicia un momento para tomar los cambios. La carpeta y los archivos que ya
      tiene no se tocan, aunque queden por encima de un límite nuevo.
    </p>

    <Alert v-if="error" :message="error" />

    <div class="flex flex-wrap gap-3">
      <Button type="submit" :disabled="!canSave">
        <template v-if="isSaving" #icon><Spinner /></template>
        {{ isSaving ? 'Guardando…' : 'Guardar cambios' }}
      </Button>
      <Button variant="text" :disabled="isSaving" @click="$emit('cancel')">Cancelar</Button>
    </div>
  </form>
</template>
