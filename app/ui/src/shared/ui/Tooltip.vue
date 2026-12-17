<script setup lang="ts">
defineProps<{ label: string }>()
</script>

<template>
  <!--
    Purely visual, so `aria-hidden`: the control it belongs to already carries
    its own accessible name. No JavaScript: an ancestor marked `group` drives it.

    Keyboard reach uses `:focus-visible`, not `:focus-within`: a click leaves
    focus on the control, so plain focus-within kept the tooltip on screen long
    after the pointer left.
  -->
  <span
    aria-hidden="true"
    class="pointer-events-none absolute top-1/2 left-full z-30 ml-2 -translate-y-1/2 rounded-xs bg-fg px-2 py-1 text-label-sm whitespace-nowrap text-canvas opacity-0 transition-opacity duration-75 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100"
  >
    {{ label }}
  </span>
</template>
