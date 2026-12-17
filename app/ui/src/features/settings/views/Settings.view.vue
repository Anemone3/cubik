<script setup lang="ts">
import { computed, onMounted } from 'vue'

import { TailscaleLink, TailscaleName } from '@/features/pairing'
import { LeaveCubicle, useSetupStore } from '@/features/setup'
import { useSpacesStore } from '@/features/spaces'
import { ReadinessChecklist, useSystemStore } from '@/features/system'
import { useLive } from '@/shared/composables/useLive'
import AsyncSection from '@/shared/ui/AsyncSection.vue'
import PageHeader from '@/shared/ui/PageHeader.vue'

import CubicleNames from '../components/CubicleNames.vue'
import LogLevelSetting from '../components/LogLevelSetting.vue'

const system = useSystemStore()
const setup = useSetupStore()
const spaces = useSpacesStore()

useLive(system.refresh, ['system.changed', 'system.status'])
onMounted(spaces.loadOptions)

const HOST_OS_LABELS = { linux: 'Linux', windows: 'Windows', macos: 'macOS' } as const

const allowedRoots = computed(() => spaces.options.data?.allowedRoots ?? [])

/** What there is to know about the install, in the order a person asks for it. */
const about = computed(() => {
  const hostOs = spaces.options.data?.hostOs

  return [
    { label: 'Versión de Cubik', value: system.snapshot.data?.info.version ?? '…' },
    { label: 'Este equipo es', value: setup.isMember ? 'Miembro de un cubículo' : 'Root' },
    { label: 'Sistema', value: hostOs ? HOST_OS_LABELS[hostOs] : '…' },
  ]
})
</script>

<template>
  <div class="mx-auto flex max-w-3xl flex-col gap-10">
    <PageHeader
      title="Ajustes"
      subtitle="Lo que se puede cambiar de este equipo y de su cubículo."
    />

    <section class="flex flex-col gap-4">
      <div>
        <h2 class="text-title-md text-fg">Estado</h2>
        <p class="mt-1 text-body-md text-fg-muted">
          Lo que Cubik necesita en este equipo para funcionar, y cómo está ahora.
        </p>
      </div>

      <AsyncSection :resource="system.snapshot" :retry="system.refresh">
        <template #default="{ data }">
          <div class="flex flex-col gap-2">
            <ReadinessChecklist :readiness="data.readiness" />
            <!-- Only a Root is reached by HTTPS, so only there it is part of being ready. -->
            <TailscaleLink
              :state="data.tailscale"
              :https="setup.isMember ? undefined : data.tailnetHttps"
            />
          </div>
        </template>
      </AsyncSection>
    </section>

    <section class="flex flex-col gap-4">
      <div>
        <h2 class="text-title-md text-fg">Este equipo</h2>
        <p class="mt-1 text-body-md text-fg-muted">
          Con este nombre aparece en tu red de Tailscale. Solo se cambia desde el propio equipo.
        </p>
      </div>

      <TailscaleName
        :state="system.tailscale"
        fixed-hint="En esta instalación el nombre no se cambia desde aquí."
      />

      <p v-if="!setup.isMember" class="text-body-sm text-fg-subtle">
        La dirección de este Root empieza por su nombre. Si lo cambias, los equipos y celulares que
        ya lo usan tendrán que enlazarse otra vez.
      </p>
    </section>

    <section class="flex flex-col gap-4">
      <div>
        <h2 class="text-title-md text-fg">Cubículo</h2>
        <p class="mt-1 text-body-md text-fg-muted">
          {{
            setup.isMember
              ? 'Este equipo pertenece a un cubículo que vive en otro equipo. Su nombre se cambia allí.'
              : 'Cómo se llama el cubículo y quién es su propietario.'
          }}
        </p>
      </div>

      <template v-if="setup.isMember">
        <p class="rounded-md bg-surface px-4 py-3 text-body-lg text-fg">
          {{ setup.state.data?.cubicleName }}
        </p>
        <LeaveCubicle />
      </template>
      <CubicleNames v-else />
    </section>

    <section class="flex flex-col gap-4">
      <div>
        <h2 class="text-title-md text-fg">Carpetas para espacios</h2>
        <p class="mt-1 text-body-md text-fg-muted">
          Un espacio solo se puede crear dentro de estas carpetas del equipo.
        </p>
      </div>

      <ul v-if="allowedRoots.length" class="flex flex-wrap gap-2">
        <li
          v-for="root in allowedRoots"
          :key="root"
          class="rounded-sm bg-surface px-3 py-1.5 font-mono text-body-sm text-fg"
        >
          {{ root }}
        </li>
      </ul>

      <p class="text-body-sm text-fg-subtle">
        Es el límite que protege al equipo de Cubik, así que Cubik no puede ampliarlo desde aquí. Se
        cambia con <span class="font-mono">SPACE_ALLOWED_ROOTS</span> en el archivo
        <span class="font-mono">.env</span>, antes de arrancar.
      </p>
    </section>

    <section class="flex flex-col gap-4">
      <div>
        <h2 class="text-title-md text-fg">Registro</h2>
        <p class="mt-1 text-body-md text-fg-muted">
          Cuánto detalle escribe Cubik en su registro. Súbelo solo para investigar un problema: el
          cambio se aplica al momento.
        </p>
      </div>

      <LogLevelSetting />
    </section>

    <section class="flex flex-col gap-4">
      <h2 class="text-title-md text-fg">Acerca de</h2>

      <dl class="grid gap-x-6 gap-y-3 rounded-md bg-surface px-4 py-4 sm:grid-cols-3">
        <div v-for="entry in about" :key="entry.label">
          <dt class="text-body-sm text-fg-subtle">{{ entry.label }}</dt>
          <dd class="text-body-lg text-fg">{{ entry.value }}</dd>
        </div>
      </dl>
    </section>
  </div>
</template>
