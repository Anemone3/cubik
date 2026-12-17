# Cubik UI

Dashboard de Cubik: Vue 3, Vite, Pinia, Vue Router y Tailwind CSS 4.

## Desarrollo

```sh
pnpm install
pnpm dev          # http://localhost:5173, reenvía /api al Root en 127.0.0.1:3000
pnpm type-check
pnpm build
pnpm format
```

`CUBIK_API_URL` cambia el Root al que apunta el servidor de desarrollo. En
Docker ese papel lo cumple `nginx.conf`.

## Estructura

Organizada por feature, no por tipo de archivo: lo que cambia junto vive junto.

```
src/
├── main.ts
├── assets/
│   ├── main.css            único CSS: tokens de color, temas, formas y tipografía
│   └── icons/
├── app/                    arranque y armazón; solo compone
│   ├── App.vue
│   ├── router.ts           une las rutas de cada feature + guarda de onboarding
│   ├── route-meta.d.ts
│   └── shell/              AppShell, sidebar (NavigationRail), submenú, ajustes
├── shared/                 sin lógica de negocio; cualquiera puede importarlo
│   ├── ui/                 design system: Button, Chip, Modal, TextField, Icon…
│   ├── composables/        useLive, useEvent (canal en vivo) y usePolling
│   └── lib/                http, resource, storage, sectionRoutes
└── features/               una carpeta por dominio
    ├── appearance/         paleta, modo claro/oscuro y estilo del sidebar
    ├── system/             estado del Root: API, store y checklist
    ├── setup/              qué es este equipo (Root o miembro) y su vínculo con el Root
    ├── spaces/             Cubik Spaces: crear, listar, registro en vivo
    ├── devices/            celulares y computadoras del cubículo y quién está conectado
    ├── pairing/            Tailscale y QR de enlace
    ├── onboarding/         asistente inicial (rutas, vistas, composable)
    ├── home/               pantalla de inicio
    ├── cloud/              respaldo cifrado de los espacios de este equipo en Google Drive:
    │                       conexión, clave de recuperación, respaldos y programación
    └── files/              archivos y espacios: modelos, pantalla Archivos (con datos de ejemplo
                            hasta que el backend liste archivos) y sus componentes
```

Dentro de un feature: `*.api.ts` (endpoints y tipos), `*.store.ts` (estado
compartido), `use*.ts` (estado y acciones de una pantalla), `components/`,
`views/*.view.vue` (una por ruta) y `*.routes.ts`. Un feature pequeño no necesita
todas las carpetas.

## Reglas

1. **Las dependencias apuntan hacia abajo:** `app → features → shared`. `shared`
   no importa de `features`, y `features` no importa de `app`.
2. **Un feature no entra en las tripas de otro.** Importa desde su `index.ts`
   (`@/features/system`), nunca desde un archivo interno.
3. **Lo que usa un solo feature vive en ese feature.** Cuando lo necesita un
   segundo, sube a `shared/` — y solo si no conoce el negocio.
4. **Sin colores ni tamaños sueltos.** Los componentes usan los tokens de
   `main.css` (`bg-panel`, `text-fg-muted`, `text-title-md`, `rounded-xl`). Un
   color crudo de Tailwind no cambia con el tema.
5. **Sin archivos `.css` nuevos.** Todo el estilo va en clases de Tailwind.

## Datos en vivo

La UI no pregunta con un temporizador. Mantiene un WebSocket con el backend
(`shared/lib/events.ts`, en `/api/events`) y por él llegan dos cosas:

- **Estados de conexión** (`system.status`, `root.link`), con su valor. Se
  muestran tal como llegan: `useEvent('system.status', system.applyStatus)`.
- **Avisos de cambio** (`spaces.changed`, `devices.changed`…), sin datos. La
  pantalla vuelve a leer por HTTP: `useLive(store.load, ['spaces.changed'])`.

`useLive` lee al montar, con cada aviso y al recuperar el canal. Si el canal se
cae, pregunta cada pocos segundos hasta que vuelva. Lo que cambia algo (crear,
editar, quitar) sigue siendo una llamada HTTP. `usePolling` queda para lo que
no tiene evento, como esperar el enlace de inicio de sesión de Tailscale.

## Añadir una sección al sidebar

1. Crea `features/<nombre>/` con su vista y su `<nombre>.routes.ts`, envuelto en
   `sectionRoutes()` para que `meta.sectionId` sea obligatorio.
2. Añade las rutas en `app/router.ts`.
3. Añade la sección en `app/shell/navigation.ts`. El sidebar se arma solo.

## Temas

`data-mode` (`light`/`dark`) define los neutros y `data-theme` el color de
acento; ambos se aplican en `<html>` desde `features/appearance`. Las
preferencias se guardan en `localStorage` con el prefijo `cubik:`.

## Asistente inicial

El asistente aparece mientras el Root responda `configuration: pending` en
`/setup/state`; no depende del navegador. Arrancar el Root no es un paso: la
pantalla espera y solo muestra las comprobaciones si alguna falla. En la
bienvenida se elige el rol y cada uno tiene su recorrido
(`features/onboarding/onboarding.ts`):

- **Root:** bienvenida, tu cubículo, primer espacio, Tailscale y enlace del
  celular.
- **Miembro:** bienvenida y unirse a un Root. No crea un espacio en el
  asistente: ve los del Root en Inicio y en Espacios, y allí crea los suyos.

Una sección del sidebar con `rootOnly` no se muestra en un miembro
(Dispositivos: la lista la lleva el Root).
