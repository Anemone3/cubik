import { deleteResource, getJson, HttpError, postJson, putJson } from '@/shared/lib/http'
import { messageOf } from '@/shared/lib/resource'

import type {
  CloudAuthorization,
  CloudAuthorizationState,
  CloudProviderId,
  CloudSyncSettings,
  CloudUsage,
  CloudView,
} from './cloud.models'

/**
 * The Root keeps the configuration and its secrets. A secret goes in and never
 * comes back: the answers only say that a connection exists. All of it works
 * only from the Root's own machine.
 */
export function getCloud(): Promise<CloudView> {
  return getJson<CloudView>('/cloud')
}

export interface CloudConnectionInput {
  provider: CloudProviderId
  /** A secret left out keeps the one the Root already has. */
  credentials: Record<string, string>
  remoteFolder: string
}

export function saveCloudConnection(input: CloudConnectionInput): Promise<CloudView> {
  return putJson<CloudView>('/cloud/connection', input)
}

/** Forgets the provider on the Root and takes back the permission it gave. */
export async function disconnectCloud(): Promise<void> {
  await deleteResource('/cloud/connection')
}

export function saveCloudSync(sync: CloudSyncSettings): Promise<CloudView> {
  return putJson<CloudView>('/cloud/sync', sync)
}

/** Asks for the code the person types at the provider. */
export function startCloudAuthorization(): Promise<CloudAuthorization> {
  return postJson<CloudAuthorization>('/cloud/authorization', {})
}

export async function checkCloudAuthorization(): Promise<CloudAuthorizationState> {
  return (await getJson<{ state: CloudAuthorizationState }>('/cloud/authorization')).state
}

/**
 * The key the backups are encrypted with, made the first time it is asked
 * for. Shown so the person keeps a copy: without it a backup cannot be opened.
 */
export async function getRecoveryKey(): Promise<string> {
  return (await postJson<{ recoveryKey: string }>('/cloud/recovery-key', {})).recoveryKey
}

/** Starts backing up one Space. How it went shows up in the configuration. */
export async function startBackup(spaceId: string): Promise<void> {
  await postJson<{ started: boolean }>(`/cloud/backups/${spaceId}`, {})
}

/** Whose account it is and how full, asked of the provider right now. */
export function getCloudUsage(): Promise<CloudUsage> {
  return getJson<CloudUsage>('/cloud/usage')
}

// Keyed by the `code` the Root answers with. It names the problem; this is the
// one place that words it.
const PROBLEMS: Record<string, string> = {
  local_only:
    'El respaldo solo se configura desde el propio equipo. Abre Cubik allí, en http://localhost:8080.',
  machine_not_configured: 'Primero termina la configuración inicial de este equipo.',
  recovery_key_missing: 'Primero crea y guarda la clave de recuperación.',
  backup_running: 'Ese espacio ya se está respaldando.',
  space_not_found: 'Ese espacio ya no existe.',
  docker_unavailable: 'Cubik no puede hablar con Docker. Comprueba que esté en marcha.',
  provider_not_supported: 'Ese proveedor todavía no se puede conectar.',
  credentials_incomplete: 'Faltan el ID de cliente o el secreto de cliente.',
  not_configured: 'Primero guarda la conexión.',
  not_authorized: 'Falta autorizar al Root en el proveedor.',
  authorization_revoked:
    'El permiso ya no vale: se retiró en Google o caducó. Autoriza al Root otra vez.',
  provider_unreachable:
    'El Root no pudo hablar con el proveedor. Comprueba su conexión a Internet.',
}

export function cloudProblemOf(error: unknown): string {
  const body =
    error instanceof HttpError && typeof error.body === 'object' && error.body !== null
      ? (error.body as { code?: unknown; message?: unknown })
      : null

  // What the provider itself said is the useful part, and it holds no secret.
  if (body?.code === 'provider_refused' && typeof body.message === 'string') {
    return `El proveedor rechazó la petición. ${body.message}`
  }

  return (typeof body?.code === 'string' && PROBLEMS[body.code]) || messageOf(error)
}
