<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import { useSpacesStore } from '@/features/spaces'
import { formatBytes } from '@/shared/lib/format'
import { Resource } from '@/shared/lib/resource'
import Alert from '@/shared/ui/Alert.vue'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import PageHeader from '@/shared/ui/PageHeader.vue'
import Spinner from '@/shared/ui/Spinner.vue'
import TextField from '@/shared/ui/TextField.vue'

import CloudSyncDrawer from '../components/CloudSyncDrawer.vue'
import {
  checkCloudAuthorization,
  cloudProblemOf,
  disconnectCloud,
  getCloud,
  getCloudUsage,
  getRecoveryKey,
  saveCloudConnection,
  saveCloudSync,
  startBackup,
  startCloudAuthorization,
} from '../cloud.api'
import {
  describeSchedule,
  type BackupRun,
  type CloudAuthorization,
  type CloudProviderId,
  type CloudSyncSettings,
  type CloudUsage,
  type CloudView,
} from '../cloud.models'
import { CLOUD_PROVIDERS } from '../cloud.providers'

const spaces = useSpacesStore()

const cloud = ref<Resource<CloudView>>(Resource.loading())
const usage = ref<CloudUsage | null>(null)
const error = ref<string | null>(null)

/** What is being typed for the connection. It reaches the backend on save. */
const providerId = ref<CloudProviderId | null>(null)
const credentials = ref<Record<string, string>>({})
const remoteFolder = ref('Cubik')
const isSaving = ref(false)

/** The code waiting to be typed at the provider, while there is one. */
const authorization = ref<CloudAuthorization | null>(null)
/** On screen only while the person asked to see it. */
const recoveryKey = ref<string | null>(null)
const isSyncOpen = ref(false)
const isConfirmingDisconnect = ref(false)

let authorizationTimer: ReturnType<typeof setTimeout> | undefined
let backupTimer: ReturnType<typeof setTimeout> | undefined

const connection = computed(() => cloud.value.data?.connection ?? null)
const provider = computed(
  () => CLOUD_PROVIDERS.find((candidate) => candidate.id === providerId.value) ?? null,
)
const localSpaces = computed(() =>
  (spaces.spaces.data ?? []).map((space) => ({ id: space.id, name: space.name })),
)
const canBackUp = computed(
  () => connection.value?.state === 'connected' && cloud.value.data?.hasRecoveryKey === true,
)

function adopt(view: CloudView): void {
  cloud.value = Resource.success(view)

  if (view.connection) {
    providerId.value = view.connection.provider
    // The secret is not among them: it is kept and never sent back.
    credentials.value = { ...view.connection.credentials }
    remoteFolder.value = view.connection.remoteFolder
  }

  // While something is being backed up, how it ends is worth watching.
  clearTimeout(backupTimer)
  if (view.running.length > 0) {
    backupTimer = setTimeout(() => void attempt(async () => adopt(await getCloud())), 3000)
  }
}

async function load(): Promise<void> {
  try {
    adopt(await getCloud())
    await loadUsage()
  } catch (failure) {
    cloud.value = Resource.error(cloudProblemOf(failure), cloud.value.data)
  }
}

/** Only a connected account has something to say. A failure here is shown, not fatal. */
async function loadUsage(): Promise<void> {
  usage.value = null

  if (connection.value?.state !== 'connected') return

  try {
    usage.value = await getCloudUsage()
  } catch (failure) {
    error.value = cloudProblemOf(failure)
    // A permission that is gone changes what is said about the connection.
    adopt(await getCloud())
  }
}

onMounted(() => {
  void load()
  void spaces.load()
})

onUnmounted(() => {
  clearTimeout(authorizationTimer)
  clearTimeout(backupTimer)
})

/** Runs an action that may be refused, and words the refusal. */
async function attempt(action: () => Promise<void>): Promise<void> {
  error.value = null

  try {
    await action()
  } catch (failure) {
    error.value = cloudProblemOf(failure)
  }
}

/** `true` when the secret on screen is empty because it is already saved. */
function isKept(key: string, secret: boolean | undefined): boolean {
  return (
    secret === true &&
    connection.value?.provider === providerId.value &&
    connection.value.credentials.clientId === credentials.value.clientId &&
    !credentials.value[key]
  )
}

const canSaveConnection = computed(
  () =>
    !isSaving.value &&
    provider.value !== null &&
    !provider.value.unavailable &&
    remoteFolder.value.trim() !== '' &&
    provider.value.fields.every(
      (field) =>
        field.optional ||
        (credentials.value[field.key] ?? '').trim() !== '' ||
        isKept(field.key, field.secret),
    ),
)

async function saveConnection(): Promise<void> {
  if (!canSaveConnection.value || !providerId.value) return

  const chosen = providerId.value

  isSaving.value = true
  await attempt(async () => {
    stopWaiting()
    adopt(
      await saveCloudConnection({
        provider: chosen,
        credentials: Object.fromEntries(
          Object.entries(credentials.value).filter(([, value]) => value.trim() !== ''),
        ),
        remoteFolder: remoteFolder.value.trim(),
      }),
    )
    await loadUsage()
  })
  isSaving.value = false
}

function stopWaiting(): void {
  clearTimeout(authorizationTimer)
  authorization.value = null
}

async function authorize(): Promise<void> {
  await attempt(async () => {
    authorization.value = await startCloudAuthorization()
    waitForAuthorization()
  })
}

/** Asks until the person types the code, says no, or lets it expire. */
function waitForAuthorization(): void {
  const current = authorization.value

  if (!current) return

  authorizationTimer = setTimeout(
    async () => {
      await attempt(async () => {
        const state = await checkCloudAuthorization()

        if (state === 'pending') return waitForAuthorization()

        stopWaiting()

        if (state === 'denied')
          error.value = 'En Google se rechazó el permiso. Vuelve a intentarlo.'
        if (state === 'expired') error.value = 'El código caducó. Pide uno nuevo.'

        await load()
      })
    },
    Math.max(current.intervalSeconds, 3) * 1000,
  )
}

async function disconnect(): Promise<void> {
  isConfirmingDisconnect.value = false

  await attempt(async () => {
    stopWaiting()
    await disconnectCloud()
    providerId.value = null
    credentials.value = {}
    adopt(await getCloud())
    usage.value = null
  })
}

async function showRecoveryKey(): Promise<void> {
  await attempt(async () => {
    recoveryKey.value = await getRecoveryKey()
    adopt(await getCloud())
  })
}

async function backUp(spaceId: string): Promise<void> {
  await attempt(async () => {
    await startBackup(spaceId)
    adopt(await getCloud())
  })
}

async function saveSync(next: CloudSyncSettings): Promise<void> {
  isSyncOpen.value = false
  await attempt(async () => adopt(await saveCloudSync(next)))
}

const dateTime = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

/** How the last backup of a Space went, in one line. */
function describeRun(run: BackupRun | undefined): string {
  if (!run) return 'Todavía no se ha respaldado.'
  if (!run.ok) return `Falló el ${dateTime.format(run.finishedAt)}. ${run.message ?? ''}`

  const added = run.bytesAdded === null ? '' : ` Subió ${formatBytes(run.bytesAdded)} nuevos.`

  return `Respaldado el ${dateTime.format(run.finishedAt)}.${added}`
}

const statusLabel = computed(() => {
  if (connection.value?.state === 'connected') return 'Conectada con Google Drive'
  if (connection.value) return 'Falta autorizar'

  return 'Sin configurar'
})

/** The saved schedule, as the lines of a summary. */
const summary = computed(() => {
  const sync = cloud.value.data?.sync

  if (!sync) return []

  const limit = (value: number | null, unit: string) =>
    value === null ? 'Sin límite' : `${value.toLocaleString('es')} ${unit}`
  const names = sync.spaces.map(
    (id) => localSpaces.value.find((space) => space.id === id)?.name ?? id,
  )
  const { daily, weekly, monthly } = sync.retention

  return [
    { label: 'Cuándo', value: describeSchedule(sync) },
    {
      label: 'Qué espacios',
      value: names.length === 0 ? 'Todos los de este equipo' : names.join(', '),
    },
    {
      label: 'Se conservan',
      value:
        daily + weekly + monthly === 0
          ? 'Todos los respaldos'
          : `${daily} diarios, ${weekly} semanales, ${monthly} mensuales`,
    },
    { label: 'Tamaño máximo por archivo', value: limit(sync.maxFileMegabytes, 'MB') },
    { label: 'Límite de subida', value: limit(sync.uploadLimitKbps, 'KB/s') },
  ]
})
</script>

<template>
  <div class="mx-auto flex max-w-3xl flex-col gap-8">
    <PageHeader
      title="Nube"
      subtitle="Un respaldo cifrado de los espacios de este equipo, en tu propia cuenta de la nube."
    >
      <template #status>
        <span class="rounded-full border border-line px-3 py-1 text-label-md text-fg-muted">
          {{ statusLabel }}
        </span>
      </template>
    </PageHeader>

    <AsyncSection :resource="cloud" :retry="load">
      <template #default="{ data }">
        <div class="flex flex-col gap-10">
          <p class="rounded-md bg-surface px-4 py-3 text-body-md text-fg-muted">
            Cada equipo respalda sus propios espacios, porque es el que tiene los archivos. Todo
            sale de este equipo hacia tu cuenta, cifrado con una clave que solo tienes tú: nada de
            Cubik queda expuesto a Internet.
          </p>

          <Alert v-if="error" :message="error" />

          <section class="flex flex-col gap-4">
            <h2 class="text-title-md text-fg">Destino</h2>

            <div role="radiogroup" aria-label="Destino" class="grid gap-3 sm:grid-cols-2">
              <button
                v-for="candidate in CLOUD_PROVIDERS"
                :key="candidate.id"
                type="button"
                role="radio"
                :aria-checked="providerId === candidate.id"
                :disabled="candidate.unavailable !== undefined"
                class="flex flex-col gap-3 rounded-lg border bg-surface p-5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg enabled:hover:border-line disabled:cursor-not-allowed"
                :class="providerId === candidate.id ? 'border-fg' : 'border-transparent'"
                @click="providerId = candidate.id"
              >
                <span class="flex items-center gap-3">
                  <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-full"
                    :class="
                      providerId === candidate.id
                        ? 'bg-accent text-on-accent'
                        : 'bg-panel text-fg-muted'
                    "
                  >
                    <Icon :path="providerId === candidate.id ? ICON.check : ICON.cloud" />
                  </span>
                  <span class="text-title-md text-fg">{{ candidate.name }}</span>
                </span>
                <span class="text-body-md text-fg">{{ candidate.freePlan }}</span>
                <span class="text-body-sm text-fg-muted">
                  {{ candidate.unavailable ?? candidate.access }}
                </span>
              </button>
            </div>
          </section>

          <section v-if="provider" class="flex flex-col gap-5">
            <div>
              <h2 class="text-title-md text-fg">1. Conexión con {{ provider.name }}</h2>
              <p class="mt-1 text-body-md text-fg-muted">
                Una credencial tuya en {{ provider.name }}. Se guarda solo en este equipo.
              </p>
            </div>

            <ul
              class="flex flex-col gap-2 rounded-md bg-surface px-4 py-3 text-body-sm text-fg-muted"
            >
              <li v-for="caveat in provider.caveats" :key="caveat" class="flex gap-2">
                <span aria-hidden="true">·</span>
                <span>{{ caveat }}</span>
              </li>
            </ul>

            <Button variant="outlined" :href="provider.setupUrl" class="self-start">
              {{ provider.setupLabel }}
              <Icon :path="ICON.arrowUpRight" />
            </Button>

            <form class="flex flex-col gap-5" @submit.prevent="saveConnection">
              <TextField
                v-for="field in provider.fields"
                :key="`${provider.id}-${field.key}`"
                :model-value="credentials[field.key] ?? ''"
                :label="field.label"
                :placeholder="
                  isKept(field.key, field.secret)
                    ? 'Guardado. Déjalo vacío para conservarlo'
                    : field.placeholder
                "
                :hint="field.hint"
                :type="field.secret ? 'password' : 'text'"
                autocomplete="off"
                @update:model-value="credentials[field.key] = $event"
              />
              <TextField
                v-model="remoteFolder"
                label="Carpeta en la nube"
                placeholder="Cubik"
                hint="Un nombre de carpeta. El respaldo va dentro y se crea si no existe."
              />

              <Button type="submit" class="self-start" :disabled="!canSaveConnection">
                <template v-if="isSaving" #icon><Spinner /></template>
                Guardar conexión
              </Button>
            </form>
          </section>

          <section v-if="connection" class="flex flex-col gap-4">
            <div>
              <h2 class="text-title-md text-fg">2. Permiso en Google</h2>
              <p class="mt-1 text-body-md text-fg-muted">
                Lo das tú, en la página de Google. Cubik solo ve lo que él mismo sube.
              </p>
            </div>

            <div class="flex flex-col gap-4 rounded-lg bg-surface p-5" aria-live="polite">
              <template v-if="connection.state === 'connected'">
                <div class="flex flex-wrap items-center gap-4">
                  <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent"
                  >
                    <Icon :path="ICON.check" />
                  </span>
                  <div class="min-w-0 flex-1">
                    <p class="text-title-md text-fg">Conectado a Google Drive</p>
                    <p class="text-body-sm break-all text-fg-muted">
                      {{ usage?.account ?? connection.account ?? 'Cuenta autorizada' }}
                    </p>
                  </div>
                  <Button
                    v-if="!isConfirmingDisconnect"
                    variant="text"
                    @click="isConfirmingDisconnect = true"
                  >
                    Desconectar
                  </Button>
                  <template v-else>
                    <Button variant="text" @click="isConfirmingDisconnect = false">Cancelar</Button>
                    <Button variant="outlined" @click="disconnect">Sí, desconectar</Button>
                  </template>
                </div>
                <p v-if="usage" class="text-body-md text-fg">
                  {{ formatBytes(usage.usedBytes) }}
                  {{
                    usage.totalBytes === null
                      ? 'usados'
                      : `de ${formatBytes(usage.totalBytes)} usados`
                  }}
                  en la cuenta.
                </p>
                <p v-if="isConfirmingDisconnect" class="text-body-sm text-fg-muted">
                  Este equipo olvida la credencial y retira el permiso en Google. Lo ya respaldado
                  se queda en tu Drive, y sigue abriéndose con tu clave de recuperación.
                </p>
              </template>

              <template v-else-if="authorization">
                <p class="text-body-md text-fg-muted">
                  Abre la página de Google, entra con tu cuenta y escribe este código:
                </p>
                <p class="font-mono text-headline-md tracking-widest text-fg select-all">
                  {{ authorization.userCode }}
                </p>
                <div class="flex flex-wrap items-center gap-3">
                  <Button :href="authorization.verificationUrl">
                    Abrir la página de Google
                    <Icon :path="ICON.arrowUpRight" />
                  </Button>
                  <span class="flex items-center gap-2 text-body-sm text-fg-subtle">
                    <Spinner />
                    Esperando a que lo autorices…
                  </span>
                </div>
              </template>

              <template v-else>
                <p class="text-body-md text-fg-muted">
                  Falta que autorices a este equipo con tu cuenta de Google. Te daremos un código
                  para escribir en la página de Google; no hace falta abrir ningún puerto.
                </p>
                <Button class="self-start" @click="authorize">Autorizar con Google</Button>
              </template>
            </div>
          </section>

          <section v-if="connection" class="flex flex-col gap-4">
            <div>
              <h2 class="text-title-md text-fg">3. Clave de recuperación</h2>
              <p class="mt-1 text-body-md text-fg-muted">
                Los respaldos se cifran con esta clave antes de salir. Sin ella nadie puede
                abrirlos, tampoco Google ni tú.
              </p>
            </div>

            <div class="flex flex-col gap-4 rounded-lg bg-surface p-5">
              <template v-if="recoveryKey">
                <p class="font-mono text-title-md break-all text-fg select-all">
                  {{ recoveryKey }}
                </p>
                <p class="text-body-sm text-fg-muted">
                  Guárdala fuera de este equipo: impresa o en un gestor de contraseñas. Si este
                  equipo se pierde, es lo único que abre tus respaldos.
                </p>
                <Button variant="text" class="self-start" @click="recoveryKey = null">
                  Ocultar
                </Button>
              </template>
              <template v-else>
                <p class="text-body-md text-fg-muted">
                  {{
                    data.hasRecoveryKey
                      ? 'La clave ya existe. Puedes verla otra vez para guardar una copia.'
                      : 'Todavía no existe. Créala y guarda una copia antes del primer respaldo.'
                  }}
                </p>
                <Button
                  class="self-start"
                  :variant="data.hasRecoveryKey ? 'outlined' : 'filled'"
                  @click="showRecoveryKey"
                >
                  {{ data.hasRecoveryKey ? 'Mostrar la clave' : 'Crear la clave' }}
                </Button>
              </template>
            </div>
          </section>

          <section class="flex flex-col gap-4">
            <div>
              <h2 class="text-title-md text-fg">Respaldos de este equipo</h2>
              <p class="mt-1 text-body-md text-fg-muted">
                Un respaldo por espacio. Cada uno sube solo lo que cambió desde el anterior.
              </p>
            </div>

            <p
              v-if="localSpaces.length === 0"
              class="rounded-lg border border-dashed border-line px-6 py-8 text-center text-body-md text-fg-muted"
            >
              Este equipo no tiene espacios que respaldar. Créalos en «Espacios».
            </p>

            <ul v-else class="flex flex-col gap-2">
              <li
                v-for="space in localSpaces"
                :key="space.id"
                class="flex flex-wrap items-center gap-4 rounded-md bg-surface px-4 py-3"
              >
                <span
                  class="flex size-8 shrink-0 items-center justify-center rounded-full"
                  :class="
                    data.runs[space.id]?.ok ? 'bg-accent text-on-accent' : 'bg-panel text-fg-muted'
                  "
                >
                  <Spinner v-if="data.running.includes(space.id)" />
                  <Icon
                    v-else
                    :path="
                      data.runs[space.id]?.ok === false
                        ? ICON.alert
                        : data.runs[space.id]
                          ? ICON.check
                          : ICON.hardDrive
                    "
                  />
                </span>
                <div class="min-w-0 flex-1">
                  <p class="text-title-sm text-fg">{{ space.name }}</p>
                  <p class="text-body-sm break-words text-fg-muted">
                    {{
                      data.running.includes(space.id)
                        ? 'Respaldando ahora…'
                        : describeRun(data.runs[space.id])
                    }}
                  </p>
                </div>
                <Button
                  variant="outlined"
                  :disabled="!canBackUp || data.running.includes(space.id)"
                  @click="backUp(space.id)"
                >
                  Respaldar ahora
                </Button>
              </li>
            </ul>

            <p v-if="localSpaces.length > 0 && !canBackUp" class="text-body-sm text-fg-subtle">
              Para respaldar faltan la conexión autorizada y la clave de recuperación.
            </p>
          </section>

          <section class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div>
                <h2 class="text-title-md text-fg">Programación</h2>
                <p class="mt-1 text-body-md text-fg-muted">Cuándo y qué respalda este equipo.</p>
              </div>
              <Button variant="outlined" @click="isSyncOpen = true">
                <template #icon><Icon :path="ICON.settings" /></template>
                Configurar
              </Button>
            </div>

            <dl class="grid gap-x-6 gap-y-3 rounded-lg bg-surface p-5 sm:grid-cols-2">
              <div v-for="line in summary" :key="line.label">
                <dt class="text-body-sm text-fg-subtle">{{ line.label }}</dt>
                <dd class="text-body-md text-fg">{{ line.value }}</dd>
              </div>
            </dl>
          </section>

          <!-- Mounted on open, so its draft always starts from what is saved. -->
          <CloudSyncDrawer
            v-if="isSyncOpen"
            open
            :settings="data.sync"
            :spaces="localSpaces"
            @close="isSyncOpen = false"
            @save="saveSync"
          />
        </div>
      </template>
    </AsyncSection>
  </div>
</template>
