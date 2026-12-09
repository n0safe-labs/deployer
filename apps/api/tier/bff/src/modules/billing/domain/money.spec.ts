import { describe, expect, it } from 'vitest'

import { currencyExponent, minorToDecimalString, taxMinor } from './money'

describe('currencyExponent', () => {
    it('uses the contract map and the ISO default of two', () => {
        expect(currencyExponent('usd')).toBe(2)
        expect(currencyExponent('jpy')).toBe(0)
        expect(currencyExponent('kwd')).toBe(3)
        expect(currencyExponent('zzz')).toBe(2)
        expect(currencyExponent('EUR')).toBe(2)
    })
})

describe('minorToDecimalString', () => {
    it('renders the currency exponent without floating point', () => {
        expect(minorToDecimalString(1234, 2)).toBe('12.34')
        expect(minorToDecimalString(5, 2)).toBe('0.05')
        expect(minorToDecimalString(0, 2)).toBe('0.00')
        expect(minorToDecimalString(1234, 0)).toBe('1234')
        expect(minorToDecimalString(1234567, 3)).toBe('1234.567')
        expect(minorToDecimalString(-5, 2)).toBe('-0.05')
    })
})

describe('taxMinor', () => {
    it('floors the exact basis-points product', () => {
        // 999 × 825 / 10000 = 82.4175 -> 82
        expect(taxMinor(999, 825)).toBe(82)
        // 100 × 2000 / 10000 = 20
        expect(taxMinor(100, 2000)).toBe(20)
        expect(taxMinor(0, 825)).toBe(0)
        expect(taxMinor(12_345, 0)).toBe(0)
        expect(taxMinor(12_345, 10_000)).toBe(12_345)
    })
})
