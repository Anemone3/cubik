# Cubik

## Instalación con Docker

Solo necesitas Docker instalado y en marcha:
[Docker Desktop](https://www.docker.com/products/docker-desktop/) en Windows, y
Docker Desktop o [Docker Engine](https://docs.docker.com/engine/install/) en
Linux. No hace falta saber programar ni crear archivos de configuración.

1. Descarga Cubik. Con Git:

   ```sh
   git clone https://github.com/Anemone3/cubik.git
   cd cubik
   ```

   Sin Git: en la página del repositorio, **Code → Download ZIP**, descomprime
   y abre una terminal en esa carpeta.

2. Arranca Cubik. La primera vez tarda uno o dos minutos:

   ```sh
   docker compose up -d
   ```

3. Abre <http://localhost:8080> y sigue el asistente.

### Qué eliges en el asistente

- **Crear un cubículo aquí.** Este equipo será el Root. Cinco pasos:
  bienvenida, nombre y propietario del cubículo, tu primer espacio (la carpeta
  donde se guardan los archivos), vincular Tailscale y enlazar tu celular con un
  código QR.
- **Unirme a un cubículo.** Este equipo se conecta a un Root que ya existe en
  otro lugar. Tres pasos: bienvenida, unirte (vinculas Tailscale y escribes la
  dirección del Root) y tu primer espacio.

### Unir otra computadora a un Root

1. Instala Cubik en esa computadora con los mismos pasos. Antes de arrancar,
   crea un archivo `.env` con un nombre propio para ella en Tailscale. Sin él
   las dos se llamarían `cubik-root`:

   ```sh
   TAILSCALE_HOSTNAME=cubik-pc-ana
   ```

2. En el asistente elige «Unirme a un cubículo» e inicia sesión en Tailscale con
   la misma cuenta que el Root.
3. Escribe la dirección del Root en tu red de Tailscale, por ejemplo
   `http://cubik-root:8080`. Cubik comprueba que esa dirección sea un equipo
   conectado a tu red de Tailscale y que en él haya un Root; si no, no envía
   nada. La computadora aparece entonces en «Dispositivos» del Root.

### Root en un servidor sin pantalla

En un VPS no hay navegador para iniciar sesión en Tailscale. Hay dos caminos:

- Crea un `.env` con una clave de Tailscale de un solo uso y preautorizada,
  `TS_AUTHKEY=tskey-auth-...`, y arranca. Después de conectar, quita la clave:
  la sesión queda guardada.
- O arranca y abre en tu computadora el enlace que muestra
  `docker compose logs tailscale`.

El dashboard del servidor solo escucha en su propio `localhost`. Dentro de tu
red de Tailscale responde en `http://cubik-root:8080`: ábrelo desde un equipo
que tenga Tailscale instalado y completa ahí el asistente. Este recorrido aún no
se ha probado en un VPS real.

### Actualizar

```sh
git pull
docker compose up -d --build
```

Sin Git, descarga el ZIP de nuevo sobre la misma carpeta y ejecuta el segundo
comando. Tus datos viven en volúmenes de Docker y en las carpetas de tus
espacios, así que se conservan.

### Detener y desinstalar

Los espacios son contenedores que crea el Root, no Compose, así que se detienen
aparte. En Linux:

```sh
docker ps -q --filter label=dev.cubik.space=1 | xargs -r docker stop
docker compose down
```

En Windows (PowerShell):

```powershell
docker ps -q --filter label=dev.cubik.space=1 | ForEach-Object { docker stop $_ }
docker compose down
```

El Root vuelve a levantar sus espacios en el siguiente `docker compose up -d`.
Para borrar Cubik del todo, cambia `docker stop` por `docker rm -f`, añade `-a`
a `docker ps` y termina con `docker compose down --volumes`. Las carpetas de tus
espacios y sus archivos se quedan en el disco.

Con `make` hay atajos que hacen lo mismo: `make up`, `make down` y `make clean`.

### Qué se pone en marcha

No hace falta crear `.env`; cópialo desde `.env.example` solo si quieres cambiar
puertos o el nombre del equipo en Tailscale.

| Servicio | Qué hace | Dirección local |
| --- | --- | --- |
| `ui` | Dashboard (Vue + nginx). Reenvía `/api/*` al Root | `http://localhost:8080` |
| `app` | Root: la API de Cubik | `http://localhost:3000` |
| `tailscale` | Red privada. Los otros dos comparten su red | — |
| `docker-proxy` | Único acceso del Root a Docker, limitado a crear Cubik Spaces | — |
| `cubik-space-*` | Un contenedor por espacio. Los crea el Root, no Compose | — |

## Persistencia del Root

La ejecución de producción se realiza con Docker Compose. La identidad del
cubículo (`identity.json`) y SQLite viven dentro de `/var/lib/cubiculo`, montado
desde el volumen nombrado `app-data`. No deben montarse desde una ruta del host
ni copiarse dentro de la imagen.

Esto mantiene la identidad independiente de Windows, macOS o Linux en el host:
Docker administra el filesystem persistente y recrear el contenedor conserva el
mismo Root. `STORAGE_ROOT` (`/storage`) es el espacio de trabajo interno del
Root, para caché y archivos en tránsito, y vive en otro volumen nombrado,
`root-storage`. Los archivos que la gente guarda están en las carpetas de los
espacios, no ahí, así que el Root arranca sin montar nada del equipo.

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

`SetupModule` decide qué es este equipo: un Root con su cubículo, o un miembro
del cubículo de otro Root. Sin autenticación en esta fase:

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /setup/state` | `configuration` (`pending`/`ready`), `role` (`root`, `member` o `null`), nombre del cubículo y del propietario |
| `POST /setup/cubicle` | Lo convierte en Root. Recibe `cubicleName` y `ownerName`. Funciona una sola vez; después responde 409 |
| `POST /setup/join` | Lo convierte en miembro. Recibe `rootUrl` y `deviceName`. Funciona una sola vez |
| `GET /setup/link` | Solo en un miembro: dirección del Root, si Tailscale lo ve conectado y si responde ahora |

El propietario es el primer usuario de `users`. Todavía no tiene credenciales:
es un nombre, no una identidad verificada. El nombre del cubículo se escribe en
`identity.json`; sus identificadores no cambian. El dashboard consulta
`/setup/state` para decidir si muestra el asistente, de modo que la respuesta es
la misma desde cualquier navegador.

Cómo se une un equipo (`POST /setup/join`). La persona solo da la dirección del
Root; lo demás se comprueba contra Tailscale:

1. Este equipo debe tener sesión en Tailscale.
2. La dirección debe ser un equipo de la misma red de Tailscale y estar
   conectado. Se busca en la lista de equipos que da LocalAPI, por IP, por
   nombre MagicDNS o por su primera etiqueta (`cubik-root`). A una dirección que
   no esté en esa lista nunca se le hace una llamada.
3. Se busca la API de Cubik en esa dirección. Sirven tanto la del dashboard
   (`:8080`, bajo `/api`) como la del Root (`:3000`).
4. El Root debe tener su cubículo configurado y no ser otro miembro.
5. El equipo se registra en `POST /devices` del Root y guarda el vínculo en
   `root-link.json`, junto a `identity.json`.

Un miembro conserva su propio `identity.json`: su `serverId` sigue siendo suyo.
Las llamadas al Root salen por el proxy HTTP de `tailscaled`
(`TAILNET_PROXY_URL`) y solo admiten `http://`; Tailscale ya cifra el tráfico
entre los dos equipos. Todavía no hay forma de deshacer la unión desde la API:
se borra `root-link.json` o el volumen de datos.

## Dispositivos

`DevicesModule` es el registro de celulares y computadoras del cubículo. Vive en
el Root. Sin autenticación en esta fase:

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /devices` | Dispositivos con su estado de conexión actual |
| `POST /devices` | Un dispositivo se añade. Recibe `kind` (`phone` o `pc`), `name` y `tailnetAddress` |
| `DELETE /devices/:id` | Lo quita de la lista |

- **Quién es cada dispositivo** se guarda en `devices` y `device_endpoints`,
  con el identificador de nodo de Tailscale. El mismo equipo que vuelve a
  registrarse actualiza su fila; no crea otra.
- **Quién está conectado** no se guarda: se pregunta a Tailscale en cada
  consulta. Sistema operativo, nombre en la red, cuenta y última conexión
  también vienen de Tailscale, no de lo que diga el cliente. Con Tailscale caído
  la lista se sigue viendo y `online` es `null`.
- **`tailnetAddress`** es la dirección del propio dispositivo en la red (su
  `100.x` o su nombre MagicDNS). Solo sirve para saber cuál de los equipos de la
  red está pidiendo entrar; si no está en la red, se rechaza.

Límite conocido: `tailscaled` corre en modo userspace y entrega al Root las
conexiones entrantes como si vinieran de `127.0.0.1`, así que el Root no puede
comprobar con WhoIs quién llama. Hoy cualquier equipo de la red de Tailscale
puede registrar a otro equipo de esa misma red. Quitar un dispositivo tampoco le
corta el acceso: sigue en la red y puede registrarse de nuevo.

## Cubik Space

Un Cubik Space es una carpeta del equipo donde Cubik guarda archivos. Cada
espacio corre en su propio contenedor, que es el único con acceso a esa carpeta;
el Root y la UI no montan carpetas del usuario. El usuario lo crea desde el
dashboard y ve el registro de la creación en vivo.

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /spaces/options` | Sistema operativo del equipo, si se pueden crear espacios, carpeta sugerida y raíces permitidas |
| `GET /spaces` | Espacios con su estado (`starting`, `ready`, `stopped`, `failed`) y uso de disco |
| `POST /spaces` | Crea el contenedor. Recibe nombre, carpeta, tipos de archivo, límites y `createFolder` para crear la carpeta si falta |
| `PUT /spaces/:id` | Cambia nombre, tipos de archivo y límites. La carpeta no se puede cambiar |
| `GET /spaces/:id/logs` | Registro del espacio en texto plano, en vivo |
| `DELETE /spaces/:id` | Quita el contenedor. La carpeta y sus archivos no se tocan |

Cómo funciona:

- **Un contenedor por espacio.** Usa la misma imagen del Root con otro comando
  (`node dist/space/main.js`), así que no hay una segunda imagen que construir.
  Arranca como root solo para leer quién es el dueño de la carpeta y cambia a ese
  usuario: los archivos quedan a nombre de la persona, no de root.
- **La configuración viaja en el contenedor**, en etiquetas. No hay una copia en
  SQLite que pueda desalinearse de lo que Docker tiene en marcha. Falta
  relacionar cada espacio con `storage_locations` cuando existan los archivos.
- **Editar un espacio reemplaza su contenedor.** Docker no permite cambiar las
  etiquetas de un contenedor, así que `PUT /spaces/:id` lo crea de nuevo con la
  misma carpeta y el mismo secreto. El espacio se reinicia alrededor de un
  segundo. Si la creación falla, se restaura el contenedor anterior. La carpeta
  y sus archivos no se tocan, aunque queden por encima de un límite nuevo.
- **Estrategia por sistema operativo.** El contenedor siempre ve Linux, así que
  quien arranca Cubik indica el sistema real en `CUBIK_HOST_OS`. `make up` lo
  detecta; sin make, el Root reconoce Windows por la variable `OS` del equipo.
  Se recomienda una carpeta vacía, porque Cubik no importa ni sincroniza su
  contenido. macOS aún no tiene estrategia y la UI lo indica.
  - **Linux:** una carpeta con ruta absoluta. Docker monta esa misma ruta.
  - **Windows:** una carpeta escrita como `C:\Users\Ana\Cubik`. Docker Desktop
    expone los discos dentro de `SPACE_WINDOWS_DISKS_ROOT` (con WSL 2,
    `/run/desktop/mnt/host`), así que se monta
    `/run/desktop/mnt/host/c/Users/Ana/Cubik`. La traducción está probada
    simulando esa carpeta en Linux; falta probarla en un Windows real.
- **Carpetas permitidas.** Docker solo monta dentro de `SPACE_ALLOWED_ROOTS`
  (por defecto `/home`, `/mnt`, `/media`, `/run/media` y los discos de
  Windows). Nunca un home o un perfil completo, un disco entero ni carpetas
  ocultas; en Windows tampoco las del sistema (`Windows`, `Program Files`,
  `ProgramData`) ni `AppData`.
- **Crear la carpeta.** Si no existe, `POST /spaces` responde `folder_missing`
  y la UI ofrece crearla; se repite la llamada con `createFolder: true`. Docker
  la crearía a nombre de root, así que la crea un contenedor de un solo uso
  (`node dist/space/create-folder.js`) que monta la carpeta existente más
  cercana, cambia a su dueño y sale.
- **Límites.** Tipos de archivo, espacio máximo, cantidad de archivos y tamaño
  por archivo se guardan al crear el espacio. Se aplicarán al subir archivos,
  que todavía no existe.

Control de Docker: crear contenedores exige acceso a Docker, que equivale a
administrar el equipo. El Root no recibe el socket; habla con `docker-proxy`,
que solo deja pasar las llamadas que necesita un espacio, sobre contenedores
llamados `cubik-space-*`, y rechaza montar carpetas fuera de las permitidas.
Queda un riesgo conocido: el proxy no impide crear un contenedor privilegiado
sin montajes, y la API todavía no pide autenticación. Hasta que exista la cuenta
del propietario, no publiques el puerto del Root fuera de `127.0.0.1` y de tu
red de Tailscale.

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
