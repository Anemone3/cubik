<script setup lang="ts">
import { computed, ref } from 'vue'

import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Modal from '@/shared/ui/Modal.vue'

import type { Device } from '../devices.api'

const props = defineProps<{ device: Device }>()

defineEmits<{ remove: [] }>()

const isConfirmingRemoval = ref(false)

const OS_LABELS: Record<string, string> = {
  android: 'Android',
  iOS: 'iOS',
  linux: 'Linux',
  macOS: 'macOS',
  windows: 'Windows',
}

const status = computed(() => {
  if (props.device.online === null) return 'Estado desconocido'
  return props.device.online ? 'Conectado' : 'Desconectado'
})

const dateTime = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

/** Only what is known: an absent fact is not worth a line. */
const facts = computed(() =>
  [
    {
      label: 'Sistema',
      value: props.device.os && (OS_LABELS[props.device.os] ?? props.device.os),
    },
    { label: 'Cuenta de Tailscale', value: props.device.userLogin },
    { label: 'Dirección en la red', value: props.device.tailnetName ?? props.device.address },
    {
      // While it is connected, "last seen" is now and says nothing.
      label: 'Visto por última vez',
      value:
        props.device.online !== true && props.device.lastSeenAt !== null
          ? dateTime.format(props.device.lastSeenAt)
          : null,
    },
    { label: 'En el cubículo desde', value: dateTime.format(props.device.createdAt) },
  ].filter((fact): fact is { label: string; value: string } => Boolean(fact.value)),
)
</script>

<template>
  <article class="flex flex-col gap-4 rounded-lg bg-surface p-5">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-4">
        <span
          class="flex size-10 shrink-0 items-center justify-center rounded-full"
          :class="device.online ? 'bg-accent text-on-accent' : 'bg-panel text-fg-muted'"
        >
          <Icon :path="device.kind === 'phone' ? ICON.smartphone : ICON.monitor" />
        </span>
        <div class="min-w-0">
          <h3 class="truncate text-title-md text-fg">{{ device.name }}</h3>
          <p class="text-body-sm text-fg-muted">
            {{ device.kind === 'phone' ? 'Celular' : 'Computadora' }}
          </p>
        </div>
      </div>

      <!-- Text plus a dot, so the state never depends on colour alone. -->
      <span
        class="flex items-center gap-2 rounded-full border border-line px-3 py-1 text-label-md"
        :class="device.online ? 'text-fg' : 'text-fg-muted'"
      >
        <span
          class="size-2 rounded-full"
          :class="device.online ? 'bg-fg' : 'border border-fg-subtle'"
        />
        {{ status }}
      </span>
    </header>

    <dl class="grid gap-x-6 gap-y-2 text-body-sm sm:grid-cols-2">
      <div v-for="fact in facts" :key="fact.label">
        <dt class="text-fg-subtle">{{ fact.label }}</dt>
        <dd class="break-all text-fg">{{ fact.value }}</dd>
      </div>
    </dl>

    <footer>
      <Button variant="text" @click="isConfirmingRemoval = true">Quitar dispositivo</Button>
    </footer>

    <Modal
      :open="isConfirmingRemoval"
      :title="`Quitar «${device.name}»`"
      @close="isConfirmingRemoval = false"
    >
      <p class="text-body-md text-fg-muted">
        Dejará de aparecer en tu cubículo. Sigue en tu red de Tailscale y puede volver a enlazarse:
        para cortarle el acceso, quítalo también en Tailscale.
      </p>
      <template #actions>
        <Button variant="text" @click="isConfirmingRemoval = false">Cancelar</Button>
        <Button
          @click="
            () => {
              isConfirmingRemoval = false
              $emit('remove')
            }
          "
        >
          Quitar dispositivo
        </Button>
      </template>
    </Modal>
  </article>
</template>
