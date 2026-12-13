import { describe, expect, it } from 'vitest'

import { formatPercent } from './percent'

describe('formatPercent', () => {
    it('renders the same value from either scale', () => {
        expect(formatPercent(0.125, { scale: 'fraction' })).toBe('12.5%')
        expect(formatPercent(12.5, { scale: 'percent' })).toBe('12.5%')
    })

    it('handles zero and a whole', () => {
        expect(formatPercent(0, { scale: 'fraction' })).toBe('0%')
        expect(formatPercent(1, { scale: 'fraction' })).toBe('100%')
        expect(formatPercent(100, { scale: 'percent' })).toBe('100%')
    })

    it('keeps up to two decimals by default and fixes precision on request', () => {
        expect(formatPercent(0.333333, { scale: 'fraction' })).toBe('33.33%')
        expect(
            formatPercent(0.123456, { scale: 'fraction', decimals: 1 })
        ).toBe('12.3%')
        expect(formatPercent(12.5, { scale: 'percent', decimals: 2 })).toBe(
            '12.50%'
        )
    })

    it('throws instead of guessing when scale is missing or unknown', () => {
        expect(() =>
            // @ts-expect-error scale is required, there is no default
            formatPercent(0.1, {})
        ).toThrow(TypeError)
        expect(() => formatPercent(0.1, { scale: 'bogus' } as never)).toThrow(
            TypeError
        )
    })

    it('falls back to an em dash for absent or non-finite input', () => {
        expect(formatPercent(null, { scale: 'fraction' })).toBe('—')
        expect(formatPercent(undefined, { scale: 'percent' })).toBe('—')
        expect(formatPercent(Number.NaN, { scale: 'fraction' })).toBe('—')
        expect(
            formatPercent(Number.POSITIVE_INFINITY, { scale: 'percent' })
        ).toBe('—')
    })
})
