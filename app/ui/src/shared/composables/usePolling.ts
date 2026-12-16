import { onMounted, onUnmounted } from 'vue'

/**
 * Runs `task` on mount and again `intervalMs` after each run finishes, until
 * the component unmounts. Scheduling after completion means a slow answer
 * never stacks a second request on top of the first.
 */
export function usePolling(task: () => Promise<unknown>, intervalMs: number): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  async function run(): Promise<void> {
    // Tasks report their own failures as state; a throw here must not end the loop.
    await task().catch(() => undefined)

    if (!stopped) timer = setTimeout(run, intervalMs)
  }

  onMounted(run)

  onUnmounted(() => {
    stopped = true
    clearTimeout(timer)
  })
}
