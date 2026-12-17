<script setup lang="ts">
import { computed } from 'vue'

import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'

import RoleOption from '../components/RoleOption.vue'
import type { OnboardingRole } from '../onboarding'
import { useOnboardingStore } from '../onboarding.store'

const draft = useOnboardingStore()

const REQUIREMENTS: Record<OnboardingRole, { iconPath: string; title: string; detail: string }[]> =
  {
    root: [
      {
        iconPath: ICON.link,
        title: 'Una cuenta de Tailscale',
        detail: 'Es gratis. Puedes crearla durante la configuración.',
      },
      {
        iconPath: ICON.smartphone,
        title: 'Tu celular',
        detail: 'Con Tailscale y la app de Cubik instaladas, para enlazarlo al final.',
      },
    ],
    member: [
      {
        iconPath: ICON.link,
        title: 'La cuenta de Tailscale del Root',
        detail: 'Este equipo debe entrar a la misma red privada que el Root.',
      },
      {
        iconPath: ICON.brand,
        title: 'El nombre del Root en Tailscale',
        detail: 'El que aparece en tu lista de equipos de Tailscale, por ejemplo cubik-root.',
      },
    ],
  }

const requirements = computed(() => REQUIREMENTS[draft.role])
</script>

<template>
  <section>
    <h1 class="mb-2 text-headline-lg">Te damos la bienvenida a Cubik</h1>
    <p class="mb-8 text-body-lg text-fg-muted">
      Cubik guarda tus archivos en un equipo tuyo y los lleva a tus dispositivos por una red privada
      entre ellos.
    </p>

    <h2 id="role-heading" class="mb-3 text-title-sm text-fg">
      ¿Qué quieres hacer con este equipo?
    </h2>
    <div role="radiogroup" aria-labelledby="role-heading" class="mb-10 grid gap-3 sm:grid-cols-2">
      <RoleOption
        title="Crear un cubículo aquí"
        description="Este equipo será el Root: guarda los archivos y los entrega a los demás. Conviene que esté siempre encendido."
        :icon-path="ICON.brand"
        :selected="draft.role === 'root'"
        @select="draft.role = 'root'"
      />
      <RoleOption
        title="Unirme a un cubículo"
        description="Conecta este equipo a un Root que ya tienes en otro lugar, por ejemplo en un servidor. Aquí aportas carpetas; el cubículo vive allá."
        :icon-path="ICON.link"
        :selected="draft.role === 'member'"
        @select="draft.role = 'member'"
      />
    </div>

    <h2 class="mb-3 text-title-sm text-fg">Ten a mano</h2>
    <ul class="flex flex-col gap-2">
      <li
        v-for="requirement in requirements"
        :key="requirement.title"
        class="flex items-center gap-4 rounded-md bg-surface px-4 py-3"
      >
        <span
          class="flex size-8 shrink-0 items-center justify-center rounded-full bg-panel text-fg-muted"
        >
          <Icon :path="requirement.iconPath" />
        </span>
        <div class="min-w-0">
          <p class="text-title-sm text-fg">{{ requirement.title }}</p>
          <p class="text-body-sm text-fg-muted">{{ requirement.detail }}</p>
        </div>
      </li>
    </ul>
  </section>
</template>
