import { Upload } from 'tus-js-client'
import { reactive, markRaw } from 'vue'

import { apiUrl } from '@/shared/lib/http'

import type { Storage } from './files.models'

export type UploadState =
  | 'pending'
  | 'uploading'
  | 'canceling'
  | 'completed'
  | 'failed'
  | 'canceled'

export interface UploadTask {
  id: string
  file: File
  progress: number
  state: UploadState
  error: string | null
  upload?: Upload
  attempt: number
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

function uploadCode(error: unknown): string | null {
  const response = (error as { originalResponse?: TusErrorResponse | null }).originalResponse
  if (!response) return null

  try {
    const body = JSON.parse(response.getBody()) as { code?: unknown }
    return typeof body.code === 'string' ? body.code : null
  } catch {
    return null
  }
}

function uploadProblem(error: unknown): string {
  const response = (error as { originalResponse?: TusErrorResponse | null }).originalResponse
  if (!response) return 'La conexión se interrumpió antes de completar la subida.'

  const code = uploadCode(error)
  const message = code ? PROBLEMS[code] : undefined
  if (message) return message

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
    attempt: 0,
  })
}

export async function startUpload(task: UploadTask, storage: Storage): Promise<void> {
  if (task.upload) {
    task.attempt += 1
    const previous = task.upload
    task.upload = undefined
    await previous.abort().catch(() => undefined)
  }

  const attempt = ++task.attempt
  task.state = 'uploading'
  task.error = null

  const current = () => task.attempt === attempt
  const upload = markRaw(
    new Upload(task.file, {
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
        if (!current()) return
        task.progress = bytesTotal === 0 ? 100 : Math.round((bytesUploaded / bytesTotal) * 100)
      },
      onSuccess() {
        if (!current()) return
        task.progress = 100
        task.state = 'completed'
        task.upload = undefined
      },
      onError(error) {
        if (!current()) return
        task.state = 'failed'
        task.error = uploadProblem(error)
        task.upload = undefined
      },
    }),
  )

  task.upload = upload
  try {
    const previous = await upload.findPreviousUploads()

    if (!current()) return
    if (previous[0]) upload.resumeFromPreviousUpload(previous[0])
    upload.start()
  } catch (error) {
    if (!current()) return
    task.state = 'failed'
    task.error = uploadProblem(error)
    task.upload = undefined
  }
}

export async function cancelUpload(task: UploadTask): Promise<void> {
  task.attempt += 1
  const upload = task.upload

  task.upload = undefined
  task.state = 'canceling'
  task.error = null

  if (!upload) {
    task.state = 'canceled'
    return
  }

  try {
    await upload.abort(true)
    task.state = 'canceled'
  } catch (error) {
    if (uploadCode(error) === 'upload_completed') {
      task.progress = 100
      task.state = 'completed'
    } else {
      task.state = 'canceled'
    }
  }
}
