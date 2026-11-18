import { describe, expect, it } from 'vitest'

import { formatPercent } from './percent'

describe('formatPercent', () => {
    it('takes a fraction only when told', () => {
        expect(formatPercent(0.042, { scale: 'fraction' })).toBe('4.2%')
        expect(formatPercent(0.4, { scale: 'fraction' })).toBe('40%')
        expect(formatPercent(0.0995, { scale: 'fraction' })).toBe('9.95%')
        expect(formatPercent(1, { scale: 'fraction' })).toBe('100%')
    })

    it('takes a 0–100 value only when told', () => {
        expect(formatPercent(4.2, { scale: 'percent' })).toBe('4.2%')
        expect(formatPercent(42, { scale: 'percent' })).toBe('42%')
        expect(formatPercent(100, { scale: 'percent' })).toBe('100%')
    })

    it('rounds above 10 and keeps up to two decimals below', () => {
        expect(formatPercent(0.4, { scale: 'percent' })).toBe('0.4%')
        expect(formatPercent(0.1234, { scale: 'fraction' })).toBe('12%')
        expect(formatPercent(9.95, { scale: 'percent' })).toBe('9.95%')
        expect(formatPercent(10, { scale: 'percent' })).toBe('10%')
    })

    it('prints zero as zero', () => {
        expect(formatPercent(0, { scale: 'fraction' })).toBe('0%')
        expect(formatPercent(0, { scale: 'percent' })).toBe('0%')
    })

    it('falls back for absent or impossible input', () => {
        expect(formatPercent(null, { scale: 'fraction' })).toBe('—')
        expect(formatPercent(undefined, { scale: 'percent' })).toBe('—')
        expect(formatPercent(Number.NaN, { scale: 'percent' })).toBe('—')
        expect(formatPercent(null, { scale: 'percent', fallback: 'n/a' })).toBe(
            'n/a'
        )
    })
})
