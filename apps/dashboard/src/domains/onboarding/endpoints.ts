'use client'

import { onboardingOrpc } from './client'

/**
 * The onboarding oRPC procedures, flat by operation.
 *
 * `onboardingOrpc` is created from the subpath `onboardingContract` client, so
 * every procedure already exists as a TanStack Query util
 * (`queryOptions`/`mutationOptions`/`key`/`call`); this record only aliases
 * them under the domain's own names.
 */
export const onboardingEndpoints = {
    state: onboardingOrpc.state,
    runGuidedStep: onboardingOrpc.runGuidedStep,
    dismissGuide: onboardingOrpc.dismissGuide,
    runHealthSweep: onboardingOrpc.runHealthSweep,
} as const

export type OnboardingEndpoints = typeof onboardingEndpoints
