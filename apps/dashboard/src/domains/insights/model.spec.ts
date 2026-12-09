import type {
    ReleaseInsightTotals,
    ReleaseInsights,
} from '@deployer/bff-contracts'
import { describe, expect, it } from 'vitest'

import {
    activityDays,
    activitySummary,
    windowSuccessRate,
    type ActivityDay,
} from './model'

function seriesPoint(
    at: string,
    releases: number,
    successRate: number | null
): ReleaseInsights['series'][number] {
    return { at, releases, rollbacks: 0, successRate }
}

function totals(successRate: number | null): ReleaseInsightTotals {
    return {
        releases: 30,
        rollbacks: 1,
        successRate,
        averageDurationMs: 65_000,
    }
}

describe('activityDays', () => {
    it('keeps the daily total and never fabricates a success/failure split', () => {
        const days = activityDays(
            [seriesPoint('2026-11-30T00:00:00.000Z', 3, 50)],
            1,
            Date.UTC(2026, 10, 30, 12)
        )
        expect(days).toEqual([{ day: '2026-11-30', total: 3 }])
        expect(days[0]).not.toHaveProperty('succeeded')
        expect(days[0]).not.toHaveProperty('failed')
        expect(days[0]).not.toHaveProperty('open')
    })

    it('fills days absent from the series with zero and ends today', () => {
        const days = activityDays(
            [
                seriesPoint('2026-12-01T00:00:00.000Z', 2, 100),
                seriesPoint('2026-11-10T00:00:00.000Z', 9, 100),
            ],
            14,
            Date.UTC(2026, 11, 9, 12)
        )
        expect(days).toHaveLength(14)
        expect(days[0]).toEqual({ day: '2026-11-26', total: 0 })
        expect(days[days.length - 1]).toEqual({ day: '2026-12-09', total: 0 })
        expect(days.find((day) => day.day === '2026-12-01')).toEqual({
            day: '2026-12-01',
            total: 2,
        })
        expect(days.filter((day) => day.total === 0)).toHaveLength(13)
    })
})

describe('activitySummary', () => {
    it('mentions the total and the busiest day without outcome words', () => {
        const counts = [0, 0, 0, 1, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0]
        const days: ActivityDay[] = counts.map((total, index) => ({
            day: `2026-12-${String(index + 1).padStart(2, '0')}`,
            total,
        }))
        const summary = activitySummary(days)
        expect(summary).toContain('6 deployments')
        expect(summary).toContain('Busiest day 2026-12-05 with 5')
        expect(summary.toLowerCase()).not.toContain('live')
        expect(summary.toLowerCase()).not.toContain('failed')
    })

    it('says so when the window has no deployment', () => {
        const days: ActivityDay[] = Array.from({ length: 14 }, (_, index) => ({
            day: `2026-12-${String(index + 1).padStart(2, '0')}`,
            total: 0,
        }))
        expect(activitySummary(days)).toBe(
            'No deployments in the last 14 days.'
        )
    })
})

describe('windowSuccessRate', () => {
    it('reads the window totals and nothing else', () => {
        expect(windowSuccessRate(null)).toBeNull()
        expect(windowSuccessRate(undefined)).toBeNull()
        expect(windowSuccessRate(totals(87))).toBe(87)
        expect(windowSuccessRate(totals(null))).toBeNull()
    })
})
