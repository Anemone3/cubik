import { ref } from 'vue'

import { apiUrl } from './http'

/**
 * The live channel with the backend: one WebSocket for the whole app, opened
 * the first time something needs it and kept open from then on.
 *
 * It only listens. Two kinds of event arrive:
 *
 *   a state    (`system.status`, `root.link`) carries its value in `data`;
 *   a notice   (`spaces.changed`, …) carries nothing: read it again over HTTP.
 *
 * Whatever changes something is still a call over HTTP.
 */
type Handler = (data: unknown) => void

const RETRY_MIN_MS = 1000
const RETRY_MAX_MS = 15000

const handlers = new Map<string, Set<Handler>>()

/** `true` while the channel is open. While it is not, screens ask on a timer. */
export const isLive = ref(false)

let socket: WebSocket | null = null
let retryMs = RETRY_MIN_MS

/** Safe to call at any time: a channel that is open or opening is left alone. */
export function openEvents(): void {
  if (socket || typeof WebSocket === 'undefined') return

  const url = new URL(apiUrl('/events'), window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'

  const current = new WebSocket(url)
  socket = current

  current.onopen = () => {
    retryMs = RETRY_MIN_MS
    isLive.value = true
  }

  current.onmessage = (message) => {
    let event: { type?: unknown; data?: unknown }

    try {
      event = JSON.parse(String(message.data))
    } catch {
      return
    }

    if (typeof event.type !== 'string') return

    for (const handler of handlers.get(event.type) ?? []) handler(event.data)
  }

  // Also fires when the channel never opened, so this is the one place that retries.
  current.onclose = () => {
    socket = null
    isLive.value = false

    setTimeout(openEvents, retryMs)
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
  }
}

/** Returns the function that stops listening. */
export function onEvent<T = undefined>(type: string, handler: (data: T) => void): () => void {
  const listeners = handlers.get(type) ?? new Set<Handler>()

  handlers.set(type, listeners)
  listeners.add(handler as Handler)
  openEvents()

  return () => {
    listeners.delete(handler as Handler)
  }
}
