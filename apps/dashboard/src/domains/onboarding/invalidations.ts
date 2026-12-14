'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { onboardingEndpoints } from './endpoints'

/**
 * Every onboarding action is recorded server-side and the panels re-read the
 * one `state` query, so each mutation invalidates exactly that key. There is
 * no polling: the state moves when the operator runs a step, dismisses the
 * guide, or runs a sweep.
 */
export const onboardingInvalidations = defineInvalidations(
    onboardingEndpoints,
    {
        runGuidedStep: ({ keys }) => [keys.state()],
        dismissGuide: ({ keys }) => [keys.state()],
        runHealthSweep: ({ keys }) => [keys.state()],
    }
)
