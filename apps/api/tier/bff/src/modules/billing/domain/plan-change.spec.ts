import { describe, expect, it } from 'vitest'

import { exceedingUsage, proratePlanChange } from './plan-change'

const DAY = 24 * 60 * 60 * 1000

describe('proratePlanChange', () => {
    it('sums the plan-difference and seat-difference lines over a full period', () => {
        const result = proratePlanChange({
            currentPerSeatMinor: 1000,
            targetPerSeatMinor: 2000,
            currentSeats: 2,
            targetSeats: 5,
            remainingMs: 30 * DAY,
            periodMs: 30 * DAY,
            currency: 'usd',
            currentPlanName: 'Team',
            targetPlanName: 'Enterprise',
        })

        // (2000-1000)*2 = 2000 upgrade of existing seats; 3 seats * 2000 = 6000.
        expect(result.totalMinor).toBe(8000)
        expect(result.remainingFractionBps).toBe(10000)
        expect(result.lines[0]?.amountMinor).toBe(2000)
        expect(result.lines[1]?.amountMinor).toBe(6000)
        const components =
            (result.lines[0]?.amountMinor ?? 0) +
            (result.lines[1]?.amountMinor ?? 0)
        expect(components).toBe(result.totalMinor)
    })

    it('floors each line for a partial remaining period', () => {
        const result = proratePlanChange({
            currentPerSeatMinor: 1000,
            targetPerSeatMinor: 2000,
            currentSeats: 2,
            targetSeats: 5,
            remainingMs: 15 * DAY,
            periodMs: 30 * DAY,
            currency: 'usd',
            currentPlanName: 'Team',
            targetPlanName: 'Enterprise',
        })

        expect(result.remainingFractionBps).toBe(5000)
        expect(result.totalMinor).toBe(4000)
    })

    it('prices a downgrade as a signed credit, not a charge', () => {
        const result = proratePlanChange({
            currentPerSeatMinor: 2000,
            targetPerSeatMinor: 1000,
            currentSeats: 5,
            targetSeats: 2,
            remainingMs: 30 * DAY,
            periodMs: 30 * DAY,
            currency: 'usd',
            currentPlanName: 'Enterprise',
            targetPlanName: 'Team',
        })

        expect(result.totalMinor).toBe(-8000)
    })

    it('charges nothing once the period has ended', () => {
        const result = proratePlanChange({
            currentPerSeatMinor: 1000,
            targetPerSeatMinor: 2000,
            currentSeats: 2,
            targetSeats: 5,
            remainingMs: 0,
            periodMs: 30 * DAY,
            currency: 'usd',
            currentPlanName: 'Team',
            targetPlanName: 'Enterprise',
        })

        expect(result.totalMinor).toBe(0)
        expect(result.remainingFractionBps).toBe(0)
    })
})

describe('exceedingUsage', () => {
    const limits = { seats: 50, services: 20, storageBytes: 10 * 1024 ** 3 }

    it('names every dimension current usage exceeds, with both figures', () => {
        const exceeding = exceedingUsage({
            actual: {
                seats: 80,
                services: 25,
                storageBytes: 20 * 1024 ** 3,
            },
            requestedSeats: 10,
            limits,
        })

        expect(exceeding).toEqual([
            { kind: 'seats', current: 80, limit: 50 },
            { kind: 'services', current: 25, limit: 20 },
            { kind: 'storage', current: 20 * 1024 ** 3, limit: 10 * 1024 ** 3 },
        ])
    })

    it('refuses seats the change itself asks for beyond the plan limit', () => {
        const exceeding = exceedingUsage({
            actual: { seats: 40, services: 1, storageBytes: 0 },
            requestedSeats: 60,
            limits,
        })

        expect(exceeding).toEqual([{ kind: 'seats', current: 60, limit: 50 }])
    })

    it('returns nothing when usage fits the target plan', () => {
        const exceeding = exceedingUsage({
            actual: { seats: 50, services: 20, storageBytes: 10 * 1024 ** 3 },
            requestedSeats: 50,
            limits,
        })

        expect(exceeding).toEqual([])
    })
})
