import { describe, expect, it } from 'vitest'

import { formatAbsoluteTime, formatRelativeTime } from './time'

const NOW = new Date('2026-09-14T14:30:00.000Z')
const NOW_MS = NOW.getTime()
const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('formatRelativeTime', () => {
    it('says just now inside ten seconds, in either direction', () => {
        expect(formatRelativeTime(NOW_MS, NOW)).toBe('just now')
        expect(formatRelativeTime(NOW_MS - 9_999, NOW)).toBe('just now')
        expect(formatRelativeTime(NOW_MS + 9_999, NOW)).toBe('just now')
    })

    it('uses seconds from ten to fifty-nine', () => {
        expect(formatRelativeTime(NOW_MS - 10 * SECOND, NOW)).toBe('10 sec ago')
        expect(formatRelativeTime(NOW_MS - 45 * SECOND, NOW)).toBe('45 sec ago')
        expect(formatRelativeTime(NOW_MS + 45 * SECOND, NOW)).toBe('in 45 sec')
    })

    it('uses floored minutes below an hour', () => {
        expect(formatRelativeTime(NOW_MS - 60 * SECOND, NOW)).toBe('1 min ago')
        expect(formatRelativeTime(NOW_MS - 5 * MINUTE, NOW)).toBe('5 min ago')
        expect(formatRelativeTime(NOW_MS + 5 * MINUTE, NOW)).toBe('in 5 min')
        expect(
            formatRelativeTime(NOW_MS - (59 * MINUTE + 59 * SECOND), NOW)
        ).toBe('59 min ago')
    })

    it('uses floored hours below a day', () => {
        expect(formatRelativeTime(NOW_MS - 60 * MINUTE, NOW)).toBe('1 hr ago')
        expect(formatRelativeTime(NOW_MS - 3 * HOUR, NOW)).toBe('3 hr ago')
        expect(formatRelativeTime(NOW_MS + 3 * HOUR, NOW)).toBe('in 3 hr')
        expect(
            formatRelativeTime(NOW_MS - (23 * HOUR + 59 * MINUTE), NOW)
        ).toBe('23 hr ago')
    })

    it('uses floored days below thirty', () => {
        expect(formatRelativeTime(NOW_MS - 24 * HOUR, NOW)).toBe('1 d ago')
        expect(formatRelativeTime(NOW_MS - 2 * DAY, NOW)).toBe('2 d ago')
        expect(formatRelativeTime(NOW_MS + 2 * DAY, NOW)).toBe('in 2 d')
        expect(formatRelativeTime(NOW_MS - 29 * DAY, NOW)).toBe('29 d ago')
    })

    it('falls back to the absolute date at thirty days', () => {
        expect(formatRelativeTime(NOW_MS - 30 * DAY, NOW)).toBe('Aug 15, 2026')
        expect(formatRelativeTime(NOW_MS + 30 * DAY, NOW)).toBe('Oct 14, 2026')
    })

    it('accepts Date and ISO-string values and a numeric now', () => {
        expect(formatRelativeTime(new Date(NOW_MS - 5 * MINUTE), NOW)).toBe(
            '5 min ago'
        )
        expect(
            formatRelativeTime(
                new Date(NOW_MS - 5 * MINUTE).toISOString(),
                NOW_MS
            )
        ).toBe('5 min ago')
    })

    it('falls back to an em dash for invalid value or now', () => {
        expect(formatRelativeTime('not a date', NOW)).toBe('—')
        expect(formatRelativeTime(NOW_MS, Number.NaN)).toBe('—')
        expect(formatRelativeTime(Number.NaN, NOW)).toBe('—')
    })
})

describe('formatAbsoluteTime', () => {
    it('delegates to the UTC absolute form for tooltips', () => {
        expect(formatAbsoluteTime(NOW)).toBe('Sep 14, 2026, 14:30 UTC')
        expect(formatAbsoluteTime('2026-09-14T14:30:00.000Z')).toBe(
            'Sep 14, 2026, 14:30 UTC'
        )
        expect(formatAbsoluteTime(null)).toBe('—')
    })
})
