import { describe, expect, it } from 'vitest'

import { canonicalJson, containsSettingValue, sameValue } from './json'

describe('canonicalJson', () => {
    it('sorts keys so two construction paths serialise identically', () => {
        expect(canonicalJson({ b: 1, a: { d: 2, c: [3, 4] } })).toBe(
            canonicalJson({ a: { c: [3, 4], d: 2 }, b: 1 })
        )
    })

    it('normalises numbers that mean the same quantity', () => {
        expect(canonicalJson({ cpu: 0.5 })).toBe(canonicalJson({ cpu: 0.5 }))
        expect(canonicalJson(1)).toBe('1')
        expect(canonicalJson(1.5)).toBe('1.5')
    })

    it('drops undefined keys but keeps null values', () => {
        expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}')
    })

    it('rejects cycles and non-finite numbers instead of inventing a value', () => {
        const cycle: Record<string, unknown> = {}
        cycle.self = cycle

        expect(() => canonicalJson(cycle)).toThrow(/cyclic/)
        expect(() => canonicalJson({ a: Number.NaN })).toThrow(/non-finite/)
    })
})

describe('containsSettingValue', () => {
    it('keeps an enforced list of rows by value, not by reference', () => {
        const inherited = [{ name: 'PORT', value: '3000' }]

        expect(
            containsSettingValue(inherited, [
                { value: '3000', name: 'PORT' },
                { name: 'NEW', value: '1' },
            ])
        ).toBe(true)
        expect(containsSettingValue(inherited, [])).toBe(false)
        expect(
            containsSettingValue(inherited, [{ name: 'PORT', value: '4000' }])
        ).toBe(false)
    })
})

describe('sameValue', () => {
    it('compares by structure', () => {
        expect(sameValue({ a: 1, b: [2] }, { b: [2], a: 1 })).toBe(true)
        expect(sameValue([1, 2], [2, 1])).toBe(false)
        expect(sameValue(null, undefined)).toBe(false)
    })
})
