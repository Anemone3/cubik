<script setup lang="ts">
import FileIcon from './FileIcon.vue'

defineProps<{
  title: string
  breadcrumbLabel: string
  breadcrumbs: readonly { label: string; href?: string }[]
  privateSpace?: boolean
}>()
</script>

<template>
  <header class="space-y-4 text-zinc-950">
    <nav v-if="breadcrumbs.length" :aria-label="breadcrumbLabel">
      <ol class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-600">
        <li v-for="(crumb, index) in breadcrumbs" :key="index" class="flex items-center gap-2">
          <FileIcon v-if="index > 0" name="chevronRight" class="size-3 text-zinc-400" />
          <FileIcon v-else-if="privateSpace" name="lock" class="size-4" />
          <span
            v-if="index === breadcrumbs.length - 1"
            aria-current="page"
            class="font-medium text-zinc-900"
          >
            {{ crumb.label }}
          </span>
          <a
            v-else-if="crumb.href"
            :href="crumb.href"
            class="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            {{ crumb.label }}
          </a>
          <span v-else>{{ crumb.label }}</span>
        </li>
      </ol>
    </nav>
    <h1 class="text-2xl font-semibold tracking-tight">{{ title }}</h1>
  </header>
</template>
