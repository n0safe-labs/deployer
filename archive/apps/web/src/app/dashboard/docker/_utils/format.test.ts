import { describe, expect, it } from 'vitest'

import { formatBytes, shortId } from './format'

describe('formatBytes', () => {
    it('formats units', () => {
        expect(formatBytes(0)).toBe('0 B')
        expect(formatBytes(1536)).toBe('1.5 KiB')
        expect(formatBytes(1024 * 1024)).toBe('1 MiB')
        expect(formatBytes(5 * 1024 ** 3)).toBe('5 GiB')
    })
    it('keeps three-digit values intact (P0-9)', () => {
        expect(formatBytes(100 * 1024 ** 2)).toBe('100 MiB')
        expect(formatBytes(250 * 1024 ** 2)).toBe('250 MiB')
        expect(formatBytes(999)).toBe('999 B')
        expect(formatBytes(1000)).toBe('1000 B')
        expect(formatBytes(1500)).toBe('1.46 KiB')
    })
    it('falls back on bad input', () => {
        expect(formatBytes(null)).toBe('—')
        expect(formatBytes(undefined)).toBe('—')
        expect(formatBytes(-1)).toBe('—')
        expect(formatBytes(Number.NaN, 'n/a')).toBe('n/a')
    })
})

describe('shortId', () => {
    it('drops the sha256 prefix', () => {
        expect(shortId('sha256:abcdef0123456789')).toBe('abcdef012345')
        expect(shortId(null)).toBe('—')
    })
})
