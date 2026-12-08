import { describe, expect, it } from 'vitest'

import { reportIsDue, reportPeriodFor } from './analytics.schedule'

describe('scheduled report periods', () => {
    it('uses the previous UTC day for a daily schedule', () => {
        const period = reportPeriodFor(
            'daily',
            new Date('2026-12-08T12:34:00.000Z')
        )
        expect(period?.start.toISOString()).toBe('2026-12-07T00:00:00.000Z')
        expect(period?.end.toISOString()).toBe('2026-12-08T00:00:00.000Z')
    })

    it('uses the completed Monday-Sunday week', () => {
        const period = reportPeriodFor(
            'weekly',
            new Date('2026-12-08T12:00:00.000Z')
        )
        expect(period?.start.toISOString()).toBe('2026-11-30T00:00:00.000Z')
        expect(period?.end.toISOString()).toBe('2026-12-07T00:00:00.000Z')
    })

    it('uses the previous calendar month', () => {
        const period = reportPeriodFor(
            'monthly',
            new Date('2026-12-08T12:00:00.000Z')
        )
        expect(period?.start.toISOString()).toBe('2026-11-01T00:00:00.000Z')
        expect(period?.end.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    })

    it('does not schedule a paused configuration', () => {
        expect(reportPeriodFor('none', new Date())).toBeNull()
    })
})

describe('reportIsDue', () => {
    const now = new Date('2026-12-08T12:00:00.000Z')
    const periodStart = new Date('2026-11-30T00:00:00.000Z')

    it('claims a completed period once', () => {
        expect(
            reportIsDue({
                cadence: 'weekly',
                createdAt: new Date('2026-11-01T00:00:00.000Z'),
                now,
                lastDeliveredPeriodStart: null,
            })?.start.toISOString()
        ).toBe(periodStart.toISOString())
    })

    it('skips a period that was already delivered or claimed', () => {
        expect(
            reportIsDue({
                cadence: 'weekly',
                createdAt: new Date('2026-11-01T00:00:00.000Z'),
                now,
                lastDeliveredPeriodStart: periodStart,
            })
        ).toBeNull()
    })

    it('waits until the schedule has a completed period behind it', () => {
        expect(
            reportIsDue({
                cadence: 'weekly',
                createdAt: new Date('2026-12-07T12:00:00.000Z'),
                now,
                lastDeliveredPeriodStart: null,
            })
        ).toBeNull()
    })
})
