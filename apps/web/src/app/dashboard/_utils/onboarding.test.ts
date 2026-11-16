import { describe, expect, it } from 'vitest'

import { deriveOnboardingSteps, onboardingComplete } from './onboarding'

describe('onboarding checklist', () => {
    it('ticks each step from real resources', () => {
        const empty = deriveOnboardingSteps({
            gitConnected: false,
            projectCount: 0,
            publicLaneConfigured: false,
            deploymentCount: 0,
        })
        expect(empty.map((step) => step.done)).toEqual([
            false,
            false,
            false,
            false,
        ])
        expect(empty[0]?.description).toMatch(/Paste a public repo/)
        expect(onboardingComplete(empty)).toBe(false)

        const done = deriveOnboardingSteps({
            gitConnected: true,
            projectCount: 1,
            publicLaneConfigured: true,
            deploymentCount: 1,
        })
        expect(done.map((step) => step.done)).toEqual([true, true, true, true])
        expect(onboardingComplete(done)).toBe(true)
    })
})
