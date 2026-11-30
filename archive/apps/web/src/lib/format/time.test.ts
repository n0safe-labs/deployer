import { describe, expect, it } from 'vitest'

import {
    formatAbsolute,
    formatDuration,
    formatRelative,
    now,
    setNow,
} from './time'

const NOW = Date.parse('2026-11-15T12:00:00Z')
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()

describe('formatAbsolute', () => {
    it('is UTC and labelled, whatever the runtime zone', () => {
        expect(formatAbsolute('2026-09-14T14:30:00.000Z')).toBe(
            'Sep 14, 2026, 14:30 UTC'
        )
        expect(formatAbsolute(NOW)).toBe('Nov 15, 2026, 12:00 UTC')
        expect(formatAbsolute(null)).toBe('—')
        expect(formatAbsolute('garbage')).toBe('—')
    })
})

describe('formatRelative', () => {
    it('renders a future expiry as a countdown, never "just now"', () => {
        expect(formatRelative(at(5 * 60_000), NOW)).toBe('in 5 min')
        expect(formatRelative(at(30_000), NOW)).toBe('in 30s')
        expect(formatRelative(at(2 * 3_600_000), NOW)).toBe('in 2 h')
        expect(formatRelative(at(3 * 86_400_000), NOW)).toBe('in 3 d')
    })

    it('counts a past moment one way', () => {
        expect(formatRelative(at(-30_000), NOW)).toBe('just now')
        expect(formatRelative(at(-45_000), NOW)).toBe('just now')
        expect(formatRelative(at(-59_000), NOW)).toBe('just now')
        expect(formatRelative(at(-60_000), NOW)).toBe('1 min ago')
        expect(formatRelative(at(-5 * 60_000), NOW)).toBe('5 min ago')
        expect(formatRelative(at(-2 * 3_600_000), NOW)).toBe('2 h ago')
        expect(formatRelative(at(-3 * 86_400_000), NOW)).toBe('3 d ago')
        expect(formatRelative(at(0), NOW)).toBe('just now')
    })

    it('tolerates junk and clock skew in the sub-minute future', () => {
        expect(formatRelative(at(500), NOW)).toBe('in 1s')
        expect(formatRelative(at(5_000), NOW)).toBe('in 5s')
        expect(formatRelative(null, NOW)).toBe('—')
        expect(formatRelative('nope', NOW)).toBe('—')
        expect(formatRelative(undefined, NOW, 'n/a')).toBe('n/a')
    })
})

describe('formatDuration', () => {
    it('has one shape, with seconds padded inside a minute', () => {
        expect(formatDuration(42_000)).toBe('42s')
        expect(formatDuration(59_999)).toBe('59s')
        expect(formatDuration(60_000)).toBe('1m 00s')
        expect(formatDuration(185_000)).toBe('3m 05s')
        expect(formatDuration(8_040_000)).toBe('2h 14m')
        expect(formatDuration(100_800_000)).toBe('1d 4h')
        expect(formatDuration(0)).toBe('0s')
    })

    it('rejects absent, non-finite and negative input', () => {
        expect(formatDuration(null)).toBe('—')
        expect(formatDuration(undefined)).toBe('—')
        expect(formatDuration(Number.NaN)).toBe('—')
        expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('—')
        expect(formatDuration(-1)).toBe('—')
    })
})

describe('now', () => {
    it('is the injected clock', () => {
        setNow(() => 1234)
        expect(now()).toBe(1234)
        setNow(null)
        expect(now()).toBeGreaterThan(1_600_000_000_000)
    })
})
