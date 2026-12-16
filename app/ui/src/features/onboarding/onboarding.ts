/**
 * In the order the wizard walks them. Whether the wizard is still needed is not
 * decided here: the Root knows if the cubicle is configured (see features/setup).
 */
export const ONBOARDING_STEPS = ['welcome', 'cubicle', 'tailscale', 'pairing'] as const

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]
