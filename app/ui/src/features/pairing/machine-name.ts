import { HttpError } from '@/shared/lib/http'
import { messageOf } from '@/shared/lib/resource'

/**
 * Turns what a person types into a name Tailscale takes as it is: lower case
 * letters, digits and hyphens. «Laptop de Ana» becomes `laptop-de-ana`. Empty
 * when nothing usable is left.
 */
export function toMachineName(text: string): string {
  return (
    text
      // Splits «á» into «a» and its accent, so the accent can be dropped.
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+/, '')
      .slice(0, 63)
      .replace(/-+$/, '')
  )
}

// Keyed by the `code` the backend answers with.
const PROBLEMS: Record<string, string> = {
  local_only: 'El nombre solo se cambia desde el propio equipo, abriendo Cubik en él.',
  not_editable: 'En esta instalación el nombre no se puede cambiar desde aquí.',
  name_not_applied:
    'El nombre quedó guardado, pero Tailscale tarda en aplicarlo. Espera unos segundos.',
}

export function machineNameProblemOf(error: unknown): string {
  const code =
    error instanceof HttpError && typeof error.body === 'object' && error.body !== null
      ? (error.body as { code?: unknown }).code
      : undefined

  return (typeof code === 'string' && PROBLEMS[code]) || messageOf(error)
}
