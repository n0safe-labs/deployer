import { describe, expect, it } from 'vitest'

import { formatInteger, formatNumber } from './number'

describe('formatNumber', () => {
    it('groups thousands in en-US', () => {
        expect(formatNumber(1234567)).toBe('1,234,567')
        expect(formatNumber(0)).toBe('0')
        expect(formatNumber(-42)).toBe('-42')
    })

    it('keeps up to three fraction digits by default', () => {
        expect(formatNumber(1234.567)).toBe('1,234.567')
        expect(formatNumber(1.5)).toBe('1.5')
    })

    it('fixes precision when decimals are given', () => {
        expect(formatNumber(1234.5, { decimals: 2 })).toBe('1,234.50')
        expect(formatNumber(1234.567, { decimals: 0 })).toBe('1,235')
    })

    it('falls back to an em dash for absent or non-finite input', () => {
        expect(formatNumber(null)).toBe('—')
        expect(formatNumber(undefined)).toBe('—')
        expect(formatNumber(Number.NaN)).toBe('—')
        expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('—')
        expect(formatNumber(Number.NEGATIVE_INFINITY)).toBe('—')
    })
})

describe('formatInteger', () => {
    it('rounds to a whole grouped number', () => {
        expect(formatInteger(1234.6)).toBe('1,235')
        expect(formatInteger(0)).toBe('0')
    })

    it('falls back like formatNumber', () => {
        expect(formatInteger(null)).toBe('—')
        expect(formatInteger(Number.NaN)).toBe('—')
    })
})
