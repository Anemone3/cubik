<script setup lang="ts">
import { useAppearance } from '@/features/appearance'

// Called at the root rather than in the shell: onboarding renders outside the
// shell and still has to be the right colour. Importing it is what applies the
// stored palette to the document.
useAppearance()
</script>

<template>
  <RouterView />
</template>
