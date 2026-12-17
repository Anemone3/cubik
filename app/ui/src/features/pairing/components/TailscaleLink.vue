<script setup lang="ts">
import { computed, ref } from 'vue'

import type { TailscaleState } from '@/features/system'
import { usePolling } from '@/shared/composables/usePolling'
import Button from '@/shared/ui/Button.vue'
import Icon from '@/shared/ui/Icon.vue'
import { ICON } from '@/shared/ui/icons'
import Spinner from '@/shared/ui/Spinner.vue'

import { getTailscaleLoginUrl } from '../pairing.api'

/**
 * `state` is `null` while the Root has not answered yet.
 *
 * `https` is only passed on a Root, which its devices reach by HTTPS: `false`
 * means the tailnet has no certificates turned on, so being connected is not
 * enough yet. A machine that joins a Root needs none and leaves it out.
 *
 * `loginLocked` holds the sign-in back while the machine does not have its
 * name yet: the link is asked for under the name it has at that moment.
 */
const props = withDefaults(
  defineProps<{ state: TailscaleState | null; https?: boolean | null; loginLocked?: boolean }>(),
  // Vue turns a boolean prop that is left out into `false`, which here would
  // read as "certificates are off".
  { https: undefined },
)

const ADMIN_MACHINES_URL = 'https://login.tailscale.com/admin/machines'
const ADMIN_DNS_URL = 'https://login.tailscale.com/admin/dns'

const loginUrl = ref<string | null>(null)

// The sign-in link only exists while Tailscale waits for a login, and it can
// take a few seconds to appear after the container starts.
usePolling(async () => {
  loginUrl.value = props.state === 'needs_login' ? await getTailscaleLoginUrl() : null
}, 3000)

const COPY: Record<TailscaleState, { title: string; detail: string }> = {
  connected: {
    title: 'Tailscale está conectado',
    detail: 'Este equipo ya forma parte de tu red privada.',
  },
  needs_login: {
    title: 'Falta iniciar sesión',
    detail:
      'Abre Tailscale, entra con tu cuenta y autoriza este equipo. Esta pantalla se actualiza sola cuando termines.',
  },
  needs_approval: {
    title: 'Falta aprobar este equipo',
    detail: 'Un administrador de tu red de Tailscale debe aprobarlo desde la lista de equipos.',
  },
  starting: {
    title: 'Tailscale está arrancando',
    detail: 'Suele tardar unos segundos.',
  },
  disconnected: {
    title: 'Tailscale está detenido',
    detail: 'Reinicia Cubik para que vuelva a conectarse.',
  },
  unavailable: {
    title: 'No se pudo consultar Tailscale',
    detail: 'Comprueba que Cubik se haya iniciado completo y vuelve a intentarlo.',
  },
}

const HTTPS_COPY = {
  title: 'Falta activar HTTPS en Tailscale',
  detail:
    'Tus dispositivos entran a este Root por HTTPS. Actívalo una vez en los ajustes de Tailscale: DNS, y abajo «HTTPS Certificates». Esta pantalla se actualiza sola.',
}

/** Connected, but the tailnet does not hand out the certificate a Root needs. */
const needsHttps = computed(() => props.state === 'connected' && props.https === false)
const isReady = computed(() => props.state === 'connected' && !needsHttps.value)

const copy = computed(() => {
  if (needsHttps.value) return HTTPS_COPY

  return props.state ? COPY[props.state] : { title: 'Consultando Tailscale', detail: '' }
})
const isWaiting = computed(() => props.state === null || props.state === 'starting')
</script>

<template>
  <div class="flex items-start gap-4 rounded-md bg-surface px-4 py-4">
    <span
      class="flex size-8 shrink-0 items-center justify-center rounded-full"
      :class="isReady ? 'bg-accent text-on-accent' : 'bg-panel text-fg-muted'"
    >
      <Spinner v-if="isWaiting" />
      <Icon v-else :path="isReady ? ICON.check : ICON.alert" />
    </span>

    <div class="flex min-w-0 flex-1 flex-col gap-3" aria-live="polite">
      <div>
        <p class="text-title-sm text-fg">{{ copy.title }}</p>
        <p v-if="copy.detail" class="mt-0.5 text-body-md text-fg-muted">{{ copy.detail }}</p>
      </div>

      <Button v-if="needsHttps" :href="ADMIN_DNS_URL" class="self-start">
        Abrir los ajustes de Tailscale
        <Icon :path="ICON.arrowUpRight" />
      </Button>

      <template v-else-if="state === 'needs_login'">
        <template v-if="loginLocked">
          <Button disabled class="self-start">
            Iniciar sesión en Tailscale
            <Icon :path="ICON.arrowUpRight" />
          </Button>
          <p class="text-body-sm text-fg-subtle">Guarda primero el nombre de este equipo.</p>
        </template>
        <Button v-else-if="loginUrl" :href="loginUrl" class="self-start">
          Iniciar sesión en Tailscale
          <Icon :path="ICON.arrowUpRight" />
        </Button>
        <p v-else class="flex items-center gap-2 text-body-sm text-fg-subtle">
          <Spinner />
          Preparando el enlace de inicio de sesión…
        </p>
      </template>

      <Button
        v-else-if="state === 'needs_approval'"
        variant="outlined"
        :href="ADMIN_MACHINES_URL"
        class="self-start"
      >
        Abrir la lista de equipos
        <Icon :path="ICON.arrowUpRight" />
      </Button>
    </div>
  </div>
</template>
