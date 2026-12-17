<script setup lang="ts">
import Icon from './Icon.vue'
import { ICON } from './icons'

export interface Crumb {
  label: string
  /** Absent means the crumb is the current page, or has no destination yet. */
  routeName?: string
}

defineProps<{
  crumbs?: Crumb[]
  title: string
  subtitle?: string
}>()

defineEmits<{ navigate: [routeName: string] }>()
</script>

<template>
  <!--
    The header of any page: where you are, what you are looking at, and what
    you can do to it. Everything variable is a slot.
  -->
  <header class="flex flex-col gap-5">
    <nav v-if="crumbs?.length" aria-label="Ruta de navegación">
      <ol class="flex flex-wrap items-center gap-1 text-label-md text-fg-subtle">
        <li v-for="(crumb, index) in crumbs" :key="crumb.label" class="flex items-center gap-1">
          <Icon v-if="index > 0" :path="ICON.chevronRight" class="size-4" />
          <button
            v-if="crumb.routeName"
            type="button"
            class="rounded-xs transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
            @click="$emit('navigate', crumb.routeName)"
          >
            {{ crumb.label }}
          </button>
          <!-- The last crumb is where you already are, so it is text, not a link. -->
          <span v-else :aria-current="index === crumbs.length - 1 ? 'page' : undefined">
            {{ crumb.label }}
          </span>
        </li>
      </ol>
    </nav>

    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="truncate text-headline-md text-fg">{{ title }}</h1>
          <slot name="status" />
        </div>
        <p v-if="subtitle" class="mt-1 text-body-md text-fg-subtle">{{ subtitle }}</p>
      </div>

      <div class="flex shrink-0 flex-wrap items-center gap-2"><slot name="actions" /></div>
    </div>

    <slot name="tabs" />
  </header>
</template>
