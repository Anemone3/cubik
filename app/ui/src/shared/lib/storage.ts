/** One prefix for every key, so Cubik never collides with another app on the same origin. */
const PREFIX = 'cubik:'

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key)
  } catch {
    return null
  }
}

export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIX + key, value)
  } catch {
    // Storage is blocked (private mode, strict settings): the value simply
    // does not survive a reload, which is better than breaking the screen.
  }
}
