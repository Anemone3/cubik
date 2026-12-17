<script setup lang="ts">
import { computed } from 'vue'

import { FILE_KIND_LABELS, SPACE_STATE_LABELS } from '@/features/spaces'
import { formatBytes } from '@/shared/lib/format'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

import type { RemoteStorage } from '../spaces.api'

const props = defineProps<{ storage: RemoteStorage }>()

const kinds = computed(() =>
  props.storage.allowedKinds.length === 0
    ? 'Cualquier tipo de archivo'
    : props.storage.allowedKinds.map((kind) => FILE_KIND_LABELS[kind]).join(', '),
)

const limits = computed(() =>
  [
    props.storage.quotaBytes !== null && `Hasta ${formatBytes(props.storage.quotaBytes)}`,
    props.storage.maxFiles !== null &&
      `Hasta ${props.storage.maxFiles.toLocaleString('es')} archivos`,
    props.storage.maxFileBytes !== null && `${formatBytes(props.storage.maxFileBytes)} por archivo`,
  ].filter((limit) => limit !== false),
)
</script>

<template>
  <article class="flex flex-col gap-4 rounded-lg bg-surface p-5">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-4">
        <span
          class="flex size-10 shrink-0 items-center justify-center rounded-full"
          :class="storage.state === 'ready' ? 'bg-accent text-on-accent' : 'bg-panel text-fg-muted'"
        >
          <Icon :path="ICON.hardDrive" />
        </span>
        <div class="min-w-0">
          <h3 class="truncate text-title-md text-fg">{{ storage.name }}</h3>
          <p class="text-body-sm text-fg-muted">{{ storage.deviceName }}</p>
        </div>
      </div>
      <span class="rounded-full border border-line px-3 py-1 text-label-md text-fg-muted">
        {{ SPACE_STATE_LABELS[storage.state] }}
      </span>
    </header>

    <dl class="grid gap-x-6 gap-y-2 text-body-sm sm:grid-cols-2">
      <div>
        <dt class="text-fg-subtle">Acepta</dt>
        <dd class="text-fg">{{ kinds }}</dd>
      </div>
      <div>
        <dt class="text-fg-subtle">Límites</dt>
        <dd class="text-fg">{{ limits.length > 0 ? limits.join(' · ') : 'Sin límites' }}</dd>
      </div>
      <div>
        <dt class="text-fg-subtle">Espacio libre</dt>
        <dd class="text-fg">
          {{
            storage.availableBytes === null ? 'Sin informar' : formatBytes(storage.availableBytes)
          }}
        </dd>
      </div>
    </dl>
  </article>
</template>
