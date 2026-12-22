import { describe, expect, it } from 'vitest'

import {
    boundedRollingParallelism,
    isZeroDowntimeRolling,
    planTierRollingUpdate,
    rollingUpdateOrder,
} from './rolling-update'

describe('planTierRollingUpdate', () => {
    it('uses stop-first with no zero-downtime drain for a single replica', () => {
        const plan = planTierRollingUpdate(1)
        expect(plan.updateConfig).toEqual({
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            failureAction: 'rollback',
        })
        expect(plan.drain).toMatchObject({
            stopGracePeriodSeconds: 10,
            drainMs: 0,
            zeroDowntime: false,
            requiresSharedFanout: false,
        })
        expect(plan.monitorMs).toBe(10_000)
        expect(plan.health.startPeriodMs).toBe(30_000)
    })

    it('uses bounded start-first rolling for multiple replicas', () => {
        const plan = planTierRollingUpdate(4)
        expect(plan.updateConfig).toEqual({
            parallelism: 2,
            delayMs: 5_000,
            order: 'start-first',
            failureAction: 'rollback',
        })
        expect(plan.health.monitorMs).toBe(30_000)
        expect(plan.drain).toMatchObject({
            stopGracePeriodSeconds: 30,
            drainMs: 5_000,
            zeroDowntime: true,
            requiresSharedFanout: true,
        })
    })

    it('bounds parallelism to replicas-1 and to a ceiling of 2', () => {
        expect(boundedRollingParallelism(1)).toBe(1)
        expect(boundedRollingParallelism(2)).toBe(1)
        expect(boundedRollingParallelism(3)).toBe(2)
        expect(boundedRollingParallelism(10)).toBe(2)
        expect(boundedRollingParallelism(100)).toBe(2)
        expect(boundedRollingParallelism(0)).toBe(1)
        expect(boundedRollingParallelism(Number.NaN)).toBe(1)
    })

    it('normalises replicas, order and zero-downtime helpers', () => {
        expect(rollingUpdateOrder(0)).toBe('stop-first')
        expect(rollingUpdateOrder(1)).toBe('stop-first')
        expect(rollingUpdateOrder(2)).toBe('start-first')
        expect(isZeroDowntimeRolling(1)).toBe(false)
        expect(isZeroDowntimeRolling(2)).toBe(true)
        expect(planTierRollingUpdate(-3).replicas).toBe(1)
        expect(
            planTierRollingUpdate(2, {
                delayMs: 1_000,
                monitorMs: 2_000,
                drainMs: 3_000,
            }).updateConfig
        ).toMatchObject({ delayMs: 1_000 })
        expect(planTierRollingUpdate(2, { monitorMs: 2_000 }).monitorMs).toBe(
            2_000
        )
    })
})
