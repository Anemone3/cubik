<script setup lang="ts">
import { PairingQr } from '@/features/pairing'
</script>

<template>
  <section>
    <h1 class="mb-2 text-headline-lg">Enlaza tu celular</h1>
    <p class="mb-8 text-body-lg text-fg-muted">
      Abre la app de Cubik en tu celular y escanea este código. El celular debe estar conectado a la
      misma red de Tailscale.
    </p>

    <PairingQr />
  </section>
</template>
