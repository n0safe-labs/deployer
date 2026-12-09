import { describe, expect, it } from 'vitest'

import {
    deploymentScheduleOf,
    dueDeploymentSchedule,
    slotOf,
    type DeploymentSchedule,
} from './deployment-schedule.plan'

const daily = (
    overrides: Partial<DeploymentSchedule> = {}
): DeploymentSchedule => ({
    cron: '0 3 * * *',
    timezone: 'UTC',
    catchUp: 'skip',
    ...overrides,
})

describe('deploymentScheduleOf', () => {
    it('reads the mirrored schedule keys only in schedule mode', () => {
        expect(
            deploymentScheduleOf({
                releaseMode: 'schedule',
                releaseSchedule: '0 3 * * *',
                releaseTimezone: 'Europe/Paris',
                releaseCatchUp: 'runOnce',
            })
        ).toEqual({
            cron: '0 3 * * *',
            timezone: 'Europe/Paris',
            catchUp: 'runOnce',
        })
        expect(
            deploymentScheduleOf({
                releaseMode: 'push',
                releaseSchedule: '0 3 * * *',
            })
        ).toBeNull()
    })

    it('refuses a blank cron instead of inventing a cadence', () => {
        expect(
            deploymentScheduleOf({
                releaseMode: 'schedule',
                releaseSchedule: '   ',
            })
        ).toBeNull()
        expect(
            deploymentScheduleOf({
                releaseMode: 'schedule',
                releaseSchedule: '0 3 * * *',
                releaseTimezone: '',
                releaseCatchUp: 'nonsense',
            })
        ).toEqual({
            cron: '0 3 * * *',
            timezone: 'UTC',
            catchUp: 'skip',
        })
    })

    it('treats a malformed provider config as no schedule', () => {
        expect(deploymentScheduleOf(null)).toBeNull()
        expect(deploymentScheduleOf('schedule')).toBeNull()
        expect(deploymentScheduleOf([])).toBeNull()
    })
})

describe('dueDeploymentSchedule', () => {
    it('does not fire before the next occurrence and names the wake', () => {
        const decision = dueDeploymentSchedule({
            schedule: daily(),
            anchor: new Date('2026-01-01T00:00:00.000Z'),
            now: new Date('2026-01-01T02:00:00.000Z'),
        })
        expect(decision.dueAt).toBeNull()
        expect(decision.skippedAt).toBeNull()
        expect(decision.nextAt?.toISOString()).toBe(
            '2026-01-01T03:00:00.000Z'
        )
    })

    it('fires the current slot once it is due', () => {
        const decision = dueDeploymentSchedule({
            schedule: daily(),
            anchor: new Date('2026-01-01T03:00:00.000Z'),
            now: new Date('2026-01-02T03:00:30.000Z'),
        })
        expect(decision.dueAt?.toISOString()).toBe(
            '2026-01-02T03:00:00.000Z'
        )
        expect(decision.skippedAt).toBeNull()
        expect(decision.nextAt?.toISOString()).toBe(
            '2026-01-03T03:00:00.000Z'
        )
    })

    it('catches up ONE missed slot for runOnce after downtime', () => {
        const decision = dueDeploymentSchedule({
            schedule: daily({ catchUp: 'runOnce' }),
            anchor: new Date('2026-01-01T03:00:00.000Z'),
            now: new Date('2026-01-04T10:00:00.000Z'),
        })
        // The most recent missed occurrence, not the first one and not one per day.
        expect(decision.dueAt?.toISOString()).toBe(
            '2026-01-04T03:00:00.000Z'
        )
        expect(decision.skippedAt).toBeNull()
        expect(decision.nextAt?.toISOString()).toBe(
            '2026-01-05T03:00:00.000Z'
        )
    })

    it('skips missed slots and jumps to the next future occurrence', () => {
        const decision = dueDeploymentSchedule({
            schedule: daily({ catchUp: 'skip' }),
            anchor: new Date('2026-01-01T03:00:00.000Z'),
            now: new Date('2026-01-04T10:00:00.000Z'),
        })
        expect(decision.dueAt).toBeNull()
        // The missed slot is consumed by the scheduler so it is not re-decided forever.
        expect(decision.skippedAt?.toISOString()).toBe(
            '2026-01-04T03:00:00.000Z'
        )
        expect(decision.nextAt?.toISOString()).toBe(
            '2026-01-05T03:00:00.000Z'
        )
    })

    it('does not replay a slot the state already names', () => {
        const slot = slotOf(new Date('2026-01-04T03:00:00.000Z'))
        const decision = dueDeploymentSchedule({
            schedule: daily({ catchUp: 'runOnce' }),
            anchor: new Date('2026-01-01T03:00:00.000Z'),
            now: new Date('2026-01-04T10:00:00.000Z'),
            lastSlot: slot,
        })
        expect(decision.dueAt).toBeNull()
        expect(decision.skippedAt).toBeNull()
        expect(decision.nextAt?.toISOString()).toBe(
            '2026-01-05T03:00:00.000Z'
        )
    })

    it('reads the cron in the saved zone, not the host zone', () => {
        const decision = dueDeploymentSchedule({
            schedule: daily({
                cron: '0 9 * * *',
                timezone: 'Europe/Berlin',
                catchUp: 'runOnce',
            }),
            anchor: new Date('2026-01-01T00:00:00.000Z'),
            now: new Date('2026-01-01T09:00:00.000Z'),
        })
        // 09:00 Berlin on 1 January is 08:00Z (CET).
        expect(decision.dueAt?.toISOString()).toBe(
            '2026-01-01T08:00:00.000Z'
        )
    })

    it('returns no decision for an invalid cron or a non-finite anchor', () => {
        expect(
            dueDeploymentSchedule({
                schedule: daily({ cron: 'not a cron' }),
                anchor: new Date('2026-01-01T00:00:00.000Z'),
                now: new Date('2026-01-02T00:00:00.000Z'),
            })
        ).toEqual({ dueAt: null, nextAt: null, skippedAt: null })
        expect(
            dueDeploymentSchedule({
                schedule: daily(),
                anchor: new Date(Number.NaN),
                now: new Date('2026-01-02T00:00:00.000Z'),
            })
        ).toEqual({ dueAt: null, nextAt: null, skippedAt: null })
    })

    it('uses one stable key per instant', () => {
        expect(slotOf(new Date('2026-01-01T03:00:00.000Z'))).toBe(
            '2026-01-01T03:00:00.000Z'
        )
        expect(slotOf(new Date('2026-01-01T04:00:00+01:00'))).toBe(
            '2026-01-01T03:00:00.000Z'
        )
    })
})
