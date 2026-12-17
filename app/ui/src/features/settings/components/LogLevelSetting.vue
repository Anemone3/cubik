<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { messageOf } from '@/shared/lib/resource'
import Alert from '@/shared/ui/Alert.vue'
import Chip from '@/shared/ui/Chip.vue'

import { getSettings, updateSettings, type LogLevel, type Settings } from '../settings.api'

/** How much the Root writes to its log. Changes without starting it again. */
const LABELS: Record<LogLevel, string> = {
  error: 'Solo errores',
  warn: 'Errores y avisos',
  info: 'Normal',
  debug: 'Detallado',
  verbose: 'Todo',
}

const settings = ref<Settings | null>(null)
const saving = ref<LogLevel | null>(null)
const error = ref<string | null>(null)

onMounted(async () => {
  try {
    settings.value = await getSettings()
  } catch (failure) {
    error.value = messageOf(failure)
  }
})

async function choose(level: LogLevel): Promise<void> {
  if (saving.value || settings.value?.logLevel === level) return

  saving.value = level
  error.value = null

  try {
    settings.value = await updateSettings({ logLevel: level })
  } catch (failure) {
    error.value = messageOf(failure)
  } finally {
    saving.value = null
  }
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <div role="group" aria-label="Nivel de registro" class="flex flex-wrap gap-2">
      <Chip
        v-for="level in settings?.logLevels ?? []"
        :key="level"
        :selected="(saving ?? settings?.logLevel) === level"
        @click="choose(level)"
      >
        {{ LABELS[level] }}
      </Chip>
    </div>

    <Alert v-if="error" :message="error" />
  </div>
</template>
