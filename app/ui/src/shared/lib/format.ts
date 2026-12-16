const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** `1536` becomes `1,5 KB`. One decimal only while the number is small enough to need it. */
export function formatBytes(bytes: number): string {
  let value = bytes
  let unit = 0

  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }

  const digits = unit > 0 && value < 10 ? 1 : 0

  return `${value.toLocaleString('es', { maximumFractionDigits: digits })} ${UNITS[unit]}`
}
