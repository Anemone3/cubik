<script setup lang="ts">
import { computed, ref } from 'vue'

import { usePolling } from '@/shared/composables/usePolling'
import { messageOf, Resource } from '@/shared/lib/resource'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

import { getRootLink, type RootLink } from '../setup.api'

/**
 * On a member: the Root it belongs to and whether it can be reached right now.
 * It asks again every few seconds, because a link is only as good as its last
 * answer.
 */
const link = ref<Resource<RootLink>>(Resource.loading())

async function load(): Promise<void> {
  try {
    link.value = Resource.success(await getRootLink())
  } catch (error) {
    link.value = Resource.error(messageOf(error), link.value.data)
  }
}

usePolling(load, 5000)

/** The first thing that is wrong, from this machine outwards. */
const status = computed(() => {
  const data = link.value.data

  if (!data) return null
  if (!data.tailscaleConnected) {
    return { ok: false, title: 'Este equipo no está conectado a Tailscale' }
  }
  if (data.rootOnline === false) {
    return { ok: false, title: 'El Root está desconectado de Tailscale' }
  }
  if (!data.reachable) {
    return { ok: false, title: 'El Root no responde' }
  }

  return { ok: true, title: 'Conectado al Root' }
})
</script>

<template>
  <AsyncSection :resource="link" :retry="load">
    <template #default="{ data }">
      <div class="flex flex-col gap-4 rounded-lg bg-surface p-5">
        <div class="flex items-center gap-4" aria-live="polite">
          <span
            class="flex size-10 shrink-0 items-center justify-center rounded-full"
            :class="status?.ok ? 'bg-accent text-on-accent' : 'bg-panel text-fg-muted'"
          >
            <Icon :path="status?.ok ? ICON.check : ICON.alert" />
          </span>
          <div class="min-w-0">
            <p class="text-title-md text-fg">{{ status?.title }}</p>
            <p class="text-body-sm text-fg-muted">Cubículo «{{ data.cubicleName }}»</p>
          </div>
        </div>

        <dl class="grid gap-x-6 gap-y-2 text-body-sm sm:grid-cols-2">
          <div>
            <dt class="text-fg-subtle">Dirección del Root</dt>
            <dd class="break-all text-fg">{{ data.rootUrl }}</dd>
          </div>
          <div>
            <dt class="text-fg-subtle">Este equipo aparece como</dt>
            <dd class="text-fg">{{ data.deviceName }}</dd>
          </div>
          <div>
            <dt class="text-fg-subtle">Unido desde</dt>
            <dd class="text-fg">
              {{ new Date(data.joinedAt).toLocaleDateString('es', { dateStyle: 'long' }) }}
            </dd>
          </div>
        </dl>
      </div>
    </template>
  </AsyncSection>
</template>
