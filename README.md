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
| `system.changed`, `setup.changed`, `spaces.changed`, `root-spaces.changed`, `devices.changed` | Nada. Avisa de que eso cambió; quien lo muestra lo vuelve a leer por HTTP |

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
- **Entre un miembro y su Root no hay WebSocket todavía.** El miembro pregunta
  al Root por HTTP desde el vigilante, así que un cambio en el Root tarda hasta
  5 s en verse en el miembro.

## Subida de archivos

Un archivo llega primero al Root, entero y verificado, y desde su buzón se
entrega al espacio de destino. La subida usa el protocolo
[tus](https://tus.io): va por partes y, si se corta, sigue desde donde quedó.
Solo un Root recibe archivos.

| Endpoint | Responsabilidad |
| --- | --- |
| `POST /uploads` | Crea la subida. Exige `Upload-Length` y, en `Upload-Metadata`, `spaceId` y `filename`; `sha256` es opcional. Responde `Location: uploads/<id>`, relativa a esta ruta |
| `HEAD /uploads/:id` | Hasta qué byte llegó (`Upload-Offset`) |
| `PATCH /uploads/:id` | Envía una parte desde `Upload-Offset`, con `Content-Type: application/offset+octet-stream`. Al llegar el último byte responde `X-Cubik-Sha256` y `X-Cubik-Transfer` |
| `DELETE /uploads/:id` | Abandona la subida y libera el espacio que tenía reservado |

Cómo funciona:

- **Se decide antes del primer byte.** Al crear la subida el Root comprueba el
  espacio de destino: que exista, el tamaño máximo por archivo, los tipos que
  admite, su cuota y el espacio libre en su disco y en el del Root. Si no cabe,
  no se escribe nada. Los errores llevan `code`: `file_too_large` (413),
  `kind_not_allowed` (415), `quota_exceeded` y `no_space` (507),
  `space_not_found` (404), `filename_invalid`, `space_required`,
  `length_required` y `checksum_invalid` (400).
- **El espacio se reserva en el mismo paso** (`storage_reservations`), dentro
  de una transacción, así que dos subidas simultáneas no pueden quedarse las
  dos con el último hueco. La reserva se libera al abandonar la subida y se
  mantiene mientras el archivo espera en el buzón.
- **Al completarse** se calcula el SHA-256. Si la subida anunció uno distinto
  se rechaza con `checksum_mismatch` (460) y se borra. Si coincide, el archivo
  pasa de `STORAGE_ROOT/uploads` a `STORAGE_ROOT/mailbox` forzando la escritura
  a disco y renombrando, para que nunca quede a medias. La subida queda en
  `upload_sessions` y el envío en `transfers`, listo para entregarse.
- **El nombre nunca es una ruta.** En disco los archivos se llaman con claves
  que genera el Root. El nombre enviado se guarda como dato y se rechaza si
  tiene separadores, `..`, caracteres de control o más de 255 caracteres.
- **Quién sube.** Todavía no hay login: desde el propio equipo, el remitente
  es el Root; desde la red privada, tiene que ser un dispositivo del cubículo,
  identificado por Tailscale (`device_not_registered`, 403). Una subida solo la
  continúa, consulta o abandona quien la empezó (`not_your_upload`, 403).
- **Subidas abandonadas.** Cada hora se cancelan las que llevan 48 horas sin
  completarse: se borran sus partes y se libera su reserva.

Límites de esta primera fase:

- El destino solo puede ser un espacio del propio Root. Los espacios de otras
  PCs llegan con el canal de control (fase 2 de `docs/file-movement.md`).
- La cuota cuenta lo reservado y lo que espera en el buzón, no lo que ya está
  dentro de la carpeta del espacio: eso lo dirá el índice (fase 3).
- El archivo se queda en el buzón. La entrega al espacio es la fase 2.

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
