import type { FileEntry, Storage } from './files.models'

/**
 * Sample data, shaped like what the backend will answer. It exists so the
 * screens can be built before the Root lists files; nothing here is real, and
 * the screen that shows it says so.
 */
const GB = 1024 ** 3
const MB = 1024 ** 2
const DAY = 86_400_000
/** 16 Dec 2026. Fixed, so the sample does not change between visits. */
const TODAY = 1_797_465_600_000

export const SAMPLE_STORAGES: Storage[] = [
  {
    id: 'a25aaa321ffe',
    name: 'Fotos',
    deviceName: 'cubik-root',
    state: 'ready',
    allowedKinds: ['images', 'videos'],
    quotaBytes: 10 * GB,
    availableBytes: 412 * GB,
  },
  {
    id: 'b71c09d4e2a0',
    name: 'Documentos',
    deviceName: 'cubik-root',
    state: 'ready',
    allowedKinds: ['documents', 'archives'],
    quotaBytes: 2 * GB,
    availableBytes: 412 * GB,
  },
  {
    id: 'c3f0e8a1b955',
    name: 'Laptop',
    deviceName: 'laptop-de-ana',
    state: 'ready',
    allowedKinds: [],
    quotaBytes: 5 * GB,
    availableBytes: 96 * GB,
  },
]

type Row = [
  storageId: string,
  folder: string,
  name: string,
  kind: FileEntry['kind'],
  mimeType: string,
  sizeBytes: number,
  uploadedDaysAgo: number,
  modifiedDaysAgo: number,
]

const ROWS: Row[] = [
  [
    'a25aaa321ffe',
    'Viajes/Cusco',
    'Machu Picchu amanecer.heic',
    'images',
    'image/heic',
    4.2 * MB,
    2,
    2,
  ],
  ['a25aaa321ffe', 'Viajes/Cusco', 'Valle Sagrado.jpg', 'images', 'image/jpeg', 6.8 * MB, 2, 2],
  [
    'a25aaa321ffe',
    'Viajes/Cusco',
    'Tren a Aguas Calientes.mp4',
    'videos',
    'video/mp4',
    1.9 * GB,
    2,
    2,
  ],
  [
    'a25aaa321ffe',
    'Familia',
    'Cumpleaños de mamá.mov',
    'videos',
    'video/quicktime',
    3.4 * GB,
    21,
    21,
  ],
  ['a25aaa321ffe', 'Familia', 'Navidad 2025.jpg', 'images', 'image/jpeg', 5.1 * MB, 350, 350],
  ['a25aaa321ffe', '', 'Captura de pantalla.png', 'images', 'image/png', 820 * 1024, 0, 0],
  [
    'b71c09d4e2a0',
    'Trabajo',
    'Contrato de alquiler.pdf',
    'documents',
    'application/pdf',
    1.4 * MB,
    40,
    40,
  ],
  [
    'b71c09d4e2a0',
    'Trabajo',
    'Presupuesto 2027.xlsx',
    'documents',
    'application/vnd.ms-excel',
    310 * 1024,
    5,
    1,
  ],
  [
    'b71c09d4e2a0',
    'Trabajo',
    'Propuesta cliente.docx',
    'documents',
    'application/msword',
    2.2 * MB,
    9,
    3,
  ],
  [
    'b71c09d4e2a0',
    'Respaldos',
    'Sitio web 2026-11.zip',
    'archives',
    'application/zip',
    740 * MB,
    30,
    30,
  ],
  ['b71c09d4e2a0', '', 'Notas.txt', 'documents', 'text/plain', 4 * 1024, 1, 0],
  ['c3f0e8a1b955', 'Música', 'Canción de cuna.flac', 'audio', 'audio/flac', 38 * MB, 12, 12],
  ['c3f0e8a1b955', 'Música', 'Entrevista radio.mp3', 'audio', 'audio/mpeg', 54 * MB, 60, 60],
  [
    'c3f0e8a1b955',
    'Proyectos',
    'Maqueta casa.blend',
    'other',
    'application/octet-stream',
    410 * MB,
    7,
    4,
  ],
  ['c3f0e8a1b955', 'Proyectos', 'Fuentes.tar.gz', 'archives', 'application/gzip', 96 * MB, 7, 7],
  ['c3f0e8a1b955', '', 'Clase de guitarra.mkv', 'videos', 'video/x-matroska', 2.6 * GB, 3, 3],
]

export const SAMPLE_FILES: FileEntry[] = ROWS.map(
  ([storageId, folder, name, kind, mimeType, sizeBytes, uploaded, modified], index) => ({
    id: `sample-${index + 1}`,
    storageId,
    folder,
    name,
    extension: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : null,
    kind,
    mimeType,
    sizeBytes: Math.round(sizeBytes),
    uploadedAt: TODAY - uploaded * DAY,
    modifiedAt: TODAY - modified * DAY,
  }),
)
