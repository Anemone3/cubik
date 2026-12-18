import { Upload } from 'tus-js-client'
import { reactive } from 'vue'

import { apiUrl } from '@/shared/lib/http'

import type { Storage } from './files.models'

export type UploadState = 'pending' | 'uploading' | 'completed' | 'failed' | 'canceled'

export interface UploadTask {
  id: string
  file: File
  progress: number
  state: UploadState
  error: string | null
  upload?: Upload
}

const PROBLEMS: Record<string, string> = {
  quota_exceeded: 'El espacio alcanzó su cuota.',
  no_space: 'No hay espacio libre suficiente en el disco.',
  file_too_large: 'El archivo supera el tamaño máximo permitido.',
  kind_not_allowed: 'Ese tipo de archivo no está admitido en el espacio.',
  space_not_found: 'El espacio de destino ya no existe.',
  space_ambiguous: 'Hay dos espacios con el mismo identificador. Elige otro destino.',
  root_unreachable: 'El Root no responde. La subida puede reintentarse cuando vuelva.',
}

interface TusErrorResponse {
  getBody(): string
  getStatus(): number
}

function uploadProblem(error: unknown): string {
  const response = (error as { originalResponse?: TusErrorResponse | null }).originalResponse
  if (!response) return 'La conexión se interrumpió antes de completar la subida.'

  try {
    const body = JSON.parse(response.getBody()) as { code?: string }
    const message = body.code ? PROBLEMS[body.code] : undefined
    if (message) return message
  } catch {
    // A proxy can answer plain text. The status below is still useful.
  }

  return response.getStatus() === 503
    ? 'El Root no responde. La subida puede reintentarse cuando vuelva.'
    : `Cubik rechazó la subida (${response.getStatus()}).`
}

export function createUploadTask(file: File): UploadTask {
  return reactive({
    id: `${file.name}-${file.size}-${file.lastModified}-${crypto.randomUUID()}`,
    file,
    progress: 0,
    state: 'pending',
    error: null,
  })
}

export async function startUpload(task: UploadTask, storage: Storage): Promise<void> {
  task.state = 'uploading'
  task.error = null

  const upload = new Upload(task.file, {
    endpoint: apiUrl('/uploads'),
    chunkSize: 8 * 1024 * 1024,
    retryDelays: [0, 1_000, 3_000, 5_000],
    removeFingerprintOnSuccess: true,
    // What is remembered is one file on its way to one Space. Without the
    // Space in it, an upload that failed and is tried again towards another
    // Space would go on into the first one.
    fingerprint: async () =>
      [
        'cubik',
        storage.spaceId,
        task.file.name,
        task.file.type,
        task.file.size,
        task.file.lastModified,
      ].join('-'),
    metadata: {
      filename: task.file.name,
      spaceId: storage.spaceId,
    },
    onProgress(bytesUploaded, bytesTotal) {
      task.progress = bytesTotal === 0 ? 100 : Math.round((bytesUploaded / bytesTotal) * 100)
    },
    onSuccess() {
      task.progress = 100
      task.state = 'completed'
      task.upload = undefined
    },
    onError(error) {
      task.state = 'failed'
      task.error = uploadProblem(error)
      task.upload = undefined
    },
  })

  task.upload = upload
  const previous = await upload.findPreviousUploads()
  if (previous[0]) upload.resumeFromPreviousUpload(previous[0])
  upload.start()
}

export async function cancelUpload(task: UploadTask): Promise<void> {
  task.state = 'canceled'
  task.error = null
  await task.upload?.abort(true).catch(() => undefined)
  task.upload = undefined
}
