import { describe, expect, it } from 'vitest'

import { formatBytes } from './bytes'

describe('formatBytes', () => {
    it('formats whole bytes below one kibibyte', () => {
        expect(formatBytes(0)).toBe('0 B')
        expect(formatBytes(512)).toBe('512 B')
        expect(formatBytes(1023)).toBe('1023 B')
    })

    it('steps up at exact IEC boundaries', () => {
        expect(formatBytes(1024)).toBe('1 KiB')
        expect(formatBytes(1024 ** 2)).toBe('1 MiB')
        expect(formatBytes(1024 ** 3)).toBe('1 GiB')
        expect(formatBytes(1024 ** 4)).toBe('1 TiB')
    })

    it('keeps precision by magnitude and trims trailing zeros', () => {
        expect(formatBytes(1536)).toBe('1.5 KiB')
        expect(formatBytes(10 * 1024)).toBe('10 KiB')
        expect(formatBytes(5.25 * 1024 ** 2)).toBe('5.25 MiB')
    })

    it('honours an explicit fixed precision', () => {
        expect(formatBytes(1536, { decimals: 2 })).toBe('1.50 KiB')
        expect(formatBytes(1536, { decimals: 0 })).toBe('2 KiB')
    })

    it('caps at TiB instead of inventing larger units', () => {
        expect(formatBytes(1024 ** 5)).toBe('1024 TiB')
    })

    it('falls back to an em dash for absent or impossible input', () => {
        expect(formatBytes(null)).toBe('—')
        expect(formatBytes(undefined)).toBe('—')
        expect(formatBytes(Number.NaN)).toBe('—')
        expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('—')
        expect(formatBytes(-1)).toBe('—')
    })
})
