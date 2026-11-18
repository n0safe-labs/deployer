import { describe, expect, it } from 'vitest'

import { formatNumber } from './number'

describe('formatNumber', () => {
    it('prints counts as integers with grouping', () => {
        expect(formatNumber(0)).toBe('0')
        expect(formatNumber(1)).toBe('1')
        expect(formatNumber(999)).toBe('999')
        expect(formatNumber(1000)).toBe('1,000')
        expect(formatNumber(1500)).toBe('1,500')
    })

    it('honours fixed precision', () => {
        expect(formatNumber(1234.5, { digits: 1 })).toBe('1,234.5')
        expect(formatNumber(1234.5, { digits: 2 })).toBe('1,234.50')
        expect(formatNumber(1500, { digits: 1 })).toBe('1,500.0')
    })

    it('falls back for absent or impossible input', () => {
        expect(formatNumber(null)).toBe('—')
        expect(formatNumber(undefined)).toBe('—')
        expect(formatNumber(Number.NaN)).toBe('—')
        expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('—')
        expect(formatNumber(null, { fallback: 'n/a' })).toBe('n/a')
    })
})
