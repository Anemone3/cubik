# Cubik

## Inicio rápido

Solo necesitas [Docker Desktop](https://www.docker.com/products/docker-desktop/)
instalado y abierto. En la carpeta de Cubik:

```sh
docker compose up -d
```

Luego abre <http://localhost:8080>. La primera vez Cubik te guía en cuatro pasos:
bienvenida, nombre y propietario del cubículo, vincular Tailscale y enlazar tu
celular con un código QR. Tus archivos quedan en la carpeta `storage`.

Para detenerlo: `docker compose down`. No hace falta crear `.env`; cópialo desde
`.env.example` solo si quieres cambiar puertos o la carpeta de archivos.

| Servicio | Qué hace | Dirección local |
| --- | --- | --- |
| `ui` | Dashboard (Vue + nginx). Reenvía `/api/*` al Root | `http://localhost:8080` |
| `app` | Root: la API de Cubik | `http://localhost:3000` |
| `tailscale` | Red privada. Los otros dos comparten su red | — |
| `storage-init` | Se ejecuta una vez: deja `storage` escribible para el Root | — |

## Persistencia del Root

La ejecución de producción se realiza con Docker Compose. La identidad del
cubículo (`identity.json`) y SQLite viven dentro de `/var/lib/cubiculo`, montado
desde el volumen nombrado `app-data`. No deben montarse desde una ruta del host
ni copiarse dentro de la imagen.

Esto mantiene la identidad independiente de Windows, macOS o Linux en el host:
Docker administra el filesystem persistente y recrear el contenedor conserva el
mismo Root. `STORAGE_ROOT` se mantiene separado porque contiene los archivos
aportados al cubículo.

## Estado del sistema

`SystemModule` expone respuestas sin caché y sin rutas, variables de entorno,
sockets ni credenciales:

| Endpoint | Responsabilidad | Clasificación en esta fase |
| --- | --- | --- |
| `GET /system/health` | Liveness ligero usado por Docker | Pública mínima |
| `GET /system/readiness` | Directorios, SQLite, migraciones e identidad | Pública mínima para orquestación y setup |
| `GET /system/status` | Estados operativos independientes | Setup local; futuro acceso del propietario |
| `GET /system/info` | Identidad pública del Root y versión del runtime | Setup local; futuro acceso del propietario |
| `GET /system/resources` | CPU del proceso y recursos visibles al contenedor | Setup local; futuro acceso del propietario |

`configuration` informa `pending` o `ready` según `SetupModule`: un cubículo está
configurado cuando tiene propietario. El estado no se guarda aparte; se deriva de
la tabla `users`, así que no puede desalinearse de los datos. Hasta que exista la
autenticación del propietario, `connectivity` se informa como `unknown`; no se
infieren ni se persisten estados ficticios. El puerto publicado por Compose queda
ligado a `127.0.0.1` por defecto. La autorización futura debe restringir
`status`, `info` y `resources` y verificar la identidad en el servidor, sin
confiar directamente en cabeceras proporcionadas por Tailscale.

## Configuración inicial

`SetupModule` nombra el cubículo y crea a su propietario. Sin autenticación en
esta fase:

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /setup/state` | `configuration` (`pending`/`ready`), nombre del cubículo y del propietario |
| `POST /setup/cubicle` | Recibe `cubicleName` y `ownerName`. Funciona una sola vez; después responde 409 |

El propietario es el primer usuario de `users`. Todavía no tiene credenciales:
es un nombre, no una identidad verificada. El nombre del cubículo se escribe en
`identity.json`; sus identificadores no cambian. El dashboard consulta
`/setup/state` para decidir si muestra el asistente, de modo que la respuesta es
la misma desde cualquier navegador.

## Red privada de Tailscale

Tailscale es la interfaz de red privada del Root: permite que el dashboard, los
agentes y los futuros dispositivos alcancen Cubik sin publicar su API en
Internet. Cada participante conserva su propia identidad de nodo y las reglas
del tailnet deciden quién puede conectar al puerto de Cubik. La autenticación y
autorización de la aplicación seguirán siendo responsabilidad de Cubik.

El sidecar utiliza la imagen oficial, red userspace sin privilegios, el volumen
`tailscale-state` para conservar su identidad y el socket LocalAPI compartido
para que `SystemModule` consulte su estado. El contenedor puede estar vivo antes
de estar autenticado; por eso Tailscale desconectado nunca bloquea el setup
local ni el arranque del Root.

Compose ejecuta `tailscaled` directamente en lugar del arranque por defecto de la
imagen (`containerboot`). Ese arranque termina si nadie inicia sesión en 60
segundos; cada salida reinicia el contenedor, cambia la URL de login y deja sin
red a `app` y `ui`, que comparten su namespace.

Para el primer ingreso hay tres opciones:

1. Abrir el dashboard y seguir el paso «Vincula Tailscale», que muestra el
   enlace de inicio de sesión.
2. Abrir la URL mostrada por `docker compose logs tailscale`.
3. Definir temporalmente `TS_AUTHKEY` con una clave de un solo uso,
   preautorizada y no efímera, y arrancar Compose. Después de conectar, retirar
   la clave: el volumen persistente conserva la sesión.

`GET /system/status` informa `connected`, `needs_login`, `needs_approval`,
`starting`, `disconnected` o `unavailable`. No devuelve la URL de login, claves,
direcciones privadas ni el nombre del tailnet.

`PairingModule` expone el enlace con Tailscale y con los dispositivos, también
sin autenticación en esta fase:

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /setup/tailscale/login` | URL de login de Tailscale mientras falta iniciar sesión; `null` en otro caso |
| `GET /setup/connection` | Datos de enlace (identidad y `baseUrl`). 503 sin Tailscale conectado |
| `GET /setup/qr.png` | Los mismos datos como QR, generado en cada petición |

La URL de login permite unir este Root a la cuenta de Tailscale de quien la
abra. Solo existe antes de conectar, cuando el Root aún no es alcanzable por el
tailnet, y el puerto local queda ligado a `127.0.0.1`; no publiques ese puerto
en la red local antes de terminar el setup. La futura identificación de cada
cliente debe consultar LocalAPI/WhoIs usando la conexión real; no debe confiar
en cabeceras HTTP que un cliente pueda falsificar.
