import { HttpError } from '@/shared/lib/http'
import { messageOf } from '@/shared/lib/resource'

import type { RootLink } from './setup.api'

// Keyed by the `code` the backend answers with. It names the problem; this is
// the one place that words it.
const PROBLEMS: Record<string, string> = {
  already_configured: 'Este equipo ya está configurado.',
  url_invalid: 'Esa dirección no es válida. Escribe el nombre del Root en Tailscale.',
  tailscale_not_connected: 'Primero conecta este equipo a Tailscale, aquí arriba.',
  root_not_in_tailnet:
    'Ese equipo no está en tu red de Tailscale. Comprueba la dirección y que los dos equipos usen la misma cuenta.',
  root_is_this_machine: 'Esa dirección es la de este mismo equipo.',
  root_offline: 'El Root está en tu red de Tailscale, pero ahora mismo está desconectado.',
  root_unreachable:
    'El Root está conectado a Tailscale, pero Cubik no respondió. Comprueba en el Root que Tailscale tenga HTTPS activado.',
  not_a_cubik_root: 'En esa dirección no hay un Root de Cubik.',
  root_not_configured: 'Ese Root todavía no tiene su cubículo configurado. Termina primero allí.',
  registration_refused: 'El Root no aceptó este equipo. Vuelve a intentarlo.',
  not_a_member: 'Este equipo ya no pertenece a ningún cubículo.',
  local_only:
    'Solo se puede salir del cubículo desde el propio equipo. Abre Cubik allí, en http://localhost:8080.',
}

/**
 * How the link with the Root is doing, in words: the first thing that is
 * wrong, from this machine outwards. `null` while it is not known yet.
 */
export function rootLinkStatusOf(
  link: RootLink | undefined,
): { ok: boolean; title: string } | null {
  if (!link) return null
  if (!link.tailscaleConnected) {
    return { ok: false, title: 'Este equipo no está conectado a Tailscale' }
  }
  if (link.rootOnline === false) {
    return { ok: false, title: 'El Root está desconectado de Tailscale' }
  }
  if (!link.reachable) return { ok: false, title: 'El Root no responde' }

  return { ok: true, title: 'Conectado al Root' }
}

export function joinProblemOf(error: unknown): string {
  const code =
    error instanceof HttpError && typeof error.body === 'object' && error.body !== null
      ? (error.body as { code?: unknown }).code
      : undefined

  return (typeof code === 'string' && PROBLEMS[code]) || messageOf(error)
}
