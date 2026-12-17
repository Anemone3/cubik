import { apiUrl, deleteResource, getJson, HttpError, postJson, putJson } from '@/shared/lib/http'

export type FileKind = 'images' | 'videos' | 'audio' | 'documents' | 'archives' | 'other'

/** What a Space is. Chosen once, when it is created. */
export interface SpaceSettings {
  name: string
  /** Folder on the machine where Cubik runs. */
  path: string
  /** Empty means any kind of file. */
  allowedKinds: FileKind[]
  /** `null` means no limit. */
  maxBytes: number | null
  maxFiles: number | null
  maxFileBytes: number | null
}

export interface SpaceInput extends SpaceSettings {
  /** Create the folder when it does not exist, instead of being refused. */
  createFolder?: boolean
}

export type SpaceState = 'starting' | 'ready' | 'stopped' | 'failed'

export interface Space extends SpaceSettings {
  id: string
  state: SpaceState
  createdAt: number
  /** `null` unless the Space is ready. */
  usage: { entries: number; totalBytes: number; availableBytes: number } | null
}

export interface SpaceOptions {
  hostOs: 'linux' | 'windows' | 'macos'
  /** `false` while Cubik has no way to pick folders on this operating system. */
  supported: boolean
  dockerAvailable: boolean
  suggestedPath: string | null
  allowedRoots: string[]
  fileKinds: FileKind[]
}

export function getSpaceOptions(): Promise<SpaceOptions> {
  return getJson<SpaceOptions>('/spaces/options')
}

export function listSpaces(): Promise<Space[]> {
  return getJson<Space[]>('/spaces')
}

/**
 * Only a member has them: the Spaces of the Root it joined, as the Root
 * answers right now. They are read here and managed on the Root.
 */
export function listRootSpaces(): Promise<Space[]> {
  return getJson<Space[]>('/spaces/root')
}

export function createSpace(input: SpaceInput): Promise<Space> {
  return postJson<Space>('/spaces', input)
}

/** What can change after a Space exists: everything but its folder. */
export type SpaceUpdate = Omit<SpaceSettings, 'path'>

/** The Space restarts to take the change, which lasts about a second. */
export function updateSpace(id: string, input: SpaceUpdate): Promise<Space> {
  return putJson<Space>(`/spaces/${id}`, input)
}

/** Removes the Space from Cubik. Its folder and files stay on the disk. */
export function deleteSpace(id: string): Promise<void> {
  return deleteResource(`/spaces/${id}`)
}

/**
 * Reads the Space's log as it is written: what it printed so far, then each new
 * line. Resolves when the Space stops or `signal` aborts.
 */
export async function followSpaceLogs(
  id: string,
  onLine: (line: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(apiUrl(`/spaces/${id}/logs`), { signal })

  if (!response.ok || !response.body) {
    throw new HttpError(response.status, null, 'No se pudo leer el registro del espacio.')
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break

    const lines = (pending + value).split('\n')
    // The last piece is a line still being written.
    pending = lines.pop() ?? ''

    for (const line of lines) onLine(line.replace(/\r$/, ''))
  }

  if (pending) onLine(pending)
}

export interface RemoteStorage {
  id: string
  spaceId: string
  name: string
  deviceName: string
  local: boolean
  state: SpaceState
  allowedKinds: FileKind[]
  quotaBytes: number | null
  maxFiles: number | null
  maxFileBytes: number | null
  availableBytes: number | null
}

export function listCubicleStorages(): Promise<RemoteStorage[]> {
  return getJson<RemoteStorage[]>('/files/storages')
}
