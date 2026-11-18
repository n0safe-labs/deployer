import { describe, expect, it } from 'vitest'

import { formatBytes } from './bytes'

describe('formatBytes', () => {
    it('uses IEC units and never KB', () => {
        expect(formatBytes(1500)).toBe('1.46 KiB')
        expect(formatBytes(1024)).toBe('1 KiB')
        expect(formatBytes(250 * 1024 ** 2)).toBe('250 MiB')
        expect(formatBytes(100 * 1024 ** 2)).toBe('100 MiB')
        expect(formatBytes(512)).toBe('512 B')
    })

    it('keeps boundary values unsplit', () => {
        expect(formatBytes(0)).toBe('0 B')
        expect(formatBytes(1)).toBe('1 B')
        expect(formatBytes(999)).toBe('999 B')
        expect(formatBytes(1000)).toBe('1000 B')
    })

    it('keeps three-digit scaled values intact', () => {
        // The old `/.?0+$/` trim turned 100 MiB into "1 MiB" and 250 into "25".
        for (const bytes of [100, 110, 200, 250, 300, 990]) {
            expect(formatBytes(bytes * 1024 ** 2)).toBe(`${String(bytes)} MiB`)
        }
    })

    it('falls back for absent or impossible input', () => {
        expect(formatBytes(null)).toBe('—')
        expect(formatBytes(undefined)).toBe('—')
        expect(formatBytes(Number.NaN)).toBe('—')
        expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('—')
        expect(formatBytes(-1)).toBe('—')
        expect(formatBytes(Number.NaN, 'n/a')).toBe('n/a')
    })
})
