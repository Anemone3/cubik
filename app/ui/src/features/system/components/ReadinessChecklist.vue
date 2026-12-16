<script setup lang="ts">
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

import type { Readiness } from '../system.api'

defineProps<{ readiness: Readiness }>()

/** Same order the Root initializes them in. */
const CHECKS: { id: keyof Readiness['checks']; label: string; detail: string }[] = [
  { id: 'directories', label: 'Almacenamiento', detail: 'Carpetas donde se guardan tus archivos' },
  { id: 'database', label: 'Base de datos', detail: 'Registro interno del cubículo' },
  { id: 'migrations', label: 'Estructura de datos', detail: 'Tablas creadas y al día' },
  { id: 'identity', label: 'Identidad', detail: 'Identificador único de este cubículo' },
]
</script>

<template>
  <ul class="flex flex-col gap-2">
    <li
      v-for="check in CHECKS"
      :key="check.id"
      class="flex items-center gap-4 rounded-md bg-surface px-4 py-3"
    >
      <!-- The icon carries the state too, so colour is never the only signal. -->
      <span
        class="flex size-8 shrink-0 items-center justify-center rounded-full"
        :class="
          readiness.checks[check.id] === 'ready'
            ? 'bg-accent text-on-accent'
            : 'bg-error-container text-error'
        "
      >
        <Icon :path="readiness.checks[check.id] === 'ready' ? ICON.check : ICON.alert" />
      </span>

      <div class="min-w-0 flex-1">
        <p class="text-title-sm text-fg">{{ check.label }}</p>
        <p class="text-body-sm text-fg-muted">{{ check.detail }}</p>
      </div>

      <span
        class="text-label-md"
        :class="readiness.checks[check.id] === 'ready' ? 'text-fg-subtle' : 'text-error'"
      >
        {{ readiness.checks[check.id] === 'ready' ? 'Listo' : 'No disponible' }}
      </span>
    </li>
  </ul>
</template>
