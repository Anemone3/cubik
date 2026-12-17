import { HttpError } from '@/shared/lib/http'
import { messageOf } from '@/shared/lib/resource'

import type { FileKind, SpaceOptions, SpaceState } from './spaces.api'

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  images: 'Imágenes',
  videos: 'Videos',
  audio: 'Audio',
  documents: 'Documentos',
  archives: 'Comprimidos',
  other: 'Otros',
}

export const SPACE_STATE_LABELS: Record<SpaceState, string> = {
  starting: 'Iniciando',
  ready: 'Activo',
  stopped: 'Detenido',
  failed: 'Con error',
}

// Keyed by the `code` the Root answers with. The Root names the problem; this
// is the one place that words it.
const PROBLEMS: Record<string, string> = {
  not_configured: 'Primero configura tu cubículo.',
  unsupported_os: 'Cubik todavía no puede crear espacios en este sistema operativo.',
  docker_unavailable: 'Cubik no puede hablar con Docker. Comprueba que esté en marcha.',
  path_not_absolute: 'Escribe la ruta completa de la carpeta, empezando por «/».',
  path_invalid: 'La ruta tiene caracteres que no son válidos.',
  path_too_broad:
    'Esa carpeta abarca demasiado. Usa una carpeta dentro de ella, por ejemplo una llamada «Cubik».',
  path_hidden: 'No se pueden usar carpetas ocultas, las que empiezan con un punto.',
  path_system: 'Esa carpeta es del sistema. Elige otra, por ejemplo dentro de tus documentos.',
  path_in_use: 'Esa carpeta ya pertenece a otro espacio.',
  folder_missing: 'La carpeta no existe todavía. Cubik puede crearla por ti.',
  folder_not_created:
    'Cubik no pudo crear la carpeta. Créala tú en este equipo y vuelve a intentarlo.',
  folder_not_allowed: 'Docker no tiene permiso para usar esa carpeta.',
  space_not_found: 'Ese espacio ya no existe.',
  docker_failed: 'Docker no pudo crear el espacio.',
  not_a_member: 'Este equipo no está unido a ningún Root.',
  root_unreachable:
    'El Root no responde ahora. Sus espacios aparecerán cuando vuelva a estar conectado.',
  root_answer_invalid:
    'El Root respondió algo que este equipo no entiende. Comprueba que los dos tengan la misma versión de Cubik.',
}

// Where Windows needs other words: its paths are written differently.
const WINDOWS_PROBLEMS: Record<string, string> = {
  folder_unavailable:
    'Docker no encuentra la carpeta o no tiene acceso. Si no existe, Cubik puede crearla por ti.',
  folder_not_allowed:
    'Docker no puede acceder a la carpeta. Revisa las carpetas compartidas en Docker Desktop y las rutas permitidas en Cubik.',
  path_not_absolute:
    'Escribe la ruta completa de la carpeta, empezando por la letra del disco, por ejemplo «C:\\Users\\tu-nombre\\Cubik».',
  path_hidden:
    'No se pueden usar carpetas ocultas (las que empiezan con un punto) ni la carpeta AppData.',
}

/** How the folder field reads on each system. */
export const FOLDER_FIELD: Record<SpaceOptions['hostOs'], { placeholder: string }> = {
  linux: { placeholder: '/home/usuario/Cubik' },
  windows: { placeholder: 'C:\\Users\\usuario\\Cubik' },
  macos: { placeholder: '/Users/usuario/Cubik' },
}

/** The `code` the Root named the failure with, when it named one. */
export function spaceProblemCodeOf(error: unknown): string | undefined {
  const code =
    error instanceof HttpError && typeof error.body === 'object' && error.body !== null
      ? (error.body as { code?: unknown }).code
      : undefined

  return typeof code === 'string' ? code : undefined
}

export function spaceProblemOf(error: unknown, options?: SpaceOptions): string {
  const code = spaceProblemCodeOf(error)

  if (code === 'path_outside_roots') {
    const roots = options?.allowedRoots.join(', ')

    return roots
      ? `Esa carpeta está fuera de los lugares permitidos. Elige una dentro de: ${roots}.`
      : 'Esa carpeta está fuera de los lugares permitidos.'
  }

  if (!code) return messageOf(error)

  return (
    (options?.hostOs === 'windows' && WINDOWS_PROBLEMS[code]) || PROBLEMS[code] || messageOf(error)
  )
}
