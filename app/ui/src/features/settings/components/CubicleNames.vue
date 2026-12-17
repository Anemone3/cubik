<script setup lang="ts">
import { computed, ref } from 'vue'

import { useSetupStore } from '@/features/setup'
import { useSystemStore } from '@/features/system'
import { messageOf } from '@/shared/lib/resource'
import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Spinner from '@/shared/ui/Spinner.vue'
import TextField from '@/shared/ui/TextField.vue'

/**
 * The names of the cubicle and of its owner. Only on a Root: a machine that
 * joined a cubicle shows the names its Root has.
 */
const setup = useSetupStore()
const system = useSystemStore()

// The dashboard only opens once the setup state is known, so it is there.
const cubicleName = ref(setup.state.data?.cubicleName ?? '')
const ownerName = ref(setup.state.data?.ownerName ?? '')
const isSaving = ref(false)
const isSaved = ref(false)
const error = ref<string | null>(null)

const isChanged = computed(
  () =>
    cubicleName.value.trim() !== (setup.state.data?.cubicleName ?? '') ||
    ownerName.value.trim() !== (setup.state.data?.ownerName ?? ''),
)
const canSave = computed(
  () =>
    isChanged.value &&
    !isSaving.value &&
    cubicleName.value.trim() !== '' &&
    ownerName.value.trim() !== '',
)

async function save(): Promise<void> {
  if (!canSave.value) return

  isSaving.value = true
  isSaved.value = false
  error.value = null

  try {
    await setup.rename({
      cubicleName: cubicleName.value.trim(),
      ownerName: ownerName.value.trim(),
    })
    // The rail and the home screen show the name the Root now has.
    await system.refresh()
    isSaved.value = true
  } catch (failure) {
    error.value = messageOf(failure)
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <form class="flex flex-col gap-6" @submit.prevent="save">
    <div class="grid gap-6 sm:grid-cols-2">
      <TextField v-model="cubicleName" label="Nombre del cubículo" placeholder="Casa" />
      <TextField v-model="ownerName" label="Tu nombre" placeholder="Ana" />
    </div>

    <Alert v-if="error" :message="error" />

    <div class="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="tonal" :disabled="!canSave">
        <template v-if="isSaving" #icon><Spinner /></template>
        {{ isSaving ? 'Guardando…' : 'Guardar' }}
      </Button>

      <p
        v-if="isSaved && !isChanged"
        class="flex items-center gap-2 text-body-sm text-fg-muted"
        aria-live="polite"
      >
        <Icon :path="ICON.check" />
        Guardado
      </p>
    </div>
  </form>
</template>
