<script setup lang="ts">
import FileCheckbox from './FileCheckbox.vue'
import FileIcon from './FileIcon.vue'

const selected = defineModel<boolean>('selected', { default: false })

defineProps<{
  name: string
  size?: string
  href?: string
  selectionLabel?: string
}>()
</script>

<template>
  <article
    class="min-w-0 overflow-hidden rounded-xl border bg-white text-zinc-950 shadow-xs"
    :class="selected ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-zinc-200'"
  >
    <div
      class="relative m-2 grid aspect-[3/2] place-items-center overflow-hidden rounded-lg bg-zinc-100"
    >
      <slot name="preview">
        <FileIcon
          name="folder"
          class="size-24 bg-linear-to-b from-zinc-500 via-zinc-700 to-zinc-950"
        />
      </slot>
      <FileCheckbox
        v-if="selectionLabel"
        v-model="selected"
        :label="selectionLabel"
        class="absolute top-2.5 left-2.5"
      />
    </div>
    <div class="space-y-2 px-3.5 pt-1 pb-3">
      <h2 class="truncate text-base font-semibold">
        <a
          v-if="href"
          :href="href"
          class="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
        >
          {{ name }}
        </a>
        <template v-else>{{ name }}</template>
      </h2>
      <div
        v-if="size || $slots.access"
        class="flex min-h-6 flex-wrap items-center gap-2 text-sm text-zinc-600"
      >
        <span v-if="size">{{ size }}</span>
        <div v-if="$slots.access" class="ml-auto flex min-w-0 items-center">
          <slot name="access" />
        </div>
      </div>
    </div>
    <footer v-if="$slots.actions" class="border-t border-zinc-200 px-3.5 py-2">
      <slot name="actions" />
    </footer>
  </article>
</template>
