# Cubik

Cubik convierte tus computadoras en tu propia nube. Cada una aporta una carpeta
de su disco (un espacio), y un equipo siempre encendido, el Root, guarda el
índice de todos los archivos, sus miniaturas y una caché, para que se vean
aunque su computadora esté apagada. Los equipos se alcanzan por tu red privada
de Tailscale: nada queda expuesto a Internet.

## Estado del proyecto

Lo que ya existe, en el orden en que viaja un archivo:

| Pieza | Qué hace | Sección |
| --- | --- | --- |
| Asistente y cubículo | Crear un Root o unir un equipo a uno, por Tailscale | «Configuración inicial» |
| Espacios | Una carpeta por contenedor, con tipos y límites. El Root ve también, sin poder editarlos, los de las otras computadoras | «Cubik Space» |
| Subida | tus, por partes y reanudable, al buzón del Root, desde el dashboard de cualquier equipo | «Subida de archivos» |
| Entrega | Del buzón al espacio de destino, con cola, reintentos y acuse | «Entrega de archivos» |
| Índice | Catálogo de todos los espacios en el Root y listado real | «Índice y listado de archivos» |
| Lectura | Por rangos, con caché de bloques en el Root | «Lectura de archivos y caché de bloques» |
| Miniaturas | WebP de 256 y 1280 px, generadas al pedirlas | «Miniaturas y vistas previas» |
| Respaldo | restic y rclone por equipo, cifrado, a Google Drive | «Respaldo en la nube» |

Tres cosas que conviene saber antes de usarlo:

- **No hay login.** La API acepta al propio equipo y a los dispositivos del
  cubículo identificados por Tailscale. No lo publiques fuera de `127.0.0.1` y
  de tu red de Tailscale.
- **El dashboard sube archivos y muestra sus entregas, y poco más.** Todavía
  no borra, mueve ni comparte archivos.
- **El movimiento de archivos está probado con tests de servicio**, no entre
  dos computadoras reales ni en un navegador.

Lo que falta, completo y ordenado, está en [`TODO.md`](TODO.md). El plan por
fases del movimiento de archivos está en
[`docs/file-movement.md`](docs/file-movement.md).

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
  otro lugar. Dos pasos: bienvenida y unirte (vinculas Tailscale y escribes el
  nombre del Root en esa red). Al terminar ves los espacios del Root. Aquí no
  se crea ninguno: si quieres que este equipo aporte una carpeta, la creas
  después en «Espacios».

Un Root necesita además **HTTPS activado en tu red de Tailscale**, porque los
demás equipos entran a él por `https://`. Se activa una sola vez en la
[consola de Tailscale](https://login.tailscale.com/admin/dns): en DNS, con
MagicDNS encendido, pulsa «Enable HTTPS» en «HTTPS Certificates». Si falta, el
paso de Tailscale del asistente lo avisa y espera. El nombre del equipo queda
entonces en los registros públicos de certificados; su contenido no.

### Unir otra computadora a un Root

1. Instala Cubik en esa computadora con los mismos pasos. No hace falta ningún
   archivo `.env`.
2. En el asistente elige «Unirme a un cubículo» y ponle nombre al equipo, por
   ejemplo «Laptop de Ana». Con ese nombre aparece en Tailscale
   (`laptop-de-ana`) y en la lista de dispositivos del Root. El botón de inicio
   de sesión de Tailscale se habilita al guardar el nombre: sin uno propio se
   llamaría `cubik-root`, igual que el Root, y Tailscale le añadiría un número.
3. Inicia sesión en Tailscale con la misma cuenta que el Root.
4. Escribe el nombre del Root en tu red de Tailscale, por ejemplo `cubik-root`.
   También sirve su dirección completa (`https://cubik-root.tu-red.ts.net`).
   Cubik comprueba que ese nombre sea un equipo conectado a tu red de Tailscale
   y que en él haya un Root; si no, no envía nada. La computadora aparece
   entonces en «Dispositivos» del Root.

El nombre del equipo solo se cambia desde el propio equipo, en
`http://localhost:8080`. En un Root también se elige en el asistente, en el paso
de Tailscale. Cambiarlo después de conectar cambia la dirección `https://` del
equipo: los que ya se unieron a ese Root tendrían que unirse otra vez.

### Root en un servidor sin pantalla

En un VPS no hay navegador para iniciar sesión en Tailscale. Hay dos caminos:

- Crea un `.env` con una clave de Tailscale de un solo uso y preautorizada,
  `TS_AUTHKEY=tskey-auth-...`, y arranca. Después de conectar, quita la clave:
  la sesión queda guardada.
- O arranca y abre en tu computadora el enlace que muestra
  `docker compose logs tailscale`.

El dashboard del servidor solo escucha en su propio `localhost`. Dentro de tu
red de Tailscale responde en `https://cubik-root.tu-red.ts.net`, la dirección
que muestra `docker compose logs tailscale` una vez conectado: ábrela desde un
equipo que tenga Tailscale instalado y completa ahí el asistente. Requiere HTTPS
activado en tu red de Tailscale. La primera visita puede tardar medio minuto,
mientras se emite el certificado. Este recorrido aún no se ha probado en un VPS
real.

### Actualizar

```sh
git pull
docker compose up -d --build
```

Sin Git, descarga el ZIP de nuevo sobre la misma carpeta y ejecuta el segundo
comando. Tus datos viven en volúmenes de Docker y en las carpetas de tus
espacios, así que se conservan.

Al arrancar, el Root rehace el contenedor de cada espacio cuyo agente es de
otra versión (ver «Cubik Space»), así que no hace falta recrearlos a mano. Cada
uno se reinicia alrededor de un segundo; su carpeta, su configuración y su
secreto no cambian.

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

No hace falta crear `.env`. Lo que una persona cambia normalmente está en el
dashboard, en **Ajustes**: el nombre de este equipo en Tailscale, el nombre del
cubículo y de su propietario, y cuánto detalle se escribe en el registro. Ahí
también se ven las carpetas permitidas para los espacios.

En `.env` queda solo lo que hay que saber antes de que exista el dashboard, o
lo que el dashboard no debe poder cambiar. Cópialo desde `.env.example` para:

- **Cambiar los puertos** de este equipo (`LOCAL_UI_PORT`, `LOCAL_HTTP_PORT`).
- **Un servidor sin pantalla**, que entra a Tailscale antes de que alguien abra
  el dashboard: `TS_AUTHKEY` y, si quieres, `TAILSCALE_HOSTNAME`. El nombre
  elegido en el dashboard manda sobre ese.
- **Las carpetas permitidas** para los espacios (`SPACE_ALLOWED_ROOTS`). Es el
  límite de lo que Cubik alcanza en el equipo, así que Cubik no puede ampliarlo
  por sí mismo.

Tres variables ya no están en el ejemplo, pero siguen funcionando si alguien
las pone: `LOG_LEVEL` (vale hasta que se elija un nivel en Ajustes),
`TAILSCALE_TIMEOUT_MS` y `CUBIK_HOST_OS`. Las horas del registro están en UTC.

| Servicio | Qué hace | Dirección |
| --- | --- | --- |
| `ui` | Dashboard (Vue + nginx). Reenvía `/api/*` al Root | `http://localhost:8080` en este equipo |
| `app` | Root: la API de Cubik | `http://localhost:3000` en este equipo |
| `tailscale` | Red privada. Publica el dashboard con Tailscale Serve | `https://<equipo>.<tu-red>.ts.net` desde tu red de Tailscale |
| `docker-proxy` | Único acceso del Root a Docker, limitado a crear Cubik Spaces | — |
| `cubik-space-*` | Un contenedor por espacio. Los crea el Root, no Compose | — |

Desde tu red de Tailscale solo existe la dirección `https://`. Los puertos 8080
y 3000 no responden ahí: son de este equipo. La API queda bajo `/api` de esa
misma dirección.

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
| `GET /system/caller` | Cómo ve el Root a quien pregunta: `{"via":"local"}` o `{"via":"tailnet","address","login"}` | Pública mínima |

`configuration` informa `pending` o `ready` según `SetupModule`: un cubículo está
configurado cuando tiene propietario. El estado no se guarda aparte; se deriva de
la tabla `users`, así que no puede desalinearse de los datos. Hasta que exista la
autenticación del propietario, `connectivity` se informa como `unknown`; no se
infieren ni se persisten estados ficticios. `status` añade `tailnetHttps`: si la
red de Tailscale emite certificados, que es lo que necesita un Root para
publicarse (`null` sin conexión). El puerto publicado por Compose queda ligado a
`127.0.0.1` por defecto. La autorización futura debe restringir `status`, `info`
y `resources` apoyándose en `CallerService`, que es el único lugar que decide
cuándo se puede creer en las cabeceras de Tailscale (ver «Red privada de
Tailscale»).

## Eventos en vivo

El dashboard mantiene un WebSocket con el backend de su propio equipo, en
`/events` (`/api/events` a través de nginx). Por él solo se escucha: lo que
cambia algo sigue siendo una llamada HTTP. Llegan dos clases de evento, en JSON:

| Evento | Qué trae |
| --- | --- |
| `system.status` | Estado de conexión de Tailscale: `data.tailscale` y `data.tailnetHttps` |
| `root.link` | Solo en un miembro: el vínculo con su Root, igual que `GET /setup/link` |
| `system.changed`, `setup.changed`, `spaces.changed`, `root-spaces.changed`, `devices.changed`, `files.changed`, `deliveries.changed` | Nada. Avisa de que eso cambió; quien lo muestra lo vuelve a leer por HTTP |

Los estados viajan con su valor y se envían al conectar y cada vez que cambian.
Los avisos no llevan datos a propósito: el dato se lee por REST, que es la única
forma de leerlo.

Cómo funciona:

- **Un vigilante por equipo** (`EventsWatcher`). Tailscale, Docker y el Root de
  un miembro no avisan de nada, así que alguien tiene que mirar. Mira una vez
  para todos los navegadores, solo mientras haya alguno conectado, y habla solo
  cuando algo cambia. Lo propio se revisa cada 3 s y lo que depende del Root
  cada 5 s, por separado: un Root apagado tarda segundos en dar error.
- **Solo la propia página escucha.** Un navegador deja que cualquier web abra
  un WebSocket contra `localhost`, así que la conexión se cierra (código 1008)
  si su `Origin` no es el mismo equipo al que llama. Un cliente que no es un
  navegador no envía `Origin` y entra, como en el resto de la API.
- **Latido cada 25 s**, para que nginx no cierre una conexión callada y para
  soltar a un navegador que se fue sin avisar.
- **Lo que el miembro muestra del Root se sigue preguntando por HTTP.** El
  vigilante del miembro pregunta al Root, así que un cambio en el Root tarda
  hasta 5 s en verse en el miembro. El canal de control entre los dos (ver
  «Entrega de archivos») por ahora solo lleva archivos.

## Subida de archivos

Un archivo llega primero al Root, entero y verificado, y desde su buzón se
entrega al espacio de destino, que puede ser del Root o de otra computadora del
cubículo (ver «Entrega de archivos»). La subida usa el protocolo
[tus](https://tus.io): va por partes y, si se corta, sigue desde donde quedó.
Solo un Root recibe archivos.

| Endpoint | Responsabilidad |
| --- | --- |
| `POST /uploads` | Crea la subida. Exige `Upload-Length` y, en `Upload-Metadata`, `spaceId` y `filename`; `sha256` es opcional. `spaceId` es un espacio del Root o de otra computadora del cubículo. Responde `Location: uploads/<id>`, relativa a esta ruta |
| `HEAD /uploads/:id` | Hasta qué byte llegó (`Upload-Offset`). Después de completarse sigue respondiendo el tamaño en `Upload-Offset` y `Upload-Length`, además de `X-Cubik-Sha256` y `X-Cubik-Transfer`, para confirmar un último `PATCH` cuya respuesta se perdió. Si llega mientras el archivo todavía pasa al buzón, espera a que termine |
| `PATCH /uploads/:id` | Envía una parte desde `Upload-Offset`, con `Content-Type: application/offset+octet-stream`. Al llegar el último byte responde `X-Cubik-Sha256` y `X-Cubik-Transfer` |
| `DELETE /uploads/:id` | Abandona la subida y libera el espacio que tenía reservado |

Cómo funciona:

- **Se decide antes del primer byte.** Al crear la subida el Root comprueba el
  espacio de destino: que exista, el tamaño máximo por archivo, los tipos que
  admite, su cuota y el espacio libre en su disco y en el del Root. Si no cabe,
  no se escribe nada. Los errores llevan `code`: `file_too_large` (413),
  `kind_not_allowed` (415), `quota_exceeded` y `no_space` (507),
  `space_not_found` (404), `space_ambiguous` (409, dos computadoras tienen
  un espacio con ese id), `filename_invalid`, `space_required`,
  `length_required` y `checksum_invalid` (400).
- **Un espacio de otra computadora** se comprueba con lo que esa computadora
  dijo de él la última vez que se conectó (nombre, tipos, límites y espacio
  libre). Si está apagada, la subida se acepta igual y el archivo la espera en
  el buzón. Una computadora quitada de «Dispositivos» ya no es destino.
- **El espacio se reserva en el mismo paso** (`storage_reservations`), dentro
  de una transacción, así que dos subidas simultáneas no pueden quedarse las
  dos con el último hueco. La reserva se libera al abandonar la subida y se
  mantiene mientras el archivo espera en el buzón.
- **Al completarse** se calcula el SHA-256. Si la subida anunció uno distinto
  se rechaza con `checksum_mismatch` (460) y se borra. Si coincide, el archivo
  pasa de `STORAGE_ROOT/uploads` a `STORAGE_ROOT/mailbox` forzando la escritura
  a disco y renombrando, para que nunca quede a medias. La subida queda en
  `upload_sessions`, el envío en `transfers` y, en el mismo paso, su entrega en
  `jobs`.
- **El nombre nunca es una ruta.** En disco los archivos se llaman con claves
  que genera el Root. El nombre enviado se guarda como dato y se rechaza si
  tiene separadores, `..`, caracteres de control o más de 255 caracteres.
- **Quién sube.** Todavía no hay login: desde el propio equipo, el remitente
  es el Root; desde la red privada, tiene que ser un dispositivo del cubículo,
  identificado por Tailscale (`device_not_registered`, 403). Una subida solo la
  continúa, consulta o abandona quien la empezó (`not_your_upload`, 403).
- **Subidas abandonadas.** Cada hora se cancelan las que llevan 48 horas sin
  completarse: se borran sus partes y se libera su reserva.

Límites:

- **La cuota cuenta todo lo comprometido.** Suma los bytes que el índice ya ve
  en el espacio, las reservas de subidas activas y lo que espera en el buzón.
  La cantidad máxima de archivos de un espacio se guarda, pero aún no se
  aplica.
- El `spaceId` de cualquier espacio del cubículo, propio o de otra computadora,
  sale de `GET /files/storages`.

### Subir desde el dashboard

El botón «Subir» de la pantalla Archivos abre un panel: se elige el espacio de
destino entre los que están listos, se añaden uno o varios archivos (con el
selector o arrastrándolos) y cada uno muestra su progreso, con «Cancelar» y
«Reintentar». Usa `tus-js-client` en partes de 8 MiB. Si el Root rechaza la
subida, el panel dice el motivo (cuota, tamaño, tipo, espacio que ya no
existe).

- **En un miembro, la subida pasa por su Root.** El navegador habla solo con
  la API de su propio equipo. Esa API releva cada petición tus al Root por
  Tailscale, sin acumular la parte en memoria, y el Root reconoce al equipo
  por su dirección, como en el resto del cubículo. Solo se releva lo que llega
  desde el propio equipo (`local_only`, 403). Si el Root no responde, el
  miembro contesta 503 con `root_unreachable` y la subida se puede reintentar.
- **Lo que el navegador recuerda es un archivo camino de un espacio.** Una
  subida cortada sigue desde donde quedó si se reintenta hacia el mismo
  espacio. Hacia otro espacio empieza de nuevo.
- **«En el buzón» no es «en el espacio».** El panel termina cuando el Root
  tiene el archivo. La entrega va después, y el archivo aparece en la lista
  cuando el espacio lo confirma.

Límites del panel:

- No elige solo el espacio con más sitio y no pausa. Si se cierra la pestaña
  hay que volver a elegir el archivo; hacia el mismo espacio sigue desde donde
  quedó.
- **Tiempo tras nginx.** Los 600 s configurados para permitir el hash de una
  subida grande se aplican por ahora a toda la API que pasa por nginx, no solo
  a `/uploads`.
- **Cancelar al terminar.** Si el archivo ya llegó entero al buzón, cancelar
  responde `upload_completed`: la subida se muestra completa y el archivo se
  descarta desde «Entregas».
- **Archivos muy grandes a través de un miembro.** Al llegar el último byte el
  Root todavía calcula el SHA-256 del archivo entero antes de responder. El
  relevo y nginx esperan hasta 10 minutos después de enviar el cuerpo; si la
  respuesta aun así se pierde, `HEAD` confirma la sesión ya completa y evita
  subir o entregar el archivo dos veces. Falta medir en un equipo real cuánto
  tarda el hash en los discos y tamaños que se usarán.

## Entrega de archivos

Desde el buzón, cada archivo va a la carpeta de su espacio. Con la computadora
de destino encendida o apagada el camino es el mismo: el archivo espera en el
buzón hasta que se puede entregar, y la entrega se reanuda si se corta.

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /deliveries` | Los últimos 100 archivos que pasaron por el buzón, con nombre de espacio y equipo destino, conexión, estado (`pending`, `delivering`, `delivered`, `failed`), intentos, próximo intento y último error (`code`) |
| `POST /deliveries/:transferId/retry` | Vuelve a poner en cola una entrega `failed`, desde cero y de inmediato. Si ya no está su archivo en el buzón responde `mailbox_missing` |
| `DELETE /deliveries/:transferId` | Descarta una entrega `pending` o `failed`, libera su reserva y borra el buzón. Pide al destino conectado que borre su parcial. `delivery_in_progress` si se está entregando |
| `GET /deliveries/:transferId/content` | El archivo del buzón, solo para la computadora a la que va (si no, `transfer_not_found`, 404; por la red privada sin ser del cubículo o desde el propio equipo, `device_not_registered`, 403). Acepta `Range: bytes=<inicio>-`, responde 206 y `X-Cubik-Sha256`. `range_invalid` (416) y, ya entregado, `transfer_not_pending` (410) |
| `WS /control` | El canal de control que abre cada computadora miembro. Ver abajo |

Cómo funciona:

- **Un trabajo por archivo** (`jobs`), creado en el mismo paso en que el
  archivo queda en el buzón. Si el Root se apaga, al arrancar retoma los
  trabajos, crea los que falten (por ejemplo para lo que quedó en el buzón antes
  de que existiera la entrega) y borra del buzón lo que ya no espera nadie.
- **A un espacio del Root** el Root lo entrega directo, hablando con el agente
  del espacio por la red de Docker.
- **A un espacio de otra computadora** el Root le avisa por su canal de control
  (`file.available`). La computadora baja el archivo del Root por HTTP con
  `Range`, a través de Tailscale, se lo pasa al agente de su espacio y responde
  `file.stored` o `file.failed`. Ninguna de las dos necesita puertos abiertos:
  el canal lo abre la computadora.
- **La escritura la hace el agente del espacio**, el único que ve la carpeta.
  Escribe en `.cubik-incoming/<transferId>.part` dentro del espacio, fuerza la
  escritura a disco después de cada tramo, comprueba el SHA-256 del archivo
  entero contra el del Root, y le da su nombre sin reemplazar nada. Si el
  hash no coincide, borra lo recibido y la entrega vuelve a empezar.
- **Lo que queda a medias se limpia.** Cuando el Root renuncia a un archivo
  (`failed`), le pide al agente que borre lo recibido: a un espacio del Root
  directamente, y a otra computadora con la respuesta a su `file.failed`. Si
  ese aviso no llega (la computadora estaba apagada, o el intento venció sin
  respuesta), el agente borra al arrancar y cada hora los `.part` que nadie
  tocó en 7 días. Una entrega que solo esperaba vuelve entonces a empezar
  desde cero, sin pérdida: el Root conserva el archivo hasta el acuse.
- **Reanudable.** El agente dice hasta qué byte tiene, y solo se baja el resto.
  Dentro de un intento se reanuda hasta tres veces; después lo intenta el
  Root de nuevo.
- **Repetible sin daño.** Cada entrega se reconoce por su id y su hash. Si el
  archivo ya está en el espacio, con ese nombre o uno numerado, y tiene el mismo
  hash, se responde `file.stored` sin bajar nada. Si el nombre lo tiene otro
  archivo o un enlace simbólico de la persona, se guarda como
  `Nombre (2).ext`: lo de la persona no se pisa ni se sigue. Con los nombres
  hasta `Nombre (100).ext` ocupados, la entrega falla con `name_taken`.
- **Rutas.** El agente rechaza rutas absolutas, `..`, segmentos vacíos,
  barras invertidas, letras de disco y caracteres de control (`path_invalid`),
  y una carpeta del camino o `.cubik-incoming` que sea un enlace simbólico
  (`path_symlink`, definitivo: una carpeta no se puede numerar). Nunca sigue
  un enlace.
- **Solo el Root.** El agente pide su token (`Authorization: Bearer`) antes
  de tocar la carpeta; sin él responde 401 `unauthorized`. El token vive solo
  en el contenedor del espacio y en las llamadas del Root a él: no aparece en
  respuestas, errores ni registros.
- **Destino apagado.** No se intenta nada hasta que la computadora se conecta y
  dice `hello`; entonces lo pendiente sale en ese momento. Un espacio detenido
  (`space_unavailable`) se vuelve a probar cada minuto. Esperar no gasta
  intentos.
- **Reintentos.** Una entrega que empezó y falló (corte, hash distinto, error
  del agente) se reintenta a los 30 s, 1, 2, 4, 8, 16 y 32 minutos. Tras 8
  intentos, o con un error que no se arregla reintentando (ruta rechazada,
  espacio borrado), el trabajo queda `failed` con su `code` y el archivo se
  conserva en el buzón con su espacio reservado. Un espacio con un agente
  anterior a las entregas (responde 404 sin `code`) cuenta como `waiting`
  (`space_outdated`) hasta que el Root lo rehace al arrancar.
- **Al entregarse** se borra la copia del buzón y se libera la reserva. Se
  guarda en `transfers` la ruta donde quedó.
- **Límites.** Dos entregas a la vez por computadora. Un intento que pasa 30
  minutos sin que se lea el archivo cuenta como fallido. El agente rechaza un
  tramo que no sigue al anterior (`offset_mismatch`), uno que se pasa del
  tamaño (`too_large`) y uno que no cabe en su disco (`no_space`).

### Canal de control

Cada computadora miembro abre un WebSocket a `<dirección del Root>/control`
(`wss://<root>.<red>.ts.net/api/control`) por el proxy de Tailscale, y lo
mantiene abierto. Todos los mensajes son `{ "type", "id", "data" }` y se
responden con `{ "type": "ack", "id" }`, con `data` o con `error.code`.

| Dirección | Tipo | Qué lleva |
| --- | --- | --- |
| PC → Root | `hello` | `protocol` (1), `os` y sus espacios: id, nombre, tipos, límites, estado y espacio libre. Se vuelve a enviar inmediatamente al crear, editar o borrar un espacio, y durante los 30 s siguientes se revisa cada 5 s para avisar en cuanto el espacio termina de arrancar; la revisión de cada minuto queda como respaldo |
| PC → Root | `index.delta` | `spaceId`, `epoch`, `cursor`, `full`, `complete` y cambios `upsert`/`delete`. El `ack` confirma `cursor` |
| Root → PC | `file.available` | `transferId`, `attempt` (id de este intento), `spaceId`, `path`, `size`, `sha256` |
| PC → Root | `file.stored` | `transferId`, `attempt`, `sha256` y la ruta donde quedó |
| PC → Root | `file.failed` | `transferId`, `attempt`, `code` y `kind`: `waiting` (no está listo, no gasta intento), `retry` o `permanent`. El `ack` lleva `finished`: `true` si el Root renunció al archivo |

- **Quién es** lo dice Tailscale, nunca el mensaje: tiene que ser un
  dispositivo del cubículo (si no, se cierra con 1008 `device_not_registered`).
  Una conexión que trae `Origin` (una página web) se cierra con 1008 `origin`.
- **Primero `hello`.** Antes, todo se responde `hello_required`; sin `hello`
  en 10 s se cierra. Otra versión del protocolo recibe `protocol_unsupported`
  y se cierra. Algo que no es JSON del sobre se cierra con 1003. Mensajes de
  más de 256 KB no se aceptan.
- **Latido.** El Root envía un ping cada 30 s y suelta a quien no respondió el
  anterior. La computadora, si pasan 75 s sin ping, da el canal por caído.
- **Reconexión.** La computadora reintenta a 1, 2, 4… hasta 60 s. Si el
  canal se cae a mitad de una entrega, el Root la deja esperando sin contarla
  como intento fallido; la descarga sigue y su resultado llega por el canal
  nuevo, después de que el Root responda su `hello`. Si la computadora abre un
  canal nuevo antes de que el Root note que el viejo cayó, el viejo se cierra
  con 4000 `replaced` y sus entregas en curso también quedan esperando.
- **Un intento, un id.** Cada oferta lleva su `attempt`, y el informe tiene que
  nombrarlo: un `file.failed` de un intento anterior no cambia nada. Si el
  Root vuelve a ofrecer un archivo que la computadora aún está recibiendo, la
  computadora responde por la oferta nueva. Un `file.stored` vale siempre: el
  hash ya se comprobó.
- **Al salir del cubículo** la computadora cierra el canal. En un Root no se
  abre ninguno.
- Lo que cada computadora anunció se guarda en `member-spaces.json`, junto a
  `identity.json`.

Límites de esta fase:

- El Root solo identifica a la computadora por su dirección de Tailscale; aún
  no hay credenciales por dispositivo (ver «Decisiones pendientes» en
  `docs/file-movement.md`).
- La copia del buzón se borra al entregarse. No pasa a la caché de bloques: un
  archivo recién entregado se vuelve a traer de su computadora la primera vez
  que alguien lo lee.
- **Descartar.** El Root borra el buzón y libera la reserva en la misma
  transición. Si el destino está conectado y entiende `file.discard`, también
  borra su parcial al momento. Si está apagado o ejecuta una versión anterior,
  no se guarda una orden pendiente: el agente revisa cada hora y borra los
  `.part` que nadie tocó en 7 días.
- **Acuse tardío tras descartar.** Si el destino terminó de renombrar el archivo
  antes de recibir el descarte, un `file.stored` tardío no revive ni indexa la
  entrega. El archivo final queda en el espacio y lo recogerá su escaneo normal;
  no se intenta borrarlo.
- **Quién ve y actúa.** Desde el propio Root se ven y administran todas las entregas. Un equipo del cubículo identificado por Tailscale solo ve y cambia las que envió o las que van hacia él. En un miembro, su API releva `GET`, reintentar y descartar al Root, solo para llamadas locales.
- **Avisos.** Crear, intentar, entregar, fallar, reintentar o descartar publica `deliveries.changed` en `/events`; la pantalla «Entregas» vuelve a leer la lista.
- **Reintentos manuales.** Una entrega `failed` se puede reintentar mientras su archivo siga en el buzón, o descartar para liberar la reserva y borrarlo. Una entrega en curso no se puede descartar.
- Un archivo que la computadora de destino ya borró de su `.cubik-incoming` al
  cumplir 7 días se vuelve a bajar entero.
- El agente comprueba cada carpeta del camino justo antes de escribir, pero
  Node no puede abrir archivos relativos a una carpeta ya abierta: si alguien
  cambia una carpeta por un enlace en ese instante, el agente no lo ve. Lo
  mismo vale para el nombre en las carpetas compartidas que no admiten enlaces
  duros (Docker Desktop), donde se comprueba que esté libre justo antes de
  renombrar.
- La carpeta `.cubik-incoming` queda visible en la carpeta del espacio y cuenta
  en su número de elementos. Mientras una entrega está en curso o esperando,
  su `.part` ocupa disco ahí.
- La entrega entre dos computadoras reales por Tailscale todavía no se ha
  probado: los tests la ejecutan con dobles del túnel y del agente.

## Índice y listado de archivos

El Root mantiene el catálogo de todos los archivos del cubículo. La carpeta de
un Space solo la ve su agente: el agente la recorre sin seguir enlaces
simbólicos y omite las carpetas `.cubik-*`; ningún otro proceso monta esa carpeta.

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /files?spaceId=<id>&page=1&pageSize=100` | Lista paginada desde el índice del Root. `spaceId` es opcional y `pageSize` admite de 1 a 200 |
| `GET /files/storages` | Lista los Spaces del Root y los anunciados por sus miembros, con el nombre de la computadora, límites, estado y espacio libre |
| `GET /files/revision` | Revisión barata del índice y de los estados; un miembro la compara para emitir `files.changed` sin descargar la lista |

Cada archivo lleva `state`: `live` cuando su computadora tiene el canal de
control conectado y el Space está listo; `cached` cuando la computadora está
apagada y todos los bloques de la versión actual están en el Root;
`unavailable` cuando falta al menos un bloque. Una caché parcial se muestra
como `unavailable`: las partes que ya están en el Root todavía se sirven, pero
una lectura que alcance una parte ausente responde `owner_offline` (503).
`preview` cuando la computadora está apagada, el original no está completo en
caché y el Root sí guarda una miniatura (ver «Miniaturas y vistas previas»).

En una computadora miembro, esos mismos endpoints se leen de su Root a través
del vínculo guardado, igual que `GET /spaces/root`. Las rutas solo aceptan una
llamada local o un dispositivo registrado del cubículo. Un equipo desconocido
recibe `device_not_registered` (403); un acceso remoto al proxy de un miembro
recibe `local_only` (403). Una consulta inválida recibe `query_invalid` (400).

La sincronización usa `index.delta` por el canal `/control`. Cada Space tiene
un `epoch` y un `cursor` creciente. El miembro conserva el cambio pendiente
antes de enviarlo y solo avanza cuando el Root confirma ese cursor; al
reconectar lo repite. El Root aplica una repetición sin crear otra versión,
rechaza un salto con `index_gap` y exige un estado completo para un epoch nuevo
con `index_full_required`; mientras un manifiesto completo sigue llegando, un
cambio normal recibe `index_full_in_progress`. Ante cualquiera de esos tres
códigos el miembro descarta lo pendiente y empieza un manifiesto completo con
un `epoch` nuevo, que también reemplaza un reescaneo anterior a medias. Los
índices grandes se dividen en mensajes de menos de 128 KB; `complete` marca el
último y una reconexión continúa en el primer cursor no confirmado. El Root
limita cada Space a 500.000 archivos (`index_limit_exceeded`); el miembro no
reintenta ese índice hasta el siguiente reescaneo completo. Cada minuto se
buscan cambios y cada 15 minutos se manda un reescaneo completo, que corrige
archivos borrados, renombrados o cambiados fuera de Cubik. El Root recorre sus
propios Spaces por sus agentes y usa el mismo camino.

Cuando el índice o la conectividad cambian se incrementa la revisión y se
publica `files.changed`; la pantalla Archivos vuelve a leer los endpoints con
`useLive`. Al confirmar `file.stored`, la entrega añade el archivo al índice y
libera su reserva dentro de la misma transacción, de modo que la cuota nunca
pierde esos bytes. El delta posterior actualiza esa misma entrada.

Límites de esta fase:

- El cambio se detecta por ruta, tamaño y fecha de modificación. Un programa
  que cambie bytes conservando esos tres valores no se descubre: el índice no
  guarda un hash del contenido de lo que encuentra en la carpeta.
- Los cursores locales y confirmados viven en archivos JSON durables junto a
  la identidad; las filas de archivos, versiones y ubicaciones usan el
  esquema SQLite existente. No hizo falta una migración.
- La conectividad real y la reanudación entre dos computadoras por Tailscale
  siguen pendientes de una prueba con dos equipos físicos.
- El agente hace un recorrido completo de cada Space cada minuto y mantiene la
  lista del recorrido en memoria. Cientos de miles de archivos hacen ese paso
  lento, aunque los deltas del canal viajen por partes.
- La pantalla Archivos pide todas las páginas y renderiza todas las filas; no
  virtualiza listas muy grandes todavía.
- Las filas de un Space eliminado o de un dispositivo revocado se ocultan del
  listado, pero no se borran de SQLite.
- Si una carpeta cambia por un enlace durante el recorrido, la carrera queda
  confinada al contenedor del Space, que solo monta esa carpeta, igual que en
  la fase 2.
- Si un escaneo alcanza a indexar una entrega antes de su `file.stored`, la
  reserva y el índice cuentan esos bytes dos veces durante ese breve intervalo.
  Es conservador: puede rechazar momentáneamente una subida, nunca admitirla
  por encima de la cuota.

## Operaciones sobre archivos

El Root coordina los cambios y el agente del Space, que es el único proceso que
ve su carpeta, los ejecuta. El índice cambia después del acuse en la misma
petición; no espera al siguiente recorrido.

| Endpoint | Responsabilidad |
| --- | --- |
| `PATCH /files/:id` | Renombra con `{ "name": "..." }` o mueve dentro del mismo Space con `{ "folder": "..." }`. La carpeta se crea si falta |
| `DELETE /files/:id` | Envía un archivo a `.cubik-trash` dentro de su Space; no borra sus bytes |
| `GET /files/trash` | Lista la papelera desde el índice del Root, incluso con el equipo dueño apagado |
| `POST /files/trash/:id/restore` | Restaura en la ruta original; si está ocupada usa `Nombre (2).ext` hasta `(100)` |

- Solo se operan archivos. Se rechazan rutas absolutas, `..`, separadores
  invertidos, controles, nombres inválidos y cualquier segmento `.cubik-*`.
  Cada carpeta intermedia se comprueba y un enlace simbólico recibe
  `path_symlink`; una carpeta como objetivo recibe `target_not_file`.
- Mover, renombrar, enviar a la papelera y restaurar comparten una sola
  rutina y una cola por Space: nunca hay dos operaciones a la vez sobre la
  misma carpeta. Dos reglas valen en todas:
  - **Nada se escribe encima.** Un nombre solo se crea con una llamada que
    falla si ya existe (`link`, `symlink`, `mkdir`). Un nombre ocupado
    responde `name_taken`.
  - **Ningún nombre visible se quita donde está.** Primero se aparta, en un
    solo paso, a `.cubik-staging/<id>/`, una carpeta que solo usa esa
    operación. Lo apartado se mira ahí: se suelta únicamente si es el archivo
    esperado y este conserva otro nombre. Si no, vuelve a su sitio.
  - **Soltar un nombre no puede dejar un contenido sin ninguno.** Mirar cuántos
    nombres tiene un archivo y soltar uno son dos pasos, y entre ellos el otro
    nombre puede desaparecer. Por eso el archivo se mantiene abierto mientras
    se suelta: si resultó ser su último nombre, su contenido se escribe de
    nuevo dentro de la carpeta de la operación, con sus permisos y su fecha, y
    desde ahí vuelve a su ruta como cualquier otra cosa apartada.
- El orden es: se crea el nombre nuevo, se aparta el viejo, se comprueba y se
  suelta. El archivo nunca queda sin nombre.
- Si otra aplicación guarda el archivo en ese instante, Cubik conserva el que
  movió bajo el nombre nuevo, devuelve el otro a su ruta (o a un nombre
  numerado) y responde `file_changed`: sobreviven los dos contenidos. Si el
  archivo desaparece de su ruta a medio camino, el nombre nuevo es la última
  copia y se conserva. Si es el nombre nuevo el que desaparece, el archivo
  vuelve a su ruta.
- `origin.json` anota de dónde y hacia dónde iba el archivo, se fuerza a disco
  antes de apartar nada y se conserva mientras haya algo apartado. Al arrancar,
  el agente devuelve lo que una operación interrumpida dejó: a su ruta, creando
  la carpeta si ya no está, o a `recuperado-<id>` en la raíz del Space si no
  queda nota. Una operación detenida entre los dos nombres se deshace. La
  recuperación nunca impide que el Space arranque.
- `.cubik-trash`, `.cubik-staging`, sus entradas, archivos y metadatos se
  comprueban con `lstat`; los JSON se abren con `O_NOFOLLOW`. No hay borrado
  recursivo: la limpieza quita solo las notas que escribió Cubik y usa
  `rmdir`, así que un archivo ajeno añadido a una entrada se conserva.
- Cada elemento de `.cubik-trash` conserva el archivo y metadatos con su ruta
  original y fecha. La carpeta queda fuera del índice. Un archivo en la
  papelera no se lista ni se sirve, pierde bloques y vistas previas del Root y
  sigue contando para la cuota del Space. El id de una entrada es
  `trash:<64 hex>` y su parte aleatoria se genera de nuevo en cada envío, por
  lo que dos archivos con el mismo nombre pueden coexistir en la papelera.
- En el índice, un archivo visible usa el id `equipo:Space:ruta`. Mover o
  restaurar cambia atómicamente la fila y todas sus versiones a la ruta nueva;
  enviar a la papelera libera el id de ruta. Una desaparición detectada por el
  escaneo queda como tombstone `gone:<uuid>` y no aparece en `GET /files/trash`.
  Si un tombstone o una fila viva atrasada ocupa el id al restaurar, primero se
  marca como desaparecida y se aparta con otro id `gone:`.
- En un Space de otra computadora, el Root envía `file.operation` por el canal
  de control. Un dueño apagado responde `owner_offline` (503) sin cambiar el
  índice; uno anterior a este mensaje responde `owner_outdated`.
- Las cuatro rutas aceptan el propio Root o cualquier dispositivo registrado
  del cubículo, igual que la lectura y la subida a cualquier Space. Es un límite
  deliberado mientras no hay login, usuarios ni permisos por Space; registrar
  un equipo le da esa capacidad. En un miembro, solo una llamada local se
  releva a su Root. Cada cambio publica `files.changed`.

Límites de esta fase:

- Un `index.delta` preparado antes de mover puede hacer que el Root muestre por
  un momento la ruta anterior. El siguiente escaneo completo converge al disco:
  queda una sola fila en la ruta real, sin resucitar ni perder el archivo. Si el
  agente terminó pero se perdió el acuse, el Root no sabe que era un movimiento:
  el escaneo lo recupera con un id nuevo y se pierde la continuidad de caché e
  historial del id anterior.
- No hay vaciado, purga ni retención automática. Tampoco se operan carpetas ni
  se mueven archivos entre Spaces.
- Node no permite operar relativo a una carpeta ya abierta. Cada carpeta
  intermedia se comprueba con `lstat`, pero otro proceso aún puede cambiarla
  por un enlace justo después. La carrera queda confinada al contenedor del
  Space, que solo monta esa carpeta: fuera de ella hay otro sistema de
  archivos, donde un enlace duro falla.
- Durante el instante en que un nombre está apartado, un programa que lo
  busque no lo encuentra.
- Si no se puede apartar el nombre viejo ni deshacer el nuevo (por ejemplo,
  una carpeta montada desde otro disco dentro del Space), el archivo queda con
  los dos nombres y la operación responde con error.
- Una carpeta que toma el nombre de un archivo en ese instante se devuelve
  sobre una carpeta vacía creada en ese mismo momento. Si alguien cambia esa
  carpeta por otra vacía antes de que termine, se ocupa la suya.
- Lo apartado vuelve a su carpeta; si esta desaparece, a la raíz del Space; y
  si hay cien nombres ocupados, a uno con «recuperado» y un código. Si ni así
  puede volver, se queda apartado con su nota hasta el siguiente arranque.
- Escribir de nuevo un contenido que se quedó sin nombre necesita poder leer
  el archivo y que haya sitio en el disco. Si en ese mismo instante falta
  alguna de las dos cosas, ese contenido no se puede devolver. El archivo
  nuevo conserva permisos y fecha, pero no dueño, ACL ni atributos extendidos.
- Ninguna llamada al disco tiene tiempo límite. Una carpeta montada que deje
  de responder detiene la cola de operaciones de ese Space.
- Los sistemas de archivos sin enlaces duros no pueden mover archivos desde
  Cubik por ahora; el archivo queda intacto en su ruta original.

## Lectura de archivos y caché de bloques

El contenido se lee siempre a través del Root. El dashboard de una computadora
miembro reenvía su lectura al Root y solo acepta ese reenvío desde el propio
equipo.

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /files/:id/content` | Devuelve el archivo completo (200) o un rango (206). Acepta `Range: bytes=<inicio>-<fin>`, `bytes=<inicio>-` y `bytes=-<cantidad>`; si llegan varios rangos atiende solo el primero. Incluye `Accept-Ranges`, `Content-Range`, tipo y disposición seguros. Un rango inválido recibe `range_invalid` (416) |
| `PUT /files/pulls/:pullId` | Recibe del equipo dueño exactamente el bloque pedido. Solo ese equipo y ese `pullId` pueden contestar; exige `X-Cubik-Sha256`. No es una ruta de usuario |

Los archivos se dividen en bloques fijos de 4 MiB. Un bloque verificado se
guarda bajo `STORAGE_ROOT/cache` con una clave del Root, nunca con el nombre ni
la ruta del archivo. Se escribe a un temporal con permisos `0600`, se fuerza al
disco y se renombra. `cache_entries` conserva su rango, SHA-256, verificación y
último acceso. Dos lectores del mismo bloque comparten una sola obtención.

Si falta un bloque de un Space del Root, su agente lee solo ese rango. Rechaza
enlaces simbólicos, rutas fuera del Space y un archivo cuyo tamaño o fecha de
modificación ya no coincidan con el índice (`file_changed`). Si el Space es de
otra computadora, el Root envía por `/control`:

| Dirección | Tipo | Qué lleva |
| --- | --- | --- |
| Root → PC | `file.pull` | `pullId`, archivo, Space, ruta, rango, tamaño y fecha indexados |

La computadora lee el rango por su agente y abre `PUT /files/pulls/:pullId`
hacia el Root. Los bytes nunca pasan por WebSocket. El Root comprueba el hash y
el tamaño antes de servir o conservar el bloque. Un envío cortado se intenta
una vez más; después responde `pull_size_mismatch`. Un pull que no termina en 60
s responde `pull_timeout` (503). Hay como máximo dos pulls en curso por
computadora; los siguientes esperan un turno hasta ese mismo timeout.

La caché usa el límite `settings.cache_limit_bytes`; mientras no se configure,
el límite es 10 GiB. El dashboard aún no tiene un ajuste para cambiarlo. Expulsa primero el bloque menos usado y no quita uno que se
está leyendo. Una versión nueva invalida y elimina los bloques de la anterior.
Con el dueño apagado, los bloques presentes siguen disponibles y los ausentes
responden `owner_offline` (503).

El dashboard permite descargar y abre imágenes, audio y video con elementos
nativos del navegador. Los formatos que el navegador no reproduzca no se
transcodifican. Los archivos fijados no se implementan todavía: `pinned_files`
exige un usuario autenticado y Cubik aún no tiene login; asociarlos al primer
usuario fingiría una identidad que la aplicación no puede comprobar.

Límites:

- Se atiende un rango por petición. Si el navegador manda varios, se usa el
  primero; no se compone una respuesta multipart.
- No hay precarga deliberada. El stream puede pedir como máximo un bloque
  siguiente por su búfer interno antes de observar que el lector cerró; después
  del cierre no se inicia otro pull. Un pull ya iniciado termina y su bloque
  queda en caché.
- Una versión se reconoce por tamaño y fecha de modificación. Si otro programa
  cambia los bytes conservando ambos valores durante una lectura, una respuesta
  puede mezclar bloques anteriores y nuevos.
- La caché puede superar su límite de forma transitoria si todos los candidatos
  están siendo leídos; se vuelve a expulsar al terminar una lectura.
- El estado `cached` exige el archivo completo. Una caché parcial aparece como
  `unavailable`, aunque sus bloques presentes sí se puedan leer.
- La lectura por Tailscale y el seek de video aún necesitan una prueba entre
  dos computadoras reales y una comprobación en navegador.

## Miniaturas y vistas previas

Las imágenes se previsualizan sin bajar el original al navegador. La primera
petición genera la variante en la computadora que posee el Space; las siguientes
salen del disco del Root.

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /files/:id/preview?variant=thumb&v=<versión>` | Miniatura WebP que cabe en 256 px |
| `GET /files/:id/preview?variant=medium&v=<versión>` | Vista WebP que cabe en 1280 px |
| `PUT /files/previews/:requestId` | Respuesta de la computadora dueña; solo acepta el equipo y la petición pendientes |

`GET /files` entrega un identificador opaco de la versión actual. La UI lo pone
en `v`: solo esa URL recibe `private, max-age=31536000, immutable`. Una versión
ausente o distinta recibe `private, no-cache`. Todas llevan ETag y
`If-None-Match` responde 304.

La generación admite JPEG, PNG, WebP y el primer cuadro de GIF. Aplica la
orientación EXIF, quita metadatos, nunca amplía y vuelve a codificar como WebP.
SVG, PDF y video no se procesan. Se hace al pedir la vista, no al indexar.

El agente del Space es el único proceso que abre el original. Por cada trabajo
crea un proceso hijo distinto, limita el original a 50 MiB y 40 millones de
píxeles, y lo mata al pasar 20 s. El hijo usa un heap V8 de 128 MiB, desactiva
la caché de sharp y trabaja con una sola operación de libvips. El padre revisa
su RSS cada 100 ms y lo mata sobre 512 MiB. Esa vigilancia acota la memoria
nativa observada, pero no es un límite impuesto por el sistema operativo.

El agente corre en Linux. Después de abrir el archivo comprueba
`/proc/self/fd/<fd>` contra el `realpath` del Space; así una carpeta intermedia
cambiada por un enlace no permite salir del Space. Lee desde ese descriptor con
tope de bytes. El filesystem del contenedor sigue siendo de solo lectura y la
transformación se hace en memoria.

El Root permite dos generaciones simultáneas por computadora y hasta 32 en
espera. Las siguientes reciben `preview_busy` (503) con `Retry-After`. Dos
lectores de la misma variante comparten el trabajo; si el último lector se va
mientras espera, el trabajo sale de la cola. Si se va cuando la generación ya
empezó, esta termina y la vista se guarda para el siguiente. Una respuesta
remota vence a los 25 s. Una vista almacenada no puede superar 12 MiB y el almacén tiene un tope
fijo de 1 GiB: al llenarse expulsa la vista más antigua primero.

Los bytes llegan por HTTP, se verifican con SHA-256 y se escriben con temporal,
`fsync` y renombrado bajo `STORAGE_ROOT/previews`. Sin decodificar en el Root,
se comprueban la cabecera RIFF/WEBP, el tamaño declarado, el primer chunk WebP
y las dimensiones contra la variante y contra lo anunciado. El registro vuelve
a comprobar, dentro de la transacción, que la versión siga siendo actual. Al
arrancar se quitan temporales, huérfanos y filas sin objeto. Una versión nueva
o un archivo eliminado borra sus vistas.

Si `Content-Length` ya supera 12 MiB se responde 413 sin leer el cuerpo. Si el
cuerpo supera el límite mientras se lee, también se responde 413 con
`Connection: close`; el resto del cuerpo no se lee y la conexión no se
reutiliza. Un cuerpo que no termina se destruye al vencer el tiempo y se cierra
su temporal.

Las respuestas son `image/webp`, llevan `nosniff`, CSP `sandbox` y disposición
inline. Sin la dueña se sirve lo ya guardado; si no existe responde
`owner_offline` (503). Un formato no compatible responde `not_an_image` (415),
y uno demasiado grande, con demasiados píxeles o que supera la vigilancia de
memoria responde con su código estable. El Root recuerda hasta 5000 rechazos
durante su ejecución. En el listado, `preview` significa que la dueña está
apagada, el original no está completo en caché y sí hay miniatura guardada.

La tabla carga miniaturas compatibles de forma perezosa y vuelve al icono si
fallan. El visor abre primero la variante mediana; si falla usa el original
cuando el navegador puede mostrarlo, o el icono en otro caso. También ofrece
«Abrir original». En una computadora miembro, las rutas pasan por su Root.

Límites conocidos:

- Los rechazos recordados no sobreviven un reinicio porque el esquema actual no
  tiene una fila de fallo y esta fase no cambia la base de datos.
- El tope de previews es fijo en 1 GiB hasta que exista un ajuste dedicado.
- No se ha probado la generación dentro de un contenedor real ni el traslado
  entre dos computadoras por Tailscale. Tampoco se ha hecho la comprobación
  visual en un navegador real.

## Respaldo en la nube

Cada equipo respalda sus propios espacios en la cuenta de Google Drive del
usuario, porque es el que tiene los archivos. Funciona igual en un Root y en un
miembro, y se configura en el dashboard de ese equipo (sección «Nube»). Solo
responde a llamadas hechas en el propio equipo: por la red privada contesta
`local_only` (403).

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /cloud` | La configuración sin sus secretos: programación, conexión (proveedor, carpeta, ID de cliente, estado, cuenta), si existe la clave, el último respaldo de cada espacio (`runs`) y los que están en curso (`running`) |
| `PUT /cloud/connection` | Guarda `provider`, `credentials` (`clientId`, `clientSecret`) y `remoteFolder`. Un secreto que no se envía conserva el guardado |
| `POST /cloud/authorization` | Pide a Google un código y responde `userCode` y `verificationUrl` para que el usuario lo escriba en la página de Google |
| `GET /cloud/authorization` | `state`: `pending`, `connected`, `denied`, `expired` o `none`. Pregunta a Google solo con la frecuencia que Google indica |
| `GET /cloud/usage` | Cuenta autorizada y espacio usado y total, leídos de Google en el momento |
| `POST /cloud/recovery-key` | Crea la clave de cifrado la primera vez y la devuelve para que el usuario guarde una copia. Después devuelve siempre la misma |
| `POST /cloud/backups/:spaceId` | Empieza a respaldar ese espacio y responde 202. El resultado aparece en `runs` |
| `PUT /cloud/sync` | Guarda la programación: frecuencia, espacios, retención (diarios, semanales, mensuales), tamaño máximo por archivo y límite de subida |
| `DELETE /cloud/connection` | Olvida la credencial y retira el permiso en Google. La clave y los respaldos ya hechos se conservan |

Cómo funciona:

- **restic hace el respaldo y rclone lo lleva a Drive.** Los dos vienen en la
  imagen del Root. Cada respaldo corre en un contenedor de un solo uso
  (`cubik-backup-*`) que monta la carpeta de un espacio en solo lectura, sin
  más capacidad que leer archivos, y se borra al terminar. El Root sigue sin
  montar carpetas del usuario.
- **Cifrado con una clave que solo tiene el usuario.** restic cifra antes de
  subir. La clave se crea una vez, se muestra para guardarla fuera del equipo
  y no se cambia: sin ella los respaldos no se pueden abrir.
- **Incremental y con retención.** Cada respaldo sube solo lo que cambió.
  Después se aplica la retención (`forget --prune`) sobre los respaldos de ese
  espacio.
- **Programación.** Cada minuto el equipo mira qué toca: cada hora, cada 6
  horas o una vez al día a una hora. Un equipo que estaba apagado a esa hora
  respalda al volver.
- **Nada queda expuesto.** Solo hay llamadas salientes. La autorización usa el
  flujo OAuth para dispositivos, con el permiso `drive.file`: rclone ve lo que
  él mismo sube, no el resto del Drive.
- **Los secretos se guardan en `cloud.json`**, junto a `identity.json`, con
  permisos `0600` y sin cifrar: los protege el volumen de datos. Durante un
  respaldo viajan al contenedor como variables de entorno.
- **Lo que falta.** Restaurar desde la web, la verificación semanal del
  repositorio (`restic check`), que el Root vea el estado de los respaldos de
  cada miembro, y los demás destinos del diseño (R2, B2, otra PC, disco USB).

## Configuración inicial

`SetupModule` decide qué es este equipo: un Root con su cubículo, o un miembro
del cubículo de otro Root. Sin autenticación en esta fase:

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /setup/state` | `configuration` (`pending`/`ready`), `role` (`root`, `member` o `null`), nombre del cubículo y del propietario |
| `POST /setup/cubicle` | Lo convierte en Root. Recibe `cubicleName` y `ownerName`. Funciona una sola vez; después responde 409 |
| `POST /setup/join` | Lo convierte en miembro. Recibe `rootUrl` y `deviceName`. Funciona una sola vez |
| `GET /setup/link` | Solo en un miembro: dirección del Root, si Tailscale lo ve conectado y si responde ahora |
| `POST /setup/leave` | Solo en un miembro y solo desde el propio equipo: sale del cubículo y vuelve a `pending`. Responde `state` y `removedFromRoot` |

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
3. Se busca la API de Cubik en ese equipo. Primero donde un Root se publica:
   `https://<nombre MagicDNS>/api`, comprobando su certificado. Si la persona
   no escribió `https://` ni un puerto, después se prueban los puertos directos
   (`:8080` bajo `/api` y `:3000`), que es como responde un Root fuera de
   Docker. Un puerto escrito a propósito significa ese puerto, y `https://`
   significa solo la dirección publicada.
4. El Root debe tener su cubículo configurado y no ser otro miembro.
5. El equipo se registra en `POST /devices` del Root y guarda el vínculo en
   `root-link.json`, junto a `identity.json`.

Un miembro conserva su propio `identity.json`: su `serverId` sigue siendo suyo.
Las llamadas al Root salen por el proxy HTTP de `tailscaled`
(`TAILNET_PROXY_URL`). Para `https://` el proxy solo abre un túnel y el
certificado se comprueba contra el nombre del Root.

Cómo sale un equipo (`POST /setup/leave`, en Ajustes → Cubículo → «Salir del
cubículo»):

1. Solo se acepta desde el propio equipo (`localhost:8080`). Por la red privada
   responde `local_only` (403): nadie saca a otro equipo de su cubículo.
2. Le pide al Root que lo quite de sus dispositivos (`DELETE /devices/:id`).
   Salir no depende de esa respuesta: si el Root no contesta, el equipo sale
   igual y `removedFromRoot` es `false`. Entonces el Root lo sigue listando
   hasta que se quite allí, en «Dispositivos».
3. Borra `root-link.json`. El equipo queda sin configurar y el asistente vuelve
   a empezar: puede unirse a otro Root o crear su propio cubículo.

Los espacios del equipo, sus carpetas y su sesión de Tailscale no se tocan.

## Dispositivos

`DevicesModule` es el registro de celulares y computadoras del cubículo. Vive en
el Root. Sin autenticación en esta fase:

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /devices` | Dispositivos con su estado de conexión actual |
| `POST /devices` | Un dispositivo se añade. Recibe `kind` (`phone` o `pc`) y `name`; `tailnetAddress` solo desde el equipo del Root |
| `DELETE /devices/:id` | Lo quita de la lista |

- **Quién es cada dispositivo** se guarda en `devices` y `device_endpoints`,
  con el identificador de nodo de Tailscale. El mismo equipo que vuelve a
  registrarse actualiza su fila; no crea otra.
- **Quién está conectado** no se guarda: se pregunta a Tailscale en cada
  consulta. Sistema operativo, nombre en la red, cuenta y última conexión
  también vienen de Tailscale, no de lo que diga el cliente. Con Tailscale caído
  la lista se sigue viendo y `online` es `null`.
- **Qué equipo se registra** depende de por dónde llega la llamada. Por
  Tailscale es quien llama: el Root toma la dirección que entrega Tailscale
  Serve e ignora `tailnetAddress`, así que nadie puede registrar a otro equipo.
  Un celular solo envía `kind` y `name` a `https://<root>/api/devices`.
- **`tailnetAddress`** solo se lee en una llamada hecha desde el propio equipo
  del Root, donde no hay a quién identificar: es la forma de añadir a mano un
  equipo de la red (su `100.x` o su nombre MagicDNS). Ahí es obligatoria
  (`tailnet_address_required`).

Límite conocido: quitar un dispositivo no le corta el acceso. Sigue en la red de
Tailscale y puede registrarse de nuevo. Cortarlo de verdad es tarea de las
reglas de acceso de Tailscale o de la futura cuenta de propietario.

## Cubik Space

Un Cubik Space es una carpeta del equipo donde Cubik guarda archivos. Cada
espacio corre en su propio contenedor, que es el único con acceso a esa carpeta;
el Root y la UI no montan carpetas del usuario. El usuario lo crea desde el
dashboard y ve el registro de la creación en vivo.

| Endpoint | Responsabilidad |
| --- | --- |
| `GET /spaces/options` | Sistema operativo del equipo, si se pueden crear espacios, carpeta sugerida y raíces permitidas |
| `GET /spaces` | Espacios con su estado (`starting`, `ready`, `stopped`, `failed`) y uso de disco |
| `GET /spaces/root` | Solo en un miembro: los espacios de su Root. Se los pide al Root en cada llamada (`GET /spaces` en la dirección del vínculo) y comprueba la respuesta. Responde `not_a_member` (404) en un Root, `root_unreachable` (502) si el Root no contesta y `root_answer_invalid` (502) si contesta otra cosa |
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
  SQLite que pueda desalinearse de lo que Docker tiene en marcha. En SQLite
  solo hay una fila de `storage_locations` por espacio, que el Root crea cuando
  el espacio recibe su primera subida o entra al índice, para colgar de ella
  sus archivos.
- **Editar un espacio reemplaza su contenedor.** Docker no permite cambiar las
  etiquetas de un contenedor, así que `PUT /spaces/:id` lo crea de nuevo con la
  misma carpeta y el mismo secreto. El espacio se reinicia alrededor de un
  segundo. Si la creación falla, se restaura el contenedor anterior. La carpeta
  y sus archivos no se tocan, aunque queden por encima de un límite nuevo.
- **Al actualizar Cubik, el espacio también.** Un contenedor conserva la imagen
  con la que se creó, así que el agente de un espacio no cambia solo. Cada
  contenedor lleva en la etiqueta `dev.cubik.space.agent` la huella SHA-256
  del código de su agente (`dist/space/main.js` y lo que carga). Al arrancar,
  el Root rehace, en marcha o detenido, todo espacio cuya huella no es la de su
  propio código, como si se editara; uno creado antes de que existiera la
  etiqueta también. Si el Root no puede leer el código de su agente, no rehace
  ninguno. Si rehacerlo falla (por ejemplo, su carpeta ya no existe), se
  intenta crearlo de nuevo como estaba y el aviso queda en el registro del
  Root. Si tampoco se puede, el espacio deja de aparecer pero no se pierde:
  antes de quitar un contenedor, el Root anota en `space-rebuilds.json`
  (`DATA_DIR`, permisos `0600`) su configuración, su carpeta y su secreto, y en
  cada arranque vuelve a crear los espacios anotados que sigan sin contenedor.
  La anotación se borra cuando el espacio vuelve, o si entretanto se creó otro
  espacio sobre la misma carpeta. Lo mismo vale al editar un espacio. Los
  archivos de la carpeta no se tocan en ningún caso.
- **Estrategia por sistema operativo.** El contenedor siempre ve Linux, así que
  quien arranca Cubik indica el sistema real en `CUBIK_HOST_OS`. `make up` lo
  detecta; sin make, el Root reconoce Windows por la variable `OS` del equipo.
  Se recomienda una carpeta vacía, porque Cubik no importa ni sincroniza su
  contenido. macOS aún no tiene estrategia y la UI lo indica.
  - **Linux:** una carpeta con ruta absoluta. Docker monta esa misma ruta.
  - **Windows:** una carpeta escrita como `C:\Users\Ana\Cubik`. Docker Desktop
    expone los discos dentro de `SPACE_WINDOWS_DISKS_ROOT`. El valor por
    defecto es `/run/desktop/mnt/host`. Si tu instalación usa `/host_mnt`,
    establece `SPACE_WINDOWS_DISKS_ROOT=/host_mnt` en `.env` y sustituye
    el prefijo anterior en `SPACE_ALLOWED_ROOTS` conservando las restricciones
    de cada ruta. Ejecuta `docker compose up -d docker-proxy app` para aplicar
    el cambio. En ese caso Docker monta `/host_mnt/c/Users/Ana/Cubik`.
- **Carpetas permitidas.** Docker solo monta dentro de `SPACE_ALLOWED_ROOTS`
  (por defecto `/home`, `/mnt`, `/media`, `/run/media` y los discos de
  Windows). Nunca un home o un perfil completo, un disco entero ni carpetas
  ocultas; en Windows tampoco las del sistema (`Windows`, `Program Files`,
  `ProgramData`) ni `AppData`.
- **Crear la carpeta.** Marca «Crear la carpeta si no existe» al crear el
  espacio o confirma su creación cuando Cubik lo pregunte. Ambos flujos
  envían `createFolder: true` a `POST /spaces`. Un contenedor de un solo uso
  monta la carpeta superior permitida más cercana que exista, adopta el
  usuario de su dueño y crea las subcarpetas necesarias. Docker Desktop puede
  indicar que una carpeta inexistente no está compartida. Si el montaje sigue
  fallando tras crearla, revisa las carpetas compartidas en Docker Desktop.
- **Límites.** Tipos de archivo, espacio máximo, cantidad de archivos y tamaño
  por archivo se guardan al crear el espacio. Los tipos, el espacio máximo y
  el tamaño por archivo se comprueban al crear cada subida (ver «Subida de
  archivos»). La cantidad de archivos todavía no se aplica, y nada limita lo
  que la persona copia a la carpeta por fuera de Cubik.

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
segundos, y cada salida reinicia el contenedor y cambia la URL de login.

### Cómo entra la red de Tailscale

`tailscaled` en modo userspace entrega a `127.0.0.1` de su propio contenedor
cualquier conexión que llegue de la red de Tailscale, al puerto que se pida. Un
servicio que viviera en ese contenedor sería alcanzable saltándose cualquier
comprobación, aunque escuchara solo en `localhost`. Por eso en el contenedor de
Tailscale no vive nada más, y el Root y el dashboard tienen los suyos:

- **Una sola entrada.** Tailscale Serve publica `https://<equipo>.<red>.ts.net`
  y lo reenvía a `ui:8081`, una puerta de nginx que Compose no publica. Desde la
  red de Tailscale ningún otro puerto responde.
- **Dos puertas en nginx** (`app/ui/nginx.conf`). La `8080` es la de este
  equipo: borra las cabeceras de identidad y marca la petición como local. La
  `8081` es la de Serve: deja pasar las cabeceras tal como Serve las escribió y
  marca la petición como llegada por Tailscale.
- **Quién llama.** Serve escribe la cuenta (`Tailscale-User-Login`) y la
  dirección `100.x` de quien llama (`X-Forwarded-For`), y reemplaza las que el
  cliente haya enviado. `CallerService` las cree con una condición: que la
  petición llegue al Root desde nginx (`TRUSTED_GATEWAY_HOST`) y con la marca de
  la puerta `8081`. Cualquier otra petición cuenta como local, diga lo que diga.
- **El proxy de salida** con el que el Root llama a otros equipos
  (`TAILNET_PROXY_URL`) escucha en la dirección de Docker del contenedor de
  Tailscale, no en `127.0.0.1`, donde la red de Tailscale podría usarlo para
  entrar a la red de Docker.

Comprobado sobre una red de Tailscale real, llamando desde el propio nodo: por
Serve el Root recibe la cuenta y la dirección verdaderas aunque la petición
traiga otras; los puertos 3000, 8080, 8081, 1055 y 2375 rechazan la conexión; y
una petición a la puerta local o directa al Root que dice venir de Tailscale
cuenta como local. Falta repetirlo desde un segundo equipo.

Dentro de la red de Docker no hay comprobación: quien alcance `ui:8081` puede
escribir esas cabeceras. Ahí solo están los contenedores de Cubik y el propio
equipo, que ya cuenta como local.

Serve necesita que la red de Tailscale tenga certificados HTTPS activados. Sin
ellos el contenedor lo reintenta cada 30 segundos y `GET /system/status`
responde `tailnetHttps: false`, que la UI convierte en un aviso.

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
| `GET /setup/connection` | Datos de enlace: identidad, `baseUrl` (`https://<equipo>.<red>.ts.net/`, abre el dashboard) y `apiUrl` (`baseUrl` + `api`, lo que llama un cliente). 503 sin Tailscale conectado |
| `GET /setup/qr.png` | Los mismos datos como QR, generado en cada petición |

La URL de login permite unir este Root a la cuenta de Tailscale de quien la
abra. Solo existe antes de conectar, cuando el Root aún no es alcanzable por el
tailnet, y el puerto local queda ligado a `127.0.0.1`; no publiques ese puerto
en la red local antes de terminar el setup. La identidad de cada cliente sale de
`CallerService`; ningún otro código debe leer las cabeceras de Tailscale por su
cuenta, porque fuera de ese camino un cliente puede falsificarlas.
