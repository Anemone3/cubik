<script setup lang="ts">
import { reactive, ref } from 'vue'

import { useLive } from '@/shared/composables/useLive'
import { formatBytes } from '@/shared/lib/format'
import { HttpError } from '@/shared/lib/http'
import { messageOf, Resource, type Resource as ResourceState } from '@/shared/lib/resource'
import Alert from '@/shared/ui/Alert.vue'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Modal from '@/shared/ui/Modal.vue'
import PageHeader from '@/shared/ui/PageHeader.vue'

import {
  discardDelivery,
  listDeliveries,
  retryDelivery,
  type Delivery,
  type DeliveryState,
} from '../deliveries.api'

const deliveries = ref<ResourceState<Delivery[]>>(Resource.loading())
const actionError = ref('')
const discarding = ref<Delivery | null>(null)
const busy = reactive(new Set<string>())

const stateLabels: Record<DeliveryState, string> = {
  pending: 'Pendiente',
  delivering: 'Entregando',
  delivered: 'Entregado',
  failed: 'Falló',
}

const failureLabels: Record<string, string> = {
  ack_timeout: 'El equipo destino no respondió a tiempo.',
  attempt_timed_out: 'El intento tardó demasiado.',
  checksum_invalid: 'El destino rechazó la huella del archivo.',
  checksum_mismatch: 'El archivo recibido no coincide con el original.',
  delivery_failed: 'La entrega falló por un error inesperado.',
  disconnected: 'El equipo destino se desconectó.',
  failed: 'El equipo destino rechazó la entrega.',
  incomplete: 'El archivo llegó incompleto al destino.',
  incoming_failed: 'El espacio no pudo recibir el archivo.',
  mailbox_missing: 'El archivo ya no está en el buzón del Root.',
  message_invalid: 'El equipo destino recibió un mensaje no válido.',
  name_taken: 'No queda un nombre disponible para guardar el archivo.',
  no_space: 'No hay espacio suficiente en el disco de destino.',
  not_a_member: 'El equipo ya no pertenece a este cubículo.',
  offset_mismatch: 'El destino esperaba otra parte del archivo.',
  path_invalid: 'La ruta del archivo no es válida.',
  path_not_folder: 'Una parte de la ruta no es una carpeta.',
  path_symlink: 'Una carpeta de la ruta es un enlace simbólico.',
  root_answer_invalid: 'El Root respondió de una forma no válida.',
  root_unreachable: 'No se pudo alcanzar el Root.',
  size_invalid: 'El tamaño anunciado no es válido.',
  space_answer_invalid: 'El espacio respondió de una forma no válida.',
  space_not_found: 'El espacio de destino ya no existe.',
  space_outdated: 'El espacio necesita actualizarse.',
  space_unavailable: 'El espacio de destino no está disponible.',
  space_unreachable: 'No se pudo alcanzar el espacio de destino.',
  too_large: 'El archivo supera el tamaño esperado.',
  transfer_interrupted: 'La transferencia se interrumpió.',
  transfer_invalid: 'El destino rechazó el identificador de la entrega.',
  transfer_not_pending: 'La entrega ya no está pendiente.',
  unauthorized: 'El espacio no reconoció al Root.',
}

async function load(): Promise<void> {
  try {
    deliveries.value = Resource.success(await listDeliveries())
  } catch (error) {
    deliveries.value = Resource.error(messageOf(error), deliveries.value.data)
  }
}

useLive(load, ['deliveries.changed'])

function nextAttempt(value: number | null): string {
  return value === null ? '—' : new Date(value).toLocaleString()
}

function failure(code: string | null): string {
  if (!code) return '—'
  return failureLabels[code] ?? `No se pudo entregar (${code}).`
}

const actionLabels: Record<string, string> = {
  delivery_already_delivered: 'La entrega ya terminó.',
  delivery_already_discarded: 'La entrega ya fue descartada.',
  delivery_in_progress: 'La entrega está en curso y no se puede descartar.',
  delivery_not_failed: 'La entrega ya no está fallida y no se puede reintentar.',
  local_only: 'Esta acción solo se permite desde el dashboard de este equipo.',
  mailbox_missing: 'El archivo ya no está en el buzón del Root.',
  root_unreachable: 'El Root no responde. Inténtalo cuando vuelva.',
  transfer_not_found: 'La entrega no existe o no pertenece a este equipo.',
}

function actionMessage(error: unknown): string {
  if (error instanceof HttpError && error.body && typeof error.body === 'object') {
    const code = 'code' in error.body ? error.body.code : undefined
    if (typeof code === 'string' && actionLabels[code]) return actionLabels[code]
  }
  return messageOf(error)
}

async function retry(delivery: Delivery): Promise<void> {
  if (busy.has(delivery.transferId)) return

  busy.add(delivery.transferId)
  actionError.value = ''
  try {
    await retryDelivery(delivery.transferId)
    await load()
  } catch (error) {
    actionError.value = actionMessage(error)
  } finally {
    busy.delete(delivery.transferId)
  }
}

async function confirmDiscard(): Promise<void> {
  const delivery = discarding.value
  if (!delivery || busy.has(delivery.transferId)) return

  busy.add(delivery.transferId)
  actionError.value = ''
  try {
    await discardDelivery(delivery.transferId)
    discarding.value = null
    await load()
  } catch (error) {
    actionError.value = actionMessage(error)
  } finally {
    busy.delete(delivery.transferId)
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-5xl flex-col gap-6">
    <PageHeader
      title="Entregas"
      subtitle="Archivos que el Root está llevando desde su buzón hasta cada espacio."
    />

    <Alert v-if="actionError" :message="actionError" />

    <AsyncSection :resource="deliveries" :retry="load">
      <template #default="{ data }">
        <p
          v-if="data.length === 0"
          class="rounded-lg border border-dashed border-line px-6 py-10 text-center text-body-md text-fg-muted"
        >
          Todavía no hay entregas.
        </p>

        <ul v-else class="flex flex-col gap-3">
          <li v-for="delivery in data" :key="delivery.transferId" class="rounded-lg bg-surface p-4">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div class="min-w-0">
                <h2 class="truncate text-title-sm text-fg">{{ delivery.name }}</h2>
                <p class="text-body-sm text-fg-muted">
                  {{
                    delivery.sizeBytes === null ? 'Sin informar' : formatBytes(delivery.sizeBytes)
                  }}
                  · {{ delivery.spaceName }} · {{ delivery.destinationDeviceName }}
                  <span v-if="!delivery.destinationConnected"> · Desconectado</span>
                </p>
              </div>
              <strong class="text-label-md text-fg">{{ stateLabels[delivery.state] }}</strong>
            </div>

            <dl class="mt-4 grid gap-3 text-body-sm sm:grid-cols-3">
              <div>
                <dt class="text-fg-subtle">Intentos</dt>
                <dd>{{ delivery.attempts }}</dd>
              </div>
              <div>
                <dt class="text-fg-subtle">Próximo intento</dt>
                <dd>{{ nextAttempt(delivery.nextAttemptAt) }}</dd>
              </div>
              <div>
                <dt class="text-fg-subtle">Motivo</dt>
                <dd>{{ failure(delivery.lastError) }}</dd>
              </div>
            </dl>

            <div
              v-if="delivery.state === 'failed' || delivery.state === 'pending'"
              class="mt-4 flex justify-end gap-2"
            >
              <Button
                v-if="delivery.state === 'failed'"
                variant="text"
                :disabled="busy.has(delivery.transferId)"
                @click="retry(delivery)"
              >
                Reintentar
              </Button>
              <Button
                variant="text"
                :disabled="busy.has(delivery.transferId)"
                @click="discarding = delivery"
              >
                Descartar
              </Button>
            </div>
          </li>
        </ul>
      </template>
    </AsyncSection>

    <Modal :open="discarding !== null" title="Descartar entrega" @close="discarding = null">
      <p class="text-body-md text-fg-muted">
        El archivo se borrará del buzón del Root y no llegará al espacio. Esta acción no se puede
        deshacer.
      </p>
      <template #actions>
        <Button variant="text" @click="discarding = null">Cancelar</Button>
        <Button
          :disabled="discarding ? busy.has(discarding.transferId) : false"
          @click="confirmDiscard"
        >
          Descartar
        </Button>
      </template>
    </Modal>
  </div>
</template>
