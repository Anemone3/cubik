import { getJson, postJson, putJson } from '@/shared/lib/http'

export interface SetupState {
  /** `ready` once the cubicle has an owner, or this machine has joined one. */
  configuration: 'pending' | 'ready'
  /**
   * `root`: this machine holds the cubicle. `member`: it joined the cubicle of
   * a Root somewhere else. `null` until one of the two is chosen.
   */
  role: 'root' | 'member' | null
  /** The cubicle this machine belongs to: its own, or the one it joined. */
  cubicleName: string
  ownerName: string | null
}

export interface ConfigureCubicle {
  cubicleName: string
  ownerName: string
}

export interface JoinRoot {
  /** The Root's address in the private network, as the person has it. */
  rootUrl: string
  /** How the Root will list this machine. */
  deviceName: string
}

/** How the link of a member with its Root is doing right now. */
export interface RootLink {
  cubicleName: string
  rootUrl: string
  deviceName: string
  joinedAt: number
  tailscaleConnected: boolean
  /** What Tailscale says about the Root. `null` when Tailscale cannot be asked. */
  rootOnline: boolean | null
  /** The Root answered a call just now. */
  reachable: boolean
}

export function getSetupState(): Promise<SetupState> {
  return getJson<SetupState>('/setup/state')
}

/** Works once. The Root answers 409 when the cubicle already has an owner. */
export function configureCubicle(input: ConfigureCubicle): Promise<SetupState> {
  return postJson<SetupState>('/setup/cubicle', input)
}

/** Changes the names of a configured cubicle. Only a Root accepts it. */
export function renameCubicle(input: ConfigureCubicle): Promise<SetupState> {
  return putJson<SetupState>('/setup/cubicle', input)
}

/** Works once. Makes this machine a member of the cubicle at `rootUrl`. */
export function joinRoot(input: JoinRoot): Promise<SetupState> {
  return postJson<SetupState>('/setup/join', input)
}

export interface LeaveResult {
  /** What this machine is now: not configured. */
  state: SetupState
  /** `false` when the Root could not be told and still lists this machine. */
  removedFromRoot: boolean
}

/**
 * Takes this machine out of the cubicle it joined. Only a member can, and only
 * from the machine itself. It works with the Root off too.
 */
export function leaveCubicle(): Promise<LeaveResult> {
  return postJson<LeaveResult>('/setup/leave', {})
}

/** Only a member has one. */
export function getRootLink(): Promise<RootLink> {
  return getJson<RootLink>('/setup/link')
}
