<script setup lang="ts">
import { computed } from 'vue'

type AvatarSize = 'sm' | 'md' | 'lg'

const props = withDefaults(defineProps<{ name: string; src?: string; size?: AvatarSize }>(), {
  size: 'md',
})

const SIZES: Record<AvatarSize, string> = {
  sm: 'size-8 text-label-md',
  md: 'size-11 text-label-lg',
  lg: 'size-12 text-label-lg',
}

/** Two words at most: three initials stop reading as a monogram. */
const initials = computed(() =>
  props.name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join(''),
)
</script>

<template>
  <!--
    A photo when there is one, the initials when there is not. `class` falls
    through from the parent, so the caller owns colour while this owns the shape.
  -->
  <img
    v-if="src"
    :src="src"
    :alt="name"
    class="shrink-0 rounded-full object-cover"
    :class="SIZES[size]"
  />
  <span
    v-else
    :title="name"
    aria-hidden="true"
    class="flex shrink-0 items-center justify-center rounded-full"
    :class="SIZES[size]"
    >{{ initials }}</span
  >
</template>
