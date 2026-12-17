import { getJson, putJson } from '@/shared/lib/http'

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'verbose'

export interface Settings {
  /** How much the Root writes to its log. */
  logLevel: LogLevel
  /** Every level there is, from the quietest to the most detailed. */
  logLevels: LogLevel[]
}

export function getSettings(): Promise<Settings> {
  return getJson<Settings>('/settings')
}

/** Takes effect right away: nothing has to be started again. */
export function updateSettings(changes: Pick<Settings, 'logLevel'>): Promise<Settings> {
  return putJson<Settings>('/settings', changes)
}
