export type CloudProviderId = 'google-drive' | 'mega'

/** One thing the person types to connect a provider. */
export interface CloudField {
  key: string
  label: string
  hint: string
  placeholder?: string
  /** Typed hidden, and never shown again once saved. */
  secret?: boolean
  optional?: boolean
}

export interface CloudProvider {
  id: CloudProviderId
  name: string
  /** What the free plan gives. */
  freePlan: string
  /** How the Root proves to the provider that it acts for the person. */
  access: string
  fields: CloudField[]
  /** What is worth knowing before choosing it. */
  caveats: string[]
  /** Where the person gets what the fields ask for. */
  setupUrl: string
  setupLabel: string
  /** Why it cannot be chosen yet. Absent when it can. */
  unavailable?: string
}

export type SyncFrequency = 'manual' | 'hourly' | 'every6h' | 'daily'

/**
 * When and what this machine backs up. Each machine backs up its own Spaces,
 * because it is the one that has the files.
 */
export interface CloudSyncSettings {
  enabled: boolean
  frequency: SyncFrequency
  /** For `daily`: the hour on this machine's clock, as `HH:MM`. */
  dailyAt: string
  /** The Spaces that are backed up. Empty means all of this machine's. */
  spaces: string[]
  /** Bigger files stay out of the backup. `null` means no limit. */
  maxFileMegabytes: number | null
  /** In KB/s. `null` means as fast as the line allows. */
  uploadLimitKbps: number | null
  /** How many backups are kept. All zero means every one of them. */
  retention: { daily: number; weekly: number; monthly: number }
}

/** How the last backup of a Space went. */
export interface BackupRun {
  startedAt: number
  finishedAt: number
  ok: boolean
  snapshotId: string | null
  filesNew: number | null
  bytesAdded: number | null
  /** Why it failed, in the words of the tool that makes the backup. */
  message: string | null
}

/** The configuration as the Root shows it: never with a secret in it. */
export interface CloudView {
  sync: CloudSyncSettings
  /** `true` once the key the backups are encrypted with exists. */
  hasRecoveryKey: boolean
  /** The last backup of each Space, by its id. */
  runs: Record<string, BackupRun>
  /** The Spaces being backed up right now. */
  running: string[]
  connection: {
    provider: CloudProviderId
    remoteFolder: string
    /** What was typed that is not a secret. */
    credentials: Record<string, string>
    state: 'needs_authorization' | 'connected'
    account: string | null
  } | null
}

/** What the person does at the provider to let the Root in. */
export interface CloudAuthorization {
  userCode: string
  verificationUrl: string
  expiresAt: number
  intervalSeconds: number
}

export type CloudAuthorizationState = 'none' | 'pending' | 'connected' | 'denied' | 'expired'

export interface CloudUsage {
  account: string
  usedBytes: number
  /** `null` when the account has no limit. */
  totalBytes: number | null
}

export const DEFAULT_CLOUD_SYNC: CloudSyncSettings = {
  enabled: false,
  frequency: 'daily',
  dailyAt: '03:00',
  spaces: [],
  maxFileMegabytes: null,
  uploadLimitKbps: null,
  retention: { daily: 7, weekly: 4, monthly: 6 },
}

export const SYNC_FREQUENCY_LABELS: Record<SyncFrequency, string> = {
  manual: 'Solo cuando yo lo pida',
  hourly: 'Cada hora',
  every6h: 'Cada 6 horas',
  daily: 'Una vez al día',
}

/** The fields that are still empty and must not be. */
export function missingFields(
  provider: CloudProvider,
  credentials: Record<string, string>,
): CloudField[] {
  return provider.fields.filter(
    (field) => !field.optional && (credentials[field.key] ?? '').trim() === '',
  )
}

/** When the next copies happen, in words. */
export function describeSchedule(settings: CloudSyncSettings): string {
  if (!settings.enabled) return 'Desactivada'
  if (settings.frequency === 'daily') return `Una vez al día, a las ${settings.dailyAt}`

  return SYNC_FREQUENCY_LABELS[settings.frequency]
}

/**
 * Reads a whole positive number from a text field. An empty field means "no
 * limit" (`null`), and anything else that is not such a number is `undefined`.
 */
export function parseLimit(text: string): number | null | undefined {
  const typed = text.trim()

  if (typed === '') return null

  return /^[1-9]\d{0,8}$/.test(typed) ? Number(typed) : undefined
}

/** Reads how many to keep: a whole number from 0 to 999, or `undefined`. */
export function parseCount(text: string): number | undefined {
  return /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : undefined
}
