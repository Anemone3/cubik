/** What this machine is going to be. Chosen on the welcome screen. */
export type OnboardingRole = 'root' | 'member'

/**
 * The steps of each role, in the order the wizard walks them. Whether the
 * wizard is still needed is not decided here: the backend knows if this machine
 * is configured (see features/setup).
 *
 * Only a Root creates a Space here: a cubicle needs one to hold files. A member
 * joins a cubicle that already has its own, and adds a folder later, from the
 * Spaces screen, if it wants to.
 */
export const ONBOARDING_STEPS = {
  root: ['welcome', 'cubicle', 'space', 'tailscale', 'pairing'],
  member: ['welcome', 'join'],
} as const satisfies Record<OnboardingRole, readonly string[]>

export type OnboardingStep = (typeof ONBOARDING_STEPS)[OnboardingRole][number]
