<script setup lang="ts">
import { TailscaleLink, TailscaleName } from '@/features/pairing'
import { useSystemStore } from '@/features/system'

const system = useSystemStore()
</script>

<template>
  <section>
    <h1 class="mb-2 text-headline-lg">Vincula Tailscale</h1>
    <p class="mb-8 text-body-lg text-fg-muted">
      Tailscale crea una red privada entre tus equipos. Con ella tu celular llega a este Root desde
      cualquier lugar, sin exponerlo a Internet.
    </p>

    <div class="flex flex-col gap-8">
      <!-- First: the machine signs in under the name it has by then. -->
      <TailscaleName :state="system.tailscale" />

      <TailscaleLink :state="system.tailscale" :https="system.tailnetHttps" />
    </div>

    <p class="mt-6 text-body-sm text-fg-subtle">
      ¿Aún no tienes cuenta? Puedes crearla gratis al iniciar sesión. Si prefieres hacerlo después,
      omite este paso: Cubik sigue funcionando en este equipo.
    </p>
  </section>
</template>
