import { onMounted, onUnmounted, watch } from 'vue'

import { isLive, onEvent, openEvents } from '@/shared/lib/events'

/**
 * Keeps something that is read over HTTP up to date without asking on a timer.
 * `load` runs on mount, each time one of `events` arrives, and when the live
 * channel comes back, because whatever happened meanwhile was not heard.
 *
 * While the channel is down it falls back to asking every `fallbackMs`, so a
 * screen is never left showing an old answer.
 */
export function useLive(
  load: () => Promise<unknown>,
  events: readonly string[],
  fallbackMs = 5000,
): void {
  const stops: (() => void)[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let running = false
  let again = false

  async function run(): Promise<void> {
    // One at a time. An event that arrives meanwhile asks for one more run,
    // however many of them arrive.
    if (running) {
      again = true
      return
    }

    running = true
    clearTimeout(timer)

    do {
      again = false
      // Loaders report their own failures as state; a throw must not end this.
      await load().catch(() => undefined)
    } while (again && !stopped)

    running = false

    if (!stopped && !isLive.value) timer = setTimeout(run, fallbackMs)
  }

  onMounted(() => {
    openEvents()
    for (const event of events) stops.push(onEvent(event, () => void run()))
    void run()
  })

  // Up: catch up with what was missed. Down: start asking on the timer.
  watch(isLive, () => void run())

  onUnmounted(() => {
    stopped = true
    clearTimeout(timer)
    for (const stop of stops) stop()
  })
}

/** Listens to one event of the live channel while the component is mounted. */
export function useEvent<T = undefined>(type: string, handler: (data: T) => void): void {
  let stop: (() => void) | undefined

  onMounted(() => {
    stop = onEvent(type, handler)
  })

  onUnmounted(() => stop?.())
}
