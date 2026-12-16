<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'

/**
 * Material 3 text field.
 *
 * `error` and `hint` share one line below the input, so a field never changes
 * height when a complaint appears. `error` wins when both are set.
 *
 * The label points at the input by id instead of wrapping it: a wrapping label
 * lends its whole text content to the input's accessible name, so a trailing
 * control and the assistive line would be read out as part of the field's name.
 */
defineProps<{
  label: string
  placeholder?: string
  type?: string
  autocomplete?: string
  error?: string | null
  hint?: string
}>()

const model = defineModel<string>({ required: true })

const id = useId()
const helpId = `${id}-help`

const input = useTemplateRef<HTMLInputElement>('input')

/**
 * Browser autofill writes the value into the DOM without firing `input`, so
 * `v-model` never hears about it and the next re-render wipes what the browser
 * put there. Adopting the DOM value first is what prevents that. Exposed so a
 * wrapper can call it right before forcing a re-render.
 */
function adoptDomValue(): void {
  const el = input.value

  if (el && el.value !== model.value) model.value = el.value
}

/**
 * Autofill can land after mount, so the form's submit adopts whatever is in the
 * DOM before anything validates. On `document` in the capture phase on purpose:
 * a listener on the form itself would run after the view's own `@submit`.
 */
function syncOnSubmit(event: Event): void {
  if (event.target instanceof HTMLFormElement && event.target.contains(input.value)) {
    adoptDomValue()
  }
}

onMounted(() => {
  adoptDomValue()
  document.addEventListener('submit', syncOnSubmit, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('submit', syncOnSubmit, true)
})

defineExpose({ adoptDomValue })
</script>

<template>
  <div>
    <label :for="id" class="mb-2 block text-body-sm text-fg-muted">{{ label }}</label>

    <div class="relative">
      <input
        :id="id"
        ref="input"
        v-model="model"
        :type="type ?? 'text'"
        :placeholder="placeholder"
        :autocomplete="autocomplete"
        :aria-invalid="!!error"
        :aria-describedby="error || hint ? helpId : undefined"
        class="w-full rounded-sm border bg-transparent px-4 py-2.5 text-body-lg outline-none transition-colors placeholder:text-fg-subtle focus:border-fg"
        :class="[error ? 'border-error' : 'border-line', $slots.trailing ? 'pr-14' : '']"
        @change="adoptDomValue"
        @focusout="adoptDomValue"
      />

      <span v-if="$slots.trailing" class="absolute inset-y-0 right-1 flex items-center">
        <slot name="trailing" />
      </span>
    </div>

    <p
      v-if="error || hint"
      :id="helpId"
      class="mt-1.5 text-body-sm"
      :class="error ? 'text-error' : 'text-fg-subtle'"
    >
      {{ error || hint }}
    </p>
  </div>
</template>
