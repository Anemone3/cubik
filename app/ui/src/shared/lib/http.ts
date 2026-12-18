/**
 * Every backend call goes through `/api`. Vite proxies it in development and
 * nginx does in Docker, so the browser never needs the Root's real address.
 */
const BASE_URL = '/api'

export function apiUrl(path: string): string {
  return `${BASE_URL}${path}`
}

export class HttpError extends Error {
  /** `null` when the request never got an answer. */
  readonly status: number | null
  /** The parsed JSON body, when there was one. */
  readonly body: unknown

  constructor(status: number | null, body: unknown, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.body = body
  }
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response

  try {
    response = await fetch(apiUrl(path), init)
  } catch {
    throw new HttpError(null, null, 'No se pudo conectar con Cubik. Comprueba que esté en marcha.')
  }

  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    // 502 and 504 come from the proxy, not the Root: it is still starting.
    const message =
      response.status === 502 || response.status === 504
        ? 'El Root todavía no responde. Puede estar arrancando.'
        : `El Root respondió con un error (${response.status}).`

    throw new HttpError(response.status, body, message)
  }

  return body as T
}

export function getJson<T>(path: string): Promise<T> {
  return request<T>(path, { headers: { Accept: 'application/json' } })
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function putJson<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function patchJson<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export async function deleteResource(path: string): Promise<void> {
  await request<null>(path, { method: 'DELETE', headers: { Accept: 'application/json' } })
}
