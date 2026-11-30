import { describe, expect, it } from 'vitest'

import {
    formatBytes,
    formatCompact,
    formatDuration,
    formatNumber,
    formatUtc,
    initials,
    lowerFirst,
    PLACEHOLDER,
    shortId,
    toDate,
} from './format'

describe('formatNumber', () => {
    it('groups thousands', () => {
        expect(formatNumber(1234567)).toBe('1,234,567')
    })
    it('never prints NaN or 0 for unreadable input', () => {
        expect(formatNumber(null)).toBe(PLACEHOLDER)
        expect(formatNumber(undefined)).toBe(PLACEHOLDER)
        expect(formatNumber(Number.NaN)).toBe(PLACEHOLDER)
        expect(formatNumber(Number.POSITIVE_INFINITY)).toBe(PLACEHOLDER)
    })
    it('keeps a real zero', () => {
        expect(formatNumber(0)).toBe('0')
    })
})

describe('formatCompact', () => {
    it('shortens large counters', () => {
        expect(formatCompact(1500)).toBe('1.5K')
    })
})

describe('formatBytes', () => {
    it('prints whole bytes below 1 KiB', () => {
        expect(formatBytes(0)).toBe('0 B')
        expect(formatBytes(512)).toBe('512 B')
    })
    it('uses binary units', () => {
        expect(formatBytes(1024)).toBe('1 KiB')
        expect(formatBytes(1536)).toBe('1.5 KiB')
        expect(formatBytes(5 * 1024 * 1024)).toBe('5 MiB')
    })
    it('does not print 1024 of a unit', () => {
        expect(formatBytes(1024 * 1024 - 1)).toBe('1 MiB')
    })
    it('rejects negatives and non numbers', () => {
        expect(formatBytes(-1)).toBe(PLACEHOLDER)
        expect(formatBytes(null)).toBe(PLACEHOLDER)
    })
})

describe('formatDuration', () => {
    it('picks the precision that matters at each size', () => {
        expect(formatDuration(420)).toBe('420 ms')
        expect(formatDuration(4200)).toBe('4.2 s')
        expect(formatDuration(42_000)).toBe('42 s')
        expect(formatDuration(185_000)).toBe('3m 05s')
        expect(formatDuration(7_440_000)).toBe('2h 04m')
        expect(formatDuration(273_600_000)).toBe('3d 4h')
    })
    it('truncates instead of rounding up into the next unit', () => {
        expect(formatDuration(59_999)).toBe('59 s')
        expect(formatDuration(999)).toBe('999 ms')
    })
    it('rejects negatives and non numbers', () => {
        expect(formatDuration(-5)).toBe(PLACEHOLDER)
        expect(formatDuration(undefined)).toBe(PLACEHOLDER)
    })
})

describe('formatUtc', () => {
    it('prints the absolute UTC time', () => {
        expect(formatUtc(new Date('2026-11-19T14:03:22.000Z'))).toBe(
            '2026-11-19 14:03:22 UTC'
        )
    })
    it('handles an invalid date', () => {
        expect(formatUtc(new Date('nope'))).toBe(PLACEHOLDER)
    })
})

describe('toDate', () => {
    it('parses ISO strings, numbers and dates', () => {
        expect(toDate('2026-11-19T14:03:22.000Z')?.getTime()).toBe(
            Date.UTC(2026, 10, 19, 14, 3, 22)
        )
        expect(toDate(0)?.getTime()).toBe(0)
        expect(toDate(new Date(5))?.getTime()).toBe(5)
    })
    it('returns null for nothing or garbage', () => {
        expect(toDate(null)).toBeNull()
        expect(toDate('')).toBeNull()
        expect(toDate('not a date')).toBeNull()
    })
})

describe('shortId', () => {
    it('cuts long ids and keeps short ones', () => {
        expect(shortId('3f9c2a71-aaaa-bbbb')).toBe('3f9c2a71')
        expect(shortId('abc')).toBe('abc')
        expect(shortId('abcdef', 4)).toBe('abcd')
    })
})

describe('lowerFirst', () => {
    it('lowercases only the first letter', () => {
        expect(lowerFirst('Rename project')).toBe('rename project')
        expect(lowerFirst('Roll back to API')).toBe('roll back to API')
        expect(lowerFirst('')).toBe('')
    })
})

describe('initials', () => {
    it('uses first and last word', () => {
        expect(initials('Ada Lovelace')).toBe('AL')
        expect(initials('Ada Augusta King')).toBe('AK')
    })
    it('reads the local part of an email', () => {
        expect(initials('ada.lovelace@example.com')).toBe('AL')
        expect(initials('ada@example.com')).toBe('AD')
    })
    it('falls back to a question mark', () => {
        expect(initials('   ')).toBe('?')
    })
})
