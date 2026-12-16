import { computed, onUnmounted, reactive, ref, watch } from 'vue'

import { followSpaceLogs, type FileKind, type SpaceInput } from './spaces.api'
import { spaceProblemCodeOf, spaceProblemOf } from './spaces.messages'
import { useSpacesStore } from './spaces.store'

const GIGABYTE = 1024 ** 3
const MEGABYTE = 1024 ** 2

/** How long a Space gets to report ready before the wait gives up. */
const READY_ATTEMPTS = 30
const READY_INTERVAL_MS = 1000

type Phase = 'idle' | 'creating' | 'starting' | 'ready' | 'failed'

/** Empty is "no limit". Anything else must be a number above zero. */
function parseLimit(text: string, unit: number): number | null | undefined {
  const typed = text.trim().replace(',', '.')
  if (typed === '') return null

  const value = Number(typed)

  return Number.isFinite(value) && value > 0 ? Math.round(value * unit) : undefined
}

/**
 * State and actions for creating one Space. The log it exposes is the real
 * thing: first what Cubik is doing, then every line the Space's own container
 * prints while it starts.
 */
export function useSpaceCreation() {
  const store = useSpacesStore()

  const draft = reactive({
    name: 'Mis archivos',
    path: '',
    allowedKinds: [] as FileKind[],
    // Kept as text: an empty field means no limit, which a number cannot say.
    maxGigabytes: '',
    maxFiles: '',
    maxFileMegabytes: '',
  })

  const phase = ref<Phase>('idle')
  const lines = ref<string[]>([])
  const error = ref<string | null>(null)
  /** The Root refused because the folder is not there, and Cubik may create it. */
  const folderMissing = ref(false)

  // The offer is about the folder that was tried, not about what is typed next.
  watch(
    () => draft.path,
    () => (folderMissing.value = false),
  )

  let logs: AbortController | undefined

  const limits = computed(() => ({
    maxBytes: parseLimit(draft.maxGigabytes, GIGABYTE),
    maxFiles: parseLimit(draft.maxFiles, 1),
    maxFileBytes: parseLimit(draft.maxFileMegabytes, MEGABYTE),
  }))

  /** One message per limit field, `null` while what is typed is usable. */
  const limitErrors = computed(() => {
    const message = 'Escribe un número mayor que cero o déjalo vacío.'

    return {
      maxGigabytes: limits.value.maxBytes === undefined ? message : null,
      maxFiles: limits.value.maxFiles === undefined ? message : null,
      maxFileMegabytes: limits.value.maxFileBytes === undefined ? message : null,
    }
  })

  const isBusy = computed(() => phase.value === 'creating' || phase.value === 'starting')

  const canSubmit = computed(
    () =>
      !isBusy.value &&
      phase.value !== 'ready' &&
      draft.name.trim() !== '' &&
      draft.path.trim() !== '' &&
      Object.values(limits.value).every((limit) => limit !== undefined),
  )

  function toggleKind(kind: FileKind): void {
    draft.allowedKinds = draft.allowedKinds.includes(kind)
      ? draft.allowedKinds.filter((current) => current !== kind)
      : [...draft.allowedKinds, kind]
  }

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

  /** `createFolder` is only sent after the user saw the folder was missing and asked. */
  async function submit({ createFolder = false } = {}): Promise<void> {
    if (!canSubmit.value) return

    const { maxBytes, maxFiles, maxFileBytes } = limits.value
    const input: SpaceInput = {
      name: draft.name.trim(),
      path: draft.path.trim(),
      allowedKinds: draft.allowedKinds,
      maxBytes: maxBytes ?? null,
      maxFiles: maxFiles ?? null,
      maxFileBytes: maxFileBytes ?? null,
      createFolder,
    }

    phase.value = 'creating'
    error.value = null
    folderMissing.value = false
    lines.value = [
      createFolder
        ? 'Creando la carpeta y el contenedor…'
        : 'Comprobando la carpeta y creando el contenedor…',
    ]

    let id: string

    try {
      id = (await store.create(input)).id
    } catch (failure) {
      phase.value = 'failed'
      error.value = spaceProblemOf(failure, store.options.data)
      folderMissing.value = spaceProblemCodeOf(failure) === 'folder_missing'
      lines.value.push(
        folderMissing.value ? 'La carpeta no existe.' : 'No se pudo crear el espacio.',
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

  return {
    draft,
    phase,
    lines,
    error,
    folderMissing,
    limitErrors,
    isBusy,
    canSubmit,
    toggleKind,
    submit,
  }
}
