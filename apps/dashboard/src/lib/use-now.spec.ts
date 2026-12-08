import { describe, expect, it } from 'vitest'

import { nowSnapshot } from './use-now'

const INTERVAL = 30_000

describe('nowSnapshot', () => {
    it('returns the same value for two times in one bucket', () => {
        expect(nowSnapshot(1_000, INTERVAL)).toBe(0)
        expect(nowSnapshot(29_999, INTERVAL)).toBe(0)
        expect(nowSnapshot(1_000, INTERVAL)).toBe(nowSnapshot(29_999, INTERVAL))
    })

    it('advances by exactly one interval at the bucket boundary', () => {
        expect(nowSnapshot(29_999, INTERVAL)).toBe(0)
        expect(nowSnapshot(30_000, INTERVAL)).toBe(INTERVAL)
        expect(
            nowSnapshot(30_000, INTERVAL) - nowSnapshot(29_999, INTERVAL)
        ).toBe(INTERVAL)
    })

    it('is always a multiple of the interval', () => {
        for (const now of [0, 1, 29_999, 30_000, 1_700_000_123_456]) {
            expect(nowSnapshot(now, INTERVAL) % INTERVAL).toBe(0)
        }
    })

    it('honours a custom interval', () => {
        expect(nowSnapshot(9_999, 10_000)).toBe(0)
        expect(nowSnapshot(10_000, 10_000)).toBe(10_000)
        expect(nowSnapshot(1_700_000_123_456, 1_000) % 1_000).toBe(0)
    })

    it('truncates milliseconds within the interval', () => {
        const now = 1_700_000_123_456
        const snapshot = nowSnapshot(now, INTERVAL)
        expect(now - snapshot).toBeGreaterThanOrEqual(0)
        expect(now - snapshot).toBeLessThan(INTERVAL)
    })
})
