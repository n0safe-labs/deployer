import { describe, expect, it } from 'vitest'

import {
    allowedGranularities,
    bucketLabel,
    coerceGranularity,
    coerceTimeRange,
    deploymentUsageRange,
} from './range'

describe('analytics range helpers', () => {
    it('only offers granularities that give a readable series', () => {
        expect(allowedGranularities('1h')).toEqual(['minute'])
        expect(allowedGranularities('1d')).toEqual(['hour'])
        expect(allowedGranularities('30d')).toEqual(['day'])
        expect(allowedGranularities('1y')).toEqual(['day'])
    })
    it('coerces an invalid granularity', () => {
        expect(coerceGranularity('30d', 'minute')).toBe('day')
        expect(coerceGranularity('3d', 'hour')).toBe('hour')
    })
    it('reads the range from the URL, falling back to 24 hours', () => {
        expect(coerceTimeRange('7d')).toBe('7d')
        expect(coerceTimeRange(null)).toBe('1d')
        expect(coerceTimeRange('nonsense')).toBe('1d')
    })
    it('labels buckets in UTC', () => {
        expect(bucketLabel('2026-10-09T14:05:00Z', 'hour', '1d')).toBe('14:05')
        expect(bucketLabel('2026-10-09T14:05:00Z', 'hour', '7d')).toBe(
            'Oct 9 14:05'
        )
        expect(bucketLabel('2026-10-09T14:05:00Z', 'day', '30d')).toBe('Oct 9')
    })
    it('maps a range to the day-sized windows deployment usage accepts', () => {
        expect(deploymentUsageRange('1h')).toBe('1d')
        expect(deploymentUsageRange('12h')).toBe('1d')
        expect(deploymentUsageRange('7d')).toBe('7d')
        expect(deploymentUsageRange('1y')).toBe('90d')
    })
})
