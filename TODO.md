# Pendientes de Cubik

Todo lo que falta, comparando el código con el documento de diseño
(«Cubículo», noviembre 2026) y con el plan de `docs/file-movement.md`. Las
referencias «§N» son secciones del documento de diseño. Actualizado el
2026-12-17, sobre la rama `file-movement`.

## 0. Cerrar lo que está abierto

- [ ] **Comprobar `sharp` dentro del contenedor del espacio.** Las miniaturas
      se generan ahí. Nadie ha arrancado un contenedor real para confirmar que
      el binario nativo está en la imagen; si falta, ninguna miniatura
      funciona.
- [ ] **Llaves de prueba en el repositorio.** `app/api/tests/fixtures/tls`
      tiene tres llaves privadas para nombres `.invalid`. No protegen nada,
      pero GitHub puede avisar al subirlas. Decidir si se generan al correr
      los tests.

## 1. Pruebas que nunca se hicieron en real

Todo el movimiento de archivos se probó con tests de servicio en un solo
equipo. Falta:

- [ ] Subida, entrega, índice, lectura y miniaturas **entre dos computadoras
      reales** por Tailscale (Root y miembro).
- [ ] Reproducir un video y saltar dentro de él **en un navegador**, y ver la
      tabla con miniaturas.
- [ ] **Rehacer espacios al arrancar** contra Docker real. Solo se probó con un
      Docker simulado, y le pasará a los espacios existentes en el próximo
      `make up`.
- [ ] Una subida completa a través del dashboard (nginx) en un Root real,
      incluida una grande a través de un miembro para medir el tiempo de hash
      y confirmar el cierre dentro de los 10 minutos.
- [ ] Respaldo con rclone contra **Google Drive real** (permiso `drive.file`
      en el flujo de código para dispositivos) y un respaldo completo por el
      stack en marcha.
- [ ] Root en un **VPS sin pantalla**.
- [ ] La comprobación de la entrada por Tailscale desde un **segundo equipo**.

## 2. Archivos

### En el dashboard

- [ ] Al subir, elegir solo el espacio con más sitio libre (§4). Hoy se elige
      un espacio concreto.
- [ ] Pausar una subida, y seguirla tras cerrar la pestaña sin volver a
      elegir el archivo.
- [ ] Descargar y compartir lo seleccionado. Esos dos botones siguen
      deshabilitados; enviar la selección a la papelera ya funciona.
- [ ] Búsqueda por tipo y fecha (§4). Hoy solo por nombre, en el navegador.
- [ ] Virtualizar la lista: la pantalla pide todas las páginas y dibuja todas
      las filas.
- [ ] Mostrar la fecha de la copia en caché (§8).

### En el Root

- [ ] **Guardar la orden de descarte para un destino apagado.** Hoy lo
      recibido a medias en un equipo apagado, o con una versión anterior, se
      queda hasta el barrido de 7 días.
- [ ] Mostrar las entregas descartadas. Hoy desaparecen de la lista.
- [ ] Descartar un envío al que le falta su trabajo de entrega. Hoy responde
      `delivery_in_progress` y no libera nada hasta el siguiente arranque,
      que rehace el trabajo. Solo pasa si la fila se perdió.
- [ ] Tiempos de espera largos de nginx solo para `/api/uploads`. Hoy los
      600 s valen para toda la API.
- [ ] Aplicar la **cantidad máxima de archivos** de un espacio. Se guarda y no
      se usa.
- [ ] Límite de tamaño del buzón y de subidas simultáneas por equipo.
- [ ] Decidir si el buzón es opcional y su valor por defecto (§15).
- [ ] Pasar a la caché lo que se entrega, en vez de borrarlo del buzón y
      volver a traerlo en la primera lectura.
- [ ] **Política de caché** (§8): guardar recientes por días, carpetas
      fijadas, versiones por archivo. Hoy solo hay un límite de tamaño, sin
      ajuste en la web.
- [ ] **Archivos fijados.** `pinned_files` exige un usuario; depende del login.
- [ ] Lectura por adelantado en lecturas secuenciales, y respuestas con varios
      rangos.
- [ ] **Vaciar la papelera** de forma explícita y segura.
- [ ] **Retención configurable** y purga automática de la papelera (§4).
- [ ] Operar sobre carpetas: renombrar, mover, papelera y restaurar.
- [ ] Mover archivos entre Spaces, con copia verificada antes de retirar el origen.
- [ ] Borrar de SQLite las filas de un espacio eliminado o de un dispositivo
      revocado. Hoy solo se ocultan.
- [ ] Compactar tombstones internos `gone:<uuid>` y su historial cuando ya no
      hagan falta para reconciliar escaneos atrasados.

### En el agente del espacio

- [ ] **Probar renombrar, mover, papelera y restaurar en un equipo real**, con
      archivos de prueba, antes de usarlo con archivos que importen. Solo
      tiene tests sobre carpetas temporales.
- [ ] Mover sin las carreras que quedan, con llamadas que Node no ofrece
      (`renameat2` sin reemplazo y operaciones relativas a una carpeta
      abierta). Hoy se cubren apartando cada nombre antes de soltarlo; los
      límites están en el README, «Operaciones sobre archivos».
- [ ] Tiempo límite en las operaciones de disco: una carpeta montada que no
      responde detiene la cola de su Space.
- [ ] Limpiar las carpetas vacías que queden en `.cubik-staging`.
- [ ] **Vigilar la carpeta** en vez de recorrerla entera cada minuto (§13,
      `chokidar`). Con cientos de miles de archivos el recorrido es lento.
- [ ] **Hash del contenido en el índice**, calculado después con prioridad
      baja (§11). Sin él, un cambio que conserve tamaño y fecha no se detecta
      y una lectura puede mezclar bloques de dos versiones.
- [ ] **Conflictos** por hash y número de versión, conservando los dos
      archivos (§10). Las tablas `sync_conflicts`, `sync_generations`,
      `sync_scans` y `file_changes` existen y no se usan.
- [ ] Normalizar nombres entre sistemas: caracteres prohibidos en Windows,
      rutas largas, mayúsculas y Unicode NFC/NFD (§10).
- [ ] Sacar `.cubik-incoming` de la vista de la persona.
- [ ] Carrera del enlace simbólico al escribir una entrega: Node no abre
      relativo a una carpeta ya abierta. Queda confinada al contenedor.

### Miniaturas y vistas previas

- [ ] PDF (primera página) y video (un fotograma) (§8). Exigen Poppler y
      ffmpeg en la imagen.
- [ ] Vista previa de video en calidad reducida, y video que el navegador no
      reproduce (MKV, HEVC).
- [ ] Recordar los rechazos entre reinicios. Hoy se reintentan tras reiniciar.
- [ ] Ajuste en la web para el tope de 1 GiB de miniaturas.
- [ ] Límite de memoria impuesto por el sistema operativo para el proceso que
      genera. Hoy es vigilancia: se mata sobre 512 MiB.

## 3. Login y seguridad (§10)

Nada de esto existe. Es la condición para cualquier modo público y para
varias cosas de arriba.

- [ ] **Cuenta de administrador** y sesión en la web.
- [ ] **Token inicial** aleatorio por instalación, con cambio obligatorio en
      el primer ingreso (§5).
- [ ] **Credencial por dispositivo**, revocable. Hoy un equipo se identifica
      solo por su dirección de Tailscale, y quitarlo de «Dispositivos» no le
      corta el acceso. Las tablas `device_credentials`, `pairing_tokens` y
      `user_identities` existen y no se usan.
- [ ] **Invitación de un solo uso** (URL, código y QR) para unir un equipo.
- [ ] Límite de intentos (`@nestjs/throttler`) y hash con argon2.
- [ ] Restringir `GET /system/status`, `/info` y `/resources` al propietario.
- [ ] Usuarios: invitar, revocar y ver sesiones abiertas (§4).
- [ ] El proxy de Docker no impide crear un contenedor privilegiado sin
      montajes.
- [ ] Secretos de `cloud.json` sin cifrar; los protege solo el volumen.
- [ ] Caché cifrada cuando el Root vive en un VPS ajeno.
- [ ] Freno contra ransomware: pausar si cambia más del 20 % en 10 minutos.
- [ ] Releases firmadas y segundo factor (v1.0 y después).

## 4. Respaldo (§9)

- [ ] **Restaurar desde la web.**
- [ ] Verificación semanal (`restic check`).
- [ ] Que el **Root coordine**: guardar horarios y destinos y ver el estado de
      cada computadora. Hoy cada equipo se configura solo.
- [ ] Otros destinos: Cloudflare R2, Backblaze B2, otra PC (`rest-server
      --append-only`) y disco USB.
- [ ] Respaldo de la base de datos del propio Root (Litestream).
- [ ] Condición «solo con corriente» y la clave de recuperación como QR.
- [ ] MEGA aparece deshabilitado en la pantalla y no está en el diseño:
      quitarlo o decidir cómo guardar su contraseña.
- [ ] La imagen trae restic 0.14 y rclone 1.60, las versiones antiguas de
      Debian.

## 5. Red y salida a Internet (§6)

- [ ] Elegir el modo de salida en la web. Hoy solo existe Tailscale privado.
- [ ] **Funnel.**
- [ ] **Cloudflare Tunnel** (necesita dominio; tus ya resuelve el corte de 100
      MB por petición). Depende del login.
- [ ] **Solo WiFi**: descubrimiento por mDNS y conexión directa cuando el Root
      no responde.
- [ ] Estrategia de espacios para **macOS**.
- [ ] El miembro pregunta a su Root por HTTP cada 5 s. El canal de control
      podría llevar esos avisos.

## 6. Diferencias de arquitectura con el diseño (§3, §5, §7)

- [ ] **Nodo de cada PC como servicio nativo**, con su web en
      `localhost:7777`. Hoy el miembro corre el mismo stack de Docker y los
      espacios son contenedores.
- [ ] Mensajes `config.reported` y `config.desired`.
- [ ] Copia firmada de la configuración en cada PC, **promover una PC a Root**
      y número de época.
- [ ] Que las PCs guarden los cambios del índice mientras el Root no responde.
      Hoy guardan solo el cambio pendiente de enviar.
- [ ] Formularios de ajustes generados desde el esquema zod.
- [ ] Contrato OpenAPI (`@nestjs/swagger`).
- [ ] Aviso claro cuando las versiones del Root y de un equipo no se
      entienden.

## 7. Lo que no está empezado

- [ ] **App Android** (§13): subir, explorar, estados y avisos.
- [ ] **Avisos** (§4): subida terminada, PC desconectada, respaldo fallido,
      poco espacio. UnifiedPush con ntfy.
- [ ] `install.sh` e `install.ps1` (§7). Hoy se instala con
      `docker compose up -d`.
- [ ] Diagnóstico sin datos privados, `SECURITY.md` y documentación completa
      (v1.0).
- [ ] GitHub Actions y releases. Va al final, por decisión.

## 8. Después de la v1 (§4)

- [ ] Carpetas compartidas con permisos.
- [ ] Búsqueda dentro de PDF y documentos.
- [ ] Subida automática de fotos del celular.
- [ ] Enlaces para compartir con caducidad.
- [ ] TOTP e inicio de sesión con proveedor externo.

## Decisiones pendientes

- **`file.stored` de un intento anterior.** El Root lo acepta, porque el
  archivo ya está guardado y verificado en el destino. Un revisor pidió
  exigir el intento en curso.
- **Buzón** activo o inactivo por defecto.
- **Licencia**: AGPL-3.0 o MIT/Apache-2.0.
- **Nombre** definitivo del proyecto y del paquete de Android.
- **Destino de respaldo** sugerido en el asistente.

## Orden sugerido

1. Probar todo entre dos equipos reales: subida, entrega, reintentar y
   descartar (secciones 0 y 1).
2. Renombrar, mover y borrar archivos desde el dashboard.
3. Login: administrador, token inicial y credencial por dispositivo.
4. Papelera, política de caché y archivos fijados.
5. Restaurar respaldos y los demás destinos.
6. Funnel y Cloudflare Tunnel.
7. App Android y avisos.
