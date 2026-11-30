import { describe, expect, it } from 'vitest'

import { formatTimeAgo, freshnessText, freshnessTone } from '../freshness'

const NOW = Date.parse('2026-11-15T12:00:00Z')

describe('formatTimeAgo', () => {
    it('says "never" without a timestamp', () => {
        expect(formatTimeAgo(null, NOW)).toBe('never')
        expect(formatTimeAgo(undefined, NOW)).toBe('never')
        expect(formatTimeAgo(0, NOW)).toBe('never')
    })

    it('collapses the first seconds to "just now"', () => {
        expect(formatTimeAgo(NOW, NOW)).toBe('just now')
        expect(formatTimeAgo(NOW - 4_000, NOW)).toBe('just now')
    })

    it('counts minutes, hours and days', () => {
        expect(formatTimeAgo(NOW - 50_000, NOW)).toBe('just now')
        expect(formatTimeAgo(NOW - 60_000, NOW)).toBe('1 min ago')
        expect(formatTimeAgo(NOW - 3 * 60_000, NOW)).toBe('3 min ago')
        expect(formatTimeAgo(NOW - 2 * 3_600_000, NOW)).toBe('2 h ago')
        expect(formatTimeAgo(NOW - 4 * 86_400_000, NOW)).toBe('4 d ago')
    })

    it('renders a small future skew as a countdown, not a negative age', () => {
        expect(formatTimeAgo(NOW + 5_000, NOW)).toBe('in 5s')
    })
})

describe('freshnessText', () => {
    it('distinguishes "not loaded yet" from an old fetch', () => {
        expect(freshnessText(null, NOW)).toBe('Not loaded yet')
        expect(freshnessText(0, NOW)).toBe('Not loaded yet')
        expect(freshnessText(NOW - 70_000, NOW)).toBe('Updated 1 min ago')
    })
})

describe('freshnessTone', () => {
    it('is idle before the first fetch, live in the window, stale after it', () => {
        expect(freshnessTone(undefined, NOW)).toBe('idle')
        expect(freshnessTone(0, NOW)).toBe('idle')
        expect(freshnessTone(NOW - 5_000, NOW)).toBe('live')
        expect(freshnessTone(NOW - 45_000, NOW)).toBe('stale')
        expect(freshnessTone(NOW - 45_000, NOW, 60_000)).toBe('live')
    })
})
