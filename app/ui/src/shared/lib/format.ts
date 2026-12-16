const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/**
 * `1536` becomes `1,5 KB`. One decimal while the number is small enough for it
 * to matter: 12,5 GB is not 13 GB, but nobody misses the decimal in 654 GB.
 */
export function formatBytes(bytes: number): string {
  let value = bytes
  let unit = 0

  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }

  const digits = unit > 0 && value < 100 ? 1 : 0

  return `${value.toLocaleString('es', { maximumFractionDigits: digits })} ${UNITS[unit]}`
}
