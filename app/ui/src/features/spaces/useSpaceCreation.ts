import { computed, onUnmounted, reactive, ref, watch } from 'vue'

import { emptyLimitsDraft, readLimits } from './space-limits'
import { followSpaceLogs, type SpaceInput } from './spaces.api'
import { spaceProblemCodeOf, spaceProblemOf } from './spaces.messages'
import { useSpacesStore } from './spaces.store'

/** How long a Space gets to report ready before the wait gives up. */
const READY_ATTEMPTS = 30
const READY_INTERVAL_MS = 1000

type Phase = 'idle' | 'creating' | 'starting' | 'ready' | 'failed'

/**
 * State and actions for creating one Space. The log it exposes is the real
 * thing: first what Cubik is doing, then every line the Space's own container
 * prints while it starts.
 */
export function useSpaceCreation() {
  const store = useSpacesStore()

  const draft = reactive({ name: 'Mis archivos', path: '', ...emptyLimitsDraft() })

  const phase = ref<Phase>('idle')
  const lines = ref<string[]>([])
  const error = ref<string | null>(null)
  const offerCreation = ref(false)

  // The offer is about the folder that was tried, not about what is typed next.
  watch(
    () => draft.path,
    () => {
      if (!offerCreation.value) return
      offerCreation.value = false
      error.value = null
      lines.value = []
      phase.value = 'idle'
    },
  )

  let logs: AbortController | undefined

  const typed = computed(() => readLimits(draft))

  /** One message per limit field, `null` while what is typed is usable. */
  const limitErrors = computed(() => typed.value.errors)

  const isBusy = computed(() => phase.value === 'creating' || phase.value === 'starting')

  const canSubmit = computed(
    () =>
      !isBusy.value &&
      phase.value !== 'ready' &&
      draft.name.trim() !== '' &&
      draft.path.trim() !== '' &&
      typed.value.limits !== null,
  )

  /** Waits for the Space to say it is ready. `false` when it stops or never does. */
  async function waitUntilReady(id: string): Promise<boolean> {
    for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, READY_INTERVAL_MS))
      await store.load()

      const state = store.spaces.data?.find((space) => space.id === id)?.state

      if (state === 'ready') return true
      if (state !== 'starting') return false
    }

    return false
  }

  /** Creation requires the checkbox or confirmation for the path just tried. */
  async function submit({ createFolder = false } = {}): Promise<void> {
    const { limits } = typed.value

    if (!canSubmit.value || !limits) return

    const input: SpaceInput = {
      name: draft.name.trim(),
      path: draft.path.trim(),
      allowedKinds: draft.allowedKinds,
      ...limits,
      createFolder,
    }

    phase.value = 'creating'
    error.value = null
    offerCreation.value = false
    lines.value = [
      createFolder
        ? 'Preparando la carpeta y el contenedor…'
        : 'Comprobando la carpeta y creando el contenedor…',
    ]

    let id: string

    try {
      id = (await store.create(input)).id
    } catch (failure) {
      phase.value = 'failed'
      error.value = spaceProblemOf(failure, store.options.data)
      const code = spaceProblemCodeOf(failure)
      offerCreation.value =
        !createFolder && (code === 'folder_missing' || code === 'folder_unavailable')
      lines.value.push(
        offerCreation.value ? 'No se pudo abrir la carpeta.' : 'No se pudo crear el espacio.',
      )
      return
    }

    phase.value = 'starting'
    lines.value.push('Contenedor creado. Iniciando el espacio…')

    logs = new AbortController()
    // Runs alongside the wait below. An interrupted log is not a failed Space.
    void followSpaceLogs(id, (line) => lines.value.push(line), logs.signal).catch(() => undefined)

    if (await waitUntilReady(id)) {
      phase.value = 'ready'
    } else {
      phase.value = 'failed'
      error.value = 'El espacio no llegó a iniciarse. El registro muestra en qué paso se detuvo.'
    }

    // The last lines may still be on their way.
    setTimeout(() => logs?.abort(), 1000)
  }

  onUnmounted(() => logs?.abort())

  return { draft, phase, lines, error, offerCreation, limitErrors, isBusy, canSubmit, submit }
}
