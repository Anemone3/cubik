<script setup lang="ts">
import Icon from './Icon.vue'
import { ICON } from './icons'

/**
 * Something went wrong and the user has to read it. `role="alert"` so a screen
 * reader announces it the moment it appears.
 */
defineProps<{ message: string }>()
</script>

<template>
  <p
    role="alert"
    class="flex items-center gap-3 rounded-sm border border-error-line bg-error-container px-3 py-2 text-body-md text-error"
  >
    <Icon :path="ICON.alert" />
    <span>{{ message }}</span>
  </p>
</template>
