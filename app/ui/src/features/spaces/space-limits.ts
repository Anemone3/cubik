import type { FileKind, SpaceSettings } from './spaces.api'

const GIGABYTE = 1024 ** 3
const MEGABYTE = 1024 ** 2

/**
 * What a Space accepts and how much, the way a person types it. The limits are
 * text: an empty field means no limit, which a number cannot say.
 */
export interface SpaceLimitsDraft {
  /** Empty means any kind of file. */
  allowedKinds: FileKind[]
  maxGigabytes: string
  maxFiles: string
  maxFileMegabytes: string
}

type SpaceLimits = Pick<SpaceSettings, 'maxBytes' | 'maxFiles' | 'maxFileBytes'>

export type SpaceLimitErrors = Record<
  'maxGigabytes' | 'maxFiles' | 'maxFileMegabytes',
  string | null
>

export function emptyLimitsDraft(): SpaceLimitsDraft {
  return { allowedKinds: [], maxGigabytes: '', maxFiles: '', maxFileMegabytes: '' }
}

/** The fields filled with what a Space already has. */
export function limitsDraftOf(space: SpaceSettings): SpaceLimitsDraft {
  return {
    allowedKinds: [...space.allowedKinds],
    maxGigabytes: formatLimit(space.maxBytes, GIGABYTE),
    maxFiles: formatLimit(space.maxFiles, 1),
    maxFileMegabytes: formatLimit(space.maxFileBytes, MEGABYTE),
  }
}

/**
 * The limits as the Root stores them, or `null` while one of the fields holds
 * something that is not a limit. `errors` says which.
 */
export function readLimits(draft: SpaceLimitsDraft): {
  limits: SpaceLimits | null
  errors: SpaceLimitErrors
} {
  const maxBytes = parseLimit(draft.maxGigabytes, GIGABYTE)
  const maxFiles = parseLimit(draft.maxFiles, 1)
  const maxFileBytes = parseLimit(draft.maxFileMegabytes, MEGABYTE)
  const message = 'Escribe un número mayor que cero o déjalo vacío.'

  return {
    limits:
      maxBytes === undefined || maxFiles === undefined || maxFileBytes === undefined
        ? null
        : { maxBytes, maxFiles, maxFileBytes },
    errors: {
      maxGigabytes: maxBytes === undefined ? message : null,
      maxFiles: maxFiles === undefined ? message : null,
      maxFileMegabytes: maxFileBytes === undefined ? message : null,
    },
  }
}

/** Empty is "no limit". Anything else must be a number above zero. */
function parseLimit(text: string, unit: number): number | null | undefined {
  const typed = text.trim().replace(',', '.')
  if (typed === '') return null

  const value = Number(typed)
  const amount = Math.round(value * unit)

  return Number.isFinite(value) && amount > 0 ? amount : undefined
}

/**
 * Up to three decimals: enough to show what was typed without inventing digits.
 * With a decimal comma, like every other number on screen.
 */
function formatLimit(amount: number | null, unit: number): string {
  return amount === null ? '' : String(Number((amount / unit).toFixed(3))).replace('.', ',')
}
