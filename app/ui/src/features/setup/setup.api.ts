import { getJson, postJson } from '@/shared/lib/http'

export interface SetupState {
  /** `ready` once the cubicle has a name and an owner. */
  configuration: 'pending' | 'ready'
  cubicleName: string
  ownerName: string | null
}

export interface ConfigureCubicle {
  cubicleName: string
  ownerName: string
}

export function getSetupState(): Promise<SetupState> {
  return getJson<SetupState>('/setup/state')
}

/** Works once. The Root answers 409 when the cubicle already has an owner. */
export function configureCubicle(input: ConfigureCubicle): Promise<SetupState> {
  return postJson<SetupState>('/setup/cubicle', input)
}
