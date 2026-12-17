# Movimiento de archivos

Plan de trabajo de la rama `file-movement`. Describe cómo viaja un archivo
entre equipos pasando por el Root y en qué orden se construye. Sigue el
documento de diseño (secciones 3, 7, 8 y 10) y usa las tablas que ya existen en
`app/api/src/db/schema/`.

## Regla central

Un archivo siempre aterriza primero en el Root y el Root lo entrega a su
destino. Es el mismo camino con la PC destino encendida o apagada, y los dos
tramos se pueden reanudar. El control viaja por WebSocket y los datos por HTTP.

## Escritura: origen → Root → espacio destino

1. **Subida reanudable por partes** al Root con tus (`@tus/server`). Trozos de
   4 a 8 MB. Si se corta, el origen pregunta hasta qué byte llegó y sigue.
2. **Comprobación antes del primer byte.** Al crear la subida el Root valida
   contra el espacio destino: cuota, tamaño máximo por archivo y tipos
   permitidos. Reserva el espacio (`storage_reservations`) para que dos subidas
   simultáneas no pasen la cuota.
3. **Buzón.** El archivo completo queda en `STORAGE_ROOT/mailbox` con su
   SHA-256. La sesión vive en `upload_sessions` y el envío en `transfers`.
4. **Entrega con cola y acuse.** Un trabajo de entrega (`jobs`) por archivo y
   destino. El Root avisa a la PC destino (`file.available`); la PC baja el
   archivo del Root por HTTP con `Range`, verifica el hash, escribe en un
   temporal, fuerza la escritura, renombra y responde `file.stored`.
5. **PC apagada o fallo a medias.** El trabajo espera y se reintenta con espera
   creciente. La descarga reanuda desde el byte donde quedó.
6. **Tras el acuse** el Root borra la copia del buzón o la pasa a caché según
   la política.

La entrega es repetible sin daño: cada archivo lleva un id y un hash, y una PC
que ya lo tiene responde `file.stored` sin volver a bajarlo.

## Lectura: por partes

- **El listado sale del índice del Root.** No depende de ninguna PC.
- **El contenido se pide por rangos** (`GET /files/:id/content` con `Range`).
  El navegador ya lo hace con `<video>` y con las descargas.
- **Caché de bloques.** El Root parte cada archivo en bloques de 4 MB y guarda
  los que pasan por él (`cache_entries`, que ya tiene rango). Si tiene el
  bloque lo sirve; si no, lo pide a la PC dueña, lo reenvía y lo guarda.
- **Pedir un bloque a una PC sin puertos abiertos.** El Root manda `file.pull`
  por WebSocket con el rango y un id de traslado; la PC abre una petición HTTP
  al Root con esos bytes.
- **Latencia.** Lectura por adelantado de los bloques siguientes cuando es
  secuencial, y una sola petición a la PC cuando dos lectores piden el mismo
  bloque.

## Imágenes y vistas previas

- Miniatura (256 px) y vista previa mediana, generadas una vez por la PC dueña
  (`file_previews`).
- Guardadas en el Root por hash del contenido: la misma imagen pedida desde
  otra PC sale del Root sin tocar a la dueña.
- Servidas como inmutables con el hash en el nombre, para que el navegador y la
  app no las vuelvan a pedir.
- Se invalidan por versión y hash, no por fecha.

## Canal de control PC → Root

Un WebSocket que siempre abre la PC, con reconexión y latido cada 30 s. Mismo
sobre para todos los mensajes: `{ "type", "id", "data" }`, respondido con `ack`
y el mismo `id`.

| Dirección | Tipo | Para qué |
| --- | --- | --- |
| PC → Root | `hello` | Versión del protocolo, sistema, espacios y espacio libre |
| PC → Root | `index.delta` | Archivos nuevos, borrados o movidos desde el último confirmado |
| Root → PC | `file.available` | Hay un archivo para ti (id, tamaño, sha256) |
| PC → Root | `file.stored` | Guardado y verificado |
| PC → Root | `file.failed` | No se pudo esta vez, con su código y si conviene esperar, reintentar o no |
| Root → PC | `file.pull` | Envíame este rango de este archivo |

El índice se sincroniza por número de cambio: la PC numera sus cambios
(`file_changes`) y envía solo los posteriores al último que el Root confirmó.

## Fases

Cada fase se entrega con sus tests y sin romper lo anterior.

### Fase 1. Subida reanudable al buzón del Root

**Hecha.** Vive en `app/api/src/modules/uploads/`; el README la documenta en
«Subida de archivos», con sus límites.

- `POST/HEAD/PATCH/DELETE /uploads` (tus) en el Root.
- Validación previa contra el espacio destino y reserva de espacio.
- Hash SHA-256 al completar; el archivo pasa de `uploads` a `mailbox`.
- Limpieza de subidas abandonadas.

Hecho cuando: una subida cortada a la mitad se reanuda y termina con el mismo
hash; una que no cabe se rechaza antes del primer byte; dos subidas
simultáneas no superan la cuota; nada se escribe fuera de `STORAGE_ROOT`.

### Fase 2. Canal de control y entrega al destino

**Hecha.** El canal vive en `app/api/src/modules/control/`, la cola de entrega
en `app/api/src/modules/deliveries/` y la escritura en el espacio en
`app/api/src/space/incoming.ts`; el README la documenta en «Entrega de
archivos», con sus límites.

- WebSocket PC → Root con `hello`, `ack`, reconexión y latido.
- Trabajo de entrega con reintentos; `file.available` y `file.stored`.
- En la PC: descarga con `Range`, verificación, temporal y renombrado dentro
  del espacio. Hoy solo el contenedor del espacio ve la carpeta, así que la
  escritura la hace el agente del espacio.
- Cada oferta lleva el id de su intento, y solo el informe de ese intento lo
  termina.

Hecho cuando: un archivo subido con la PC destino apagada se entrega al
encenderla; una entrega cortada reanuda; repetir la entrega no duplica el
archivo; una ruta con `../` o un enlace simbólico se rechaza.

Un enlace en una carpeta del camino o en `.cubik-incoming` se rechaza
(`path_symlink`). Uno con el nombre del archivo es de la persona: no se sigue
ni se pisa, y la entrega toma el nombre numerado (`Nombre (2).ext`).

Resuelve los dos límites de la fase 1: el destino puede ser un espacio de otra
PC (el Root lo conoce por su último `hello`, aunque esté apagada) y el archivo
sale del buzón al entregarse. Límites que quedan:

- La PC se identifica solo por su dirección de Tailscale; sin credenciales por
  dispositivo.
- La copia del buzón se borra tras el acuse; la caché llega en la fase 4.
- Un trabajo que agotó sus intentos o tuvo un error definitivo deja el archivo
  en el buzón y no se puede reintentar ni descartar desde la web. Lo que llegó
  al espacio se borra al renunciar el Root, o a los 7 días sin tocarse si el
  aviso no llegó.
- El Root aún no lista los espacios de las otras PCs (fase 3).
- El agente comprueba la ruta antes de escribir, pero sin abrir relativo a una
  carpeta ya abierta: un cambio de carpeta por enlace en ese instante no se ve.
  El alcance es el contenedor del espacio, no el equipo: solo tiene montada
  la carpeta del espacio y su sistema de archivos es de solo lectura, así que
  un enlace hacia fuera no llega a otra carpeta del equipo.
- `.cubik-incoming` queda visible en la carpeta del espacio.
- Los espacios se rehacen al arrancar el Root cuando el código de su agente
  cambió; si rehacer uno falla del todo, queda anotado en
  `space-rebuilds.json` y el siguiente arranque lo vuelve a crear con la
  misma carpeta, configuración y secreto.
- El Root acepta `file.stored` de cualquier intento del equipo destino, no
  solo del que está en curso: el archivo ya está guardado y verificado allá,
  y rechazarlo lo dejaría en el buzón para siempre. Un `file.failed` sí debe
  nombrar el intento en curso.
- Probado con tests de servicio con dobles del túnel de Tailscale; falta
  probarlo entre dos equipos reales.

### Fase 3. Índice y listado

**Hecha.** El índice vive en `app/api/src/modules/files/`; el agente que ve la
carpeta recorre el Space y el README documenta los endpoints y el protocolo.

- `index.delta` lleva `epoch` y un cursor creciente por Space. El cambio
  pendiente se guarda antes de enviarse, se repite tras reconectar y solo se
  avanza con el cursor confirmado por el Root. Si el Root perdió el cursor,
  detecta un salto o conserva un manifiesto anterior a medias, el miembro
  descarta lo pendiente y reinicia con un `epoch` nuevo y un índice completo.
  Los índices grandes se parten en mensajes menores de 128 KB y `complete`
  marca el último. Más de 500.000 archivos reciben `index_limit_exceeded` y
  esperan al siguiente reescaneo completo.
- Un reescaneo completo cada 15 minutos reconcilia borrados, renombres y
  cambios externos. No sigue enlaces simbólicos y omite `.cubik-incoming`.
- `GET /files` lista el índice con filtro por Space y paginación;
  `GET /files/storages` reúne los Spaces del Root y de los miembros, con el
  nombre de su computadora.
- Cada archivo informa `live`, `cached`, `preview` o `unavailable`. Como la
  caché y las vistas previas llegan después, ahora solo se producen `live` y
  `unavailable`.
- La cuota de subida suma lo ya indexado, lo reservado y lo que espera en el
  buzón. `file.stored` indexa y libera la reserva en una sola transacción. La
  pantalla Archivos usa los endpoints reales y se actualiza con
  `files.changed`; un contador de revisión evita que un miembro descargue la
  primera página solo para detectar cambios.

Hecho cuando: un cursor repetido no duplica una versión y uno pendiente se
reanuda; el reescaneo corrige un borrado y un renombre; una entrega aparece en
la lista; los estados cambian al conectar o apagar el equipo; enlaces y
`.cubik-incoming` no entran; y un dispositivo ajeno se rechaza.

Límites que quedan:

- Los cambios se comparan por ruta, tamaño y fecha de modificación. Cambiar
  bytes conservando los tres valores no se detecta hasta el hash de lectura de
  la fase 4.
- Los cursores se guardan en JSON durable junto a la identidad; el catálogo
  usa las tablas existentes, sin migración.
- Falta probar el cursor y los estados entre dos computadoras reales por
  Tailscale; los tests usan carpetas, agentes, base de datos y reconexiones
  reales dentro de un solo proceso.
- El recorrido completo corre cada minuto y guarda la lista en memoria; un
  Space con cientos de miles de archivos será lento. La pantalla también pide
  todas las páginas y renderiza todas las filas, sin virtualización.
- Los archivos de un Space eliminado o un dispositivo revocado se ocultan,
  pero sus filas históricas no se borran de SQLite.
- Una carpeta cambiada por un enlace durante el recorrido queda confinada al
  contenedor del Space, como la misma carrera documentada en la fase 2.
- Un escaneo que vea una entrega antes de `file.stored` puede contar por un
  instante tanto su reserva como su fila indexada. Solo produce un rechazo
  conservador de subida; al confirmar se unifica la entrada y se libera la
  reserva atómicamente.

### Fase 4. Lectura por rangos y caché de bloques

**Hecha.** La lectura y la caché viven en `app/api/src/modules/files/`; el
agente del Space aporta la lectura confinada y el README documenta endpoints,
mensajes, códigos y límites.

- `GET /files/:id/content` responde 200/206 con rangos, tipo y disposición
  seguros. En un miembro, el dashboard lo lee como stream a través de su Root.
- Cada versión se divide en bloques de 4 MiB bajo `STORAGE_ROOT/cache`. Se
  verifican con SHA-256, se escriben en temporal, se fuerzan y se renombran.
- Un bloque ausente se lee por el agente local o se pide a la PC dueña con
  `file.pull`; la PC devuelve los bytes por HTTP. Dos lectores comparten el
  mismo pull, un corte se reintenta y hay tiempo y concurrencia acotados.
- La expulsión es LRU, respeta bloques en uso y una versión nueva invalida la
  anterior. Sin la dueña se sirve lo cacheado; el listado dice `cached` solo si
  está cacheado el archivo completo.
- La UI descarga y muestra imágenes, audio y video con elementos nativos.

Hecho cuando: un video se reproduce y permite saltar sin bajar el archivo
entero; con la PC apagada se sirve lo que hay en caché; dos lectores del mismo
bloque provocan una sola petición a la PC.

Límites que quedan:

- Falta comprobar reproducción y seek en un navegador y el traslado por
  Tailscale entre dos computadoras reales; los tests usan agentes, carpetas,
  SQLite, streams y dobles del canal en un solo equipo.
- Se atiende el primer rango de una petición; no hay respuesta multipart. No
  hay precarga deliberada, pero el búfer del stream puede pedir como máximo un
  bloque siguiente antes de observar el cierre. Un pull ya iniciado termina y
  deja su bloque en caché.
- Una versión se identifica por tamaño y fecha de modificación. Si un programa
  cambia bytes conservando ambos valores durante una lectura, se pueden servir
  bloques de antes y después del cambio.
- Una caché parcial aparece `unavailable`, aunque sus bloques presentes sí se
  sirven. `cached` significa que está la versión completa.
- Si todos los bloques candidatos están en uso, la caché puede superar el
  límite mientras terminan esas lecturas y vuelve a expulsar al liberarlos.
- No hay archivos fijados: `pinned_files` exige un usuario autenticado y aún
  no existe login. No se asigna el pin al primer usuario fingiendo identidad.

### Fase 5. Miniaturas y vistas previas

**Hecha.** La generación vive en el agente del Space y el almacenamiento y la
entrega en `app/api/src/modules/files/file-preview.service.ts`; el README
documenta endpoints, códigos y límites.

- JPEG, PNG, WebP y el primer cuadro de GIF se convierten bajo demanda a WebP,
  en variantes de 256 y 1280 px, sin metadatos, orientadas y sin ampliar.
- Cada trabajo corre en un hijo con 20 s, 50 MiB de entrada, 40 millones de
  píxeles, heap V8 de 128 MiB y vigilancia RSS de 512 MiB. Esta última no es un
  límite del sistema operativo. El agente Linux verifica el descriptor abierto
  mediante `/proc/self/fd` y no sigue rutas que salgan del Space.
- El Root pide la generación al dueño por control y recibe los bytes por HTTP.
  Verifica SHA-256 y la estructura WebP sin decodificar, fuerza el temporal y
  registra solo si la versión sigue siendo actual.
- Dos lectores comparten generación. Hay dos trabajos simultáneos y 32 en cola
  por computadora; el exceso recibe `preview_busy` (503). El almacén tiene un
  tope fijo de 1 GiB y expulsa la vista más antigua primero.
- `GET /files` entrega una versión opaca. La UI la añade a la URL; esa versión
  recibe caché inmutable, las demás `no-cache`, y ETag permite responder 304.
- Una versión nueva o un archivo borrado quita sus previews. Sin el dueño se
  sirve lo almacenado y el listado usa `preview` cuando falta el original.
- La UI pide solo formatos compatibles, carga miniaturas perezosas y el visor
  cae al original o al icono cuando falla la vista mediana.

Los tests cubren generación, caché, trabajo compartido, cabeceras HTTP, hash y
WebP inválidos, dueño apagado, timeout, memoria, formatos, píxeles, enlaces,
autorización, colas, carreras, invalidación, huella y recuperación. No se ha
probado dentro de un contenedor real ni entre dos computadoras por Tailscale.

## Criterios de calidad para todas las fases

- Hash verificado en cada salto. Escritura en temporal, forzada a disco y
  renombrada.
- Toda operación repetible sin daño, identificada por id y hash.
- Rutas resueltas y comprobadas contra la carpeta del espacio. Nunca se siguen
  enlaces simbólicos.
- Límites: subidas simultáneas por equipo, tamaño del buzón y de la caché. Al
  llenarse se rechaza con un motivo claro.
- Tests de servicio con cortes simulados en cada tramo, al estilo de
  `app/api/tests/services/`.
- README actualizado en cada fase.

## Decisiones pendientes

- **Quién sube.** Hoy no hay login ni credenciales por dispositivo. Las rutas
  nuevas necesitan saber qué equipo llama; mientras tanto solo se aceptan
  desde el propio equipo o desde la red privada, identificadas por Tailscale.
- **Buzón activo o no por defecto** (pendiente también en el documento de
  diseño).
- **Video que el navegador no reproduce** (MKV, HEVC): queda fuera hasta que
  exista la vista previa reducida.
