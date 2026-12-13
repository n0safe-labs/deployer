import { describe, expect, it } from 'vitest'

import type { PlanEntitlements } from '@deployer/contracts-entities'

import {
    checkProjectCreation,
    checkSeatAllocation,
    checkServiceCreation,
    collaboratorSeatLimit,
    effectiveServiceLimit,
} from './plan.policy'

const PLAN: PlanEntitlements = {
    seats: 4,
    projects: 2,
    services: 5,
    concurrency: 3,
    deploysPerMonth: 10,
    storageBytes: 1024,
}

describe('plan capacity policy', () => {
    it('counts the owner as a seat', () => {
        expect(collaboratorSeatLimit(PLAN)).toBe(3)
        expect(collaboratorSeatLimit({ ...PLAN, seats: 0 })).toBe(0)
    })

    it('allows the last project and refuses the next one', () => {
        expect(
            checkProjectCreation({
                planId: 'free',
                entitlements: PLAN,
                used: 1,
            })
        ).toBeNull()
        const refusal = checkProjectCreation({
            planId: 'free',
            entitlements: PLAN,
            used: 2,
        })
        expect(refusal).toMatchObject({
            entitlement: 'projects',
            limit: 2,
            used: 2,
            requested: 1,
        })
        expect(refusal?.reason).toContain('free plan')
    })

    it('counts a service tree against the plan', () => {
        expect(
            checkServiceCreation({
                planId: 'free',
                entitlements: PLAN,
                used: 3,
                requested: 2,
            })
        ).toBeNull()
        expect(
            checkServiceCreation({
                planId: 'free',
                entitlements: PLAN,
                used: 4,
                requested: 2,
            })
        ).toMatchObject({ entitlement: 'services', used: 4, requested: 2 })
    })

    it('refuses the invite that would take a seat beyond the plan', () => {
        expect(
            checkSeatAllocation({
                planId: 'free',
                entitlements: PLAN,
                usedCollaborators: 2,
            })
        ).toBeNull()
        const refusal = checkSeatAllocation({
            planId: 'free',
            entitlements: PLAN,
            usedCollaborators: 3,
        })
        expect(refusal).toMatchObject({
            entitlement: 'seats',
            limit: 3,
            requested: 1,
        })
        expect(refusal?.reason).toContain('including the owner')
    })

    it('uses the lower of the plan and the project override', () => {
        expect(effectiveServiceLimit(PLAN, null)).toBe(5)
        expect(effectiveServiceLimit(PLAN, 2)).toBe(2)
        expect(effectiveServiceLimit(PLAN, 99)).toBe(5)
        expect(effectiveServiceLimit(PLAN, 0)).toBe(5)
    })
})
