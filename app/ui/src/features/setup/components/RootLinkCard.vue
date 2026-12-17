<script setup lang="ts">
import { computed } from 'vue'

import { useEvent, useLive } from '@/shared/composables/useLive'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

import type { RootLink } from '../setup.api'
import { rootLinkStatusOf } from '../setup.messages'
import { useSetupStore } from '../setup.store'

/**
 * On a member: the Root it belongs to and whether it can be reached right now.
 * The link is a connection state, so it arrives by the live channel each time
 * it changes. It is asked for once, to have something to show before that.
 */
const setup = useSetupStore()

useLive(setup.loadLink, [])
useEvent<RootLink>('root.link', setup.applyLink)

const status = computed(() => rootLinkStatusOf(setup.link.data))
</script>

<template>
  <AsyncSection :resource="setup.link" :retry="setup.loadLink">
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
