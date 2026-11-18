import { describe, expect, it } from 'vitest'

import { formatDurationMs, formatDurationSeconds } from './duration'

describe('formatDurationSeconds', () => {
    it('pads seconds inside a minute', () => {
        expect(formatDurationSeconds(0)).toBe('0s')
        expect(formatDurationSeconds(45)).toBe('45s')
        expect(formatDurationSeconds(185)).toBe('3m 05s')
        expect(formatDurationSeconds(7800)).toBe('2h 10m')
        expect(formatDurationSeconds(100_800)).toBe('1d 4h')
    })

    it('floors fractions instead of printing them', () => {
        expect(formatDurationSeconds(59.9)).toBe('59s')
        expect(formatDurationSeconds(1000)).toBe('16m 40s')
    })

    it('falls back for absent or impossible input', () => {
        expect(formatDurationSeconds(null)).toBe('—')
        expect(formatDurationSeconds(undefined)).toBe('—')
        expect(formatDurationSeconds(Number.NaN)).toBe('—')
        expect(formatDurationSeconds(-1)).toBe('—')
    })
})

describe('formatDurationMs', () => {
    it('delegates to the seconds format', () => {
        expect(formatDurationMs(45_000)).toBe('45s')
        expect(formatDurationMs(185_000)).toBe('3m 05s')
        expect(formatDurationMs(999)).toBe('0s')
    })

    it('falls back for absent or impossible input', () => {
        expect(formatDurationMs(null)).toBe('—')
        expect(formatDurationMs(undefined)).toBe('—')
        expect(formatDurationMs(Number.NaN)).toBe('—')
    })
})
