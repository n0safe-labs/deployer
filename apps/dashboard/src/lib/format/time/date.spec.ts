import { describe, expect, it } from 'vitest'

import { formatClock, formatDate, formatDateTime, formatTime } from './date'

const INSTANT = '2026-09-14T14:30:05.000Z'

describe('formatDateTime', () => {
    it('renders a UTC-pinned absolute date and time', () => {
        expect(formatDateTime(INSTANT)).toBe('Sep 14, 2026, 14:30 UTC')
        expect(formatDateTime(new Date(INSTANT))).toBe(
            'Sep 14, 2026, 14:30 UTC'
        )
        expect(formatDateTime(new Date(INSTANT).getTime())).toBe(
            'Sep 14, 2026, 14:30 UTC'
        )
    })

    it('renders midnight as 00, not 24', () => {
        expect(formatDateTime('2026-01-01T00:05:00.000Z')).toBe(
            'Jan 1, 2026, 00:05 UTC'
        )
    })

    it('falls back to an em dash for absent or unparseable input', () => {
        expect(formatDateTime(null)).toBe('—')
        expect(formatDateTime(undefined)).toBe('—')
        expect(formatDateTime('not a date')).toBe('—')
        expect(formatDateTime(Number.NaN)).toBe('—')
        expect(formatDateTime(new Date('nope'))).toBe('—')
    })
})

describe('formatDate', () => {
    it('renders only the UTC date', () => {
        expect(formatDate(INSTANT)).toBe('Sep 14, 2026')
        // Near-midnight instants stay on their UTC day in any viewer zone.
        expect(formatDate('2026-09-14T23:30:00.000Z')).toBe('Sep 14, 2026')
    })

    it('falls back like formatDateTime', () => {
        expect(formatDate(null)).toBe('—')
        expect(formatDate('nope')).toBe('—')
    })
})

describe('formatTime', () => {
    it('renders the UTC time with its suffix', () => {
        expect(formatTime(INSTANT)).toBe('14:30 UTC')
        expect(formatTime('2026-01-01T00:05:00.000Z')).toBe('00:05 UTC')
    })

    it('falls back like formatDateTime', () => {
        expect(formatTime(undefined)).toBe('—')
    })
})

describe('formatClock', () => {
    it('renders a fixed-width HH:MM:SS clock', () => {
        const clock = formatClock(INSTANT)
        expect(clock).toBe('14:30:05')
        expect(clock).toHaveLength(8)
        expect(formatClock('2026-01-01T00:05:00.000Z')).toBe('00:05:00')
    })

    it('falls back like formatDateTime', () => {
        expect(formatClock(null)).toBe('—')
        expect(formatClock('nope')).toBe('—')
    })
})
