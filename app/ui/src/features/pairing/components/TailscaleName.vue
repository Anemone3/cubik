<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'

import type { TailscaleState } from '@/features/system'
import { usePolling } from '@/shared/composables/usePolling'
import Alert from '@/shared/ui/Alert.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Spinner from '@/shared/ui/Spinner.vue'
import TextField from '@/shared/ui/TextField.vue'

import { machineNameProblemOf, toMachineName } from '../machine-name'
import { getMachineName, setMachineName, type MachineName } from '../pairing.api'

/**
 * The name of this machine: how Tailscale lists it, and the first part of the
 * address the others reach it by.
 *
 * The model is the name as the person typed it, for whoever wants to show it
 * somewhere else as well. What Tailscale gets is a plainer form of it.
 *
 * `fixedHint` is what the field says where the name cannot be changed from
 * the dashboard. Without one, such a place shows nothing at all.
 */
const props = defineProps<{ state: TailscaleState | null; fixedHint?: string }>()
const typed = defineModel<string>({ default: '' })
/**
 * `true` once the machine has the name it signs in with: one picked here, or
 * the only one it can have. The sign-in waits for it, because a name that
 * changes while a sign-in is waiting makes its link stop working.
 */
const ready = defineModel<boolean>('ready', { default: false })
/** The name was just applied. Whatever was read from Tailscale before is stale. */
const emit = defineEmits<{ saved: [] }>()

const machine = ref<MachineName | null>(null)
const isSaving = ref(false)
const error = ref<string | null>(null)

let isPrefilled = false

// Asked again every few seconds: the full name appears after the sign-in, and
// it follows a change of name a moment later.
usePolling(async () => {
  machine.value = await getMachineName()

  // The field starts from the name the machine has. Once: after that it
  // belongs to the person typing.
  if (!isPrefilled && typed.value === '' && machine.value.name) {
    typed.value = machine.value.name
  }
  isPrefilled = true
}, 3000)

watchEffect(() => {
  ready.value = machine.value !== null && (!machine.value.editable || machine.value.chosen)
})

const isEditable = computed(() => machine.value?.editable ?? true)
const wanted = computed(() => toMachineName(typed.value))
const isSaved = computed(
  () =>
    wanted.value !== '' && machine.value?.chosen === true && machine.value.name === wanted.value,
)
// The name the machine was born with can be kept, but it has to be said.
const canSave = computed(
  () => machine.value !== null && wanted.value !== '' && !isSaved.value && !isSaving.value,
)

const hint = computed(() => {
  if (!isEditable.value) return props.fixedHint
  if (wanted.value === '') return 'Usa letras o números.'

  return `En Tailscale se llamará «${wanted.value}».`
})

/** Tailscale numbers a name that another machine of the network already has. */
const wasNumbered = computed(() => {
  const { name, dnsName } = machine.value ?? {}

  return Boolean(name && dnsName && dnsName.split('.')[0] !== name)
})

/** The address of a connected machine starts with its name. */
const changesAddress = computed(
  () => props.state === 'connected' && wanted.value !== '' && machine.value?.name !== wanted.value,
)

async function save(): Promise<void> {
  if (!canSave.value) return

  isSaving.value = true
  error.value = null

  try {
    machine.value = await setMachineName(wanted.value)
    emit('saved')
  } catch (failure) {
    error.value = machineNameProblemOf(failure)
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <form v-if="isEditable || fixedHint" class="flex flex-col gap-3" @submit.prevent="save">
    <TextField
      v-model="typed"
      label="Nombre de este equipo"
      placeholder="Laptop de Ana"
      :hint="hint"
    />

    <template v-if="isEditable">
      <p v-if="changesAddress" class="text-body-sm text-fg-muted">
        Este equipo ya está conectado: al cambiar el nombre cambia también su dirección en
        Tailscale.
      </p>

      <Alert v-if="error" :message="error" />

      <div class="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="tonal" :disabled="!canSave">
          <template v-if="isSaving" #icon><Spinner /></template>
          {{ isSaving ? 'Guardando…' : 'Guardar nombre' }}
        </Button>

        <p v-if="isSaved" class="flex items-center gap-2 text-body-sm text-fg-muted">
          <Icon :path="ICON.check" />
          Es el nombre actual
        </p>
      </div>

      <p v-if="machine?.dnsName" class="text-body-sm text-fg-subtle">
        Nombre completo en tu red: <span class="text-fg-muted">{{ machine.dnsName }}</span
        ><template v-if="wasNumbered">
          . Tailscale le añadió un número porque otro equipo ya usaba ese nombre.</template
        >
      </p>
    </template>
  </form>
</template>
