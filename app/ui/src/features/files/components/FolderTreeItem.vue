<script setup lang="ts">
import { useId } from 'vue'
import FileIcon from './FileIcon.vue'

const expanded = defineModel<boolean>('expanded', { default: false })
const childrenId = useId()

defineProps<{
  label: string
  kind?: 'folder' | 'drive'
  active?: boolean
  muted?: boolean
  href?: string
}>()

defineEmits<{ select: [event: MouseEvent] }>()
</script>

<template>
  <li>
    <div
      class="flex min-h-8 items-center rounded-xs text-body-md"
      :class="active ? 'bg-rail-active' : 'hover:bg-rail-hover'"
    >
      <button
        v-if="$slots.default"
        type="button"
        :aria-label="label"
        :aria-expanded="expanded"
        :aria-controls="childrenId"
        class="grid size-7 shrink-0 place-items-center rounded focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-on-rail"
        @click="expanded = !expanded"
      >
        <FileIcon :name="expanded ? 'chevronDown' : 'chevronRight'" class="size-3.5" />
      </button>
      <span v-else class="w-7 shrink-0" aria-hidden="true" />
      <component
        :is="href ? 'a' : 'button'"
        :href="href"
        :type="href ? undefined : 'button'"
        :aria-current="active ? 'location' : undefined"
        class="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded pr-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-on-rail"
        @click="$emit('select', $event)"
      >
        <FileIcon
          :name="kind === 'drive' ? 'hardDrive' : 'folder'"
          class="size-4"
          :class="kind === 'drive' ? 'text-on-rail' : muted ? 'text-on-rail-muted' : 'text-accent'"
        />
        <span class="truncate" :title="label">{{ label }}</span>
      </component>
    </div>
    <ul
      v-if="$slots.default"
      v-show="expanded"
      :id="childrenId"
      class="mt-0.5 ml-3 space-y-0.5 border-l border-rail-hover pl-1"
    >
      <slot />
    </ul>
  </li>
</template>
