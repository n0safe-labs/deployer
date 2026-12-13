import { describe, expect, it } from 'vitest'

import { formatDurationMs, formatDurationSeconds } from './duration'

describe('formatDurationMs', () => {
    it('shows plain seconds under a minute, truncating sub-second input', () => {
        expect(formatDurationMs(0)).toBe('0s')
        expect(formatDurationMs(45_000)).toBe('45s')
        expect(formatDurationMs(44_999)).toBe('44s')
    })

    it('shows minutes and zero-padded seconds under an hour', () => {
        expect(formatDurationMs(60_000)).toBe('1m 00s')
        expect(formatDurationMs(185_000)).toBe('3m 05s')
        expect(formatDurationMs(3_599_000)).toBe('59m 59s')
    })

    it('shows hours and zero-padded minutes under a day', () => {
        expect(formatDurationMs(3_600_000)).toBe('1h 00m')
        expect(formatDurationMs(7_800_000)).toBe('2h 10m')
        expect(formatDurationMs(7_230_000)).toBe('2h 00m')
    })

    it('shows days and unpadded hours from a day up', () => {
        expect(formatDurationMs(86_400_000)).toBe('1d 0h')
        expect(formatDurationMs(100_800_000)).toBe('1d 4h')
    })

    it('falls back to an em dash for absent, non-finite, or negative input', () => {
        expect(formatDurationMs(null)).toBe('—')
        expect(formatDurationMs(undefined)).toBe('—')
        expect(formatDurationMs(Number.NaN)).toBe('—')
        expect(formatDurationMs(Number.POSITIVE_INFINITY)).toBe('—')
        expect(formatDurationMs(-1_000)).toBe('—')
    })
})

describe('formatDurationSeconds', () => {
    it('mirrors the millisecond form in whole seconds', () => {
        expect(formatDurationSeconds(45)).toBe('45s')
        expect(formatDurationSeconds(185)).toBe('3m 05s')
        expect(formatDurationSeconds(7_800)).toBe('2h 10m')
        expect(formatDurationSeconds(100_800)).toBe('1d 4h')
    })

    it('truncates fractional seconds', () => {
        expect(formatDurationSeconds(45.9)).toBe('45s')
    })

    it('falls back like the millisecond form', () => {
        expect(formatDurationSeconds(null)).toBe('—')
        expect(formatDurationSeconds(-5)).toBe('—')
    })
})
