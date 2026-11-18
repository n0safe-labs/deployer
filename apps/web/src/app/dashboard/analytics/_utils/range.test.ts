import { describe, expect, it } from 'vitest'

import {
    allowedGranularities,
    bucketLabel,
    bucketMs,
    bucketUnit,
    coerceCompare,
    coerceTimeRange,
    finestGranularity,
    widerRange,
} from './range'

describe('analytics range helpers', () => {
    it('only offers granularities that give a readable series', () => {
        expect(allowedGranularities('1h')).toEqual(['minute'])
        expect(allowedGranularities('1d')).toEqual(['hour'])
        expect(allowedGranularities('7d')).toEqual(['hour', 'day'])
        expect(allowedGranularities('30d')).toEqual(['day'])
        // 90 d is the widest range: no `1y`, so the 200-bucket cap never bites.
        expect(allowedGranularities('90d')).toEqual(['day'])
    })
    it('derives the FINEST valid granularity, not the coarsest', () => {
        expect(finestGranularity('1h')).toBe('minute')
        expect(finestGranularity('3d')).toBe('hour')
        expect(finestGranularity('7d')).toBe('hour')
        expect(finestGranularity('30d')).toBe('day')
    })
    it('states the bucket size in words', () => {
        expect(bucketUnit('minute')).toBe('one minute')
        expect(bucketUnit('hour')).toBe('one hour')
        expect(bucketUnit('day')).toBe('one day')
    })
    it('reads the range from the URL, falling back to seven days', () => {
        expect(coerceTimeRange('7d')).toBe('7d')
        expect(coerceTimeRange('1y')).toBe('7d')
        expect(coerceTimeRange(null)).toBe('7d')
        expect(coerceTimeRange('nonsense')).toBe('7d')
    })
    it('reads the compare mode from the URL, defaulting to none', () => {
        expect(coerceCompare('previous')).toBe('previous')
        expect(coerceCompare('none')).toBe('none')
        expect(coerceCompare(null)).toBe('none')
        expect(coerceCompare('sideways')).toBe('none')
    })
    it('places the window from the payload, not the browser clock', () => {
        // The chart's window is the plotted buckets: count × bucket length.
        expect(bucketMs('minute')).toBe(60_000)
        expect(bucketMs('hour')).toBe(3_600_000)
        expect(bucketMs('day')).toBe(86_400_000)
    })
    it('widens one step at a time, and stops at ninety days', () => {
        expect(widerRange('1h')).toBe('6h')
        expect(widerRange('7d')).toBe('30d')
        expect(widerRange('90d')).toBeUndefined()
    })
    it('labels buckets in UTC', () => {
        expect(bucketLabel('2026-10-09T14:05:00Z', 'hour', '1d')).toBe('14:05')
        expect(bucketLabel('2026-10-09T14:05:00Z', 'hour', '7d')).toBe(
            'Oct 9 14:05'
        )
        expect(bucketLabel('2026-10-09T14:05:00Z', 'day', '30d')).toBe('Oct 9')
    })
})
