import { describe, expect, it } from 'vitest'

import { containsSettingValue, sameValue } from './setting-value'

/**
 * Mirrors `apps/dashboard/src/domains/tree/settings.spec.ts`: the same fixtures must pass on both
 * sides, because a value refused by one and accepted by the other is an unenforceable setting.
 */
describe('containsSettingValue', () => {
    it('keeps an enforced list of rows by value, not by reference', () => {
        const inherited = [
            { name: 'PORT', value: '3000' },
            { name: 'LOG_LEVEL', value: 'info' },
        ]
        const next = [
            { value: '3000', name: 'PORT' },
            { name: 'LOG_LEVEL', value: 'info' },
            { name: 'NEW', value: '1' },
        ]

        expect(containsSettingValue(inherited, next)).toBe(true)
    })

    it('refuses a list that drops or changes an enforced row', () => {
        const inherited = [{ name: 'PORT', value: '3000' }]

        expect(containsSettingValue(inherited, [])).toBe(false)
        expect(
            containsSettingValue(inherited, [{ name: 'PORT', value: '4000' }])
        ).toBe(false)
    })

    it('compares nested objects structurally', () => {
        expect(
            containsSettingValue(
                { limit: { cpu: 1, memory: 512 } },
                { limit: { memory: 512, cpu: 1 }, other: true }
            )
        ).toBe(true)
        expect(
            containsSettingValue({ limit: { cpu: 1 } }, { limit: { cpu: 2 } })
        ).toBe(false)
    })
})

describe('sameValue', () => {
    it('ignores key order and distinguishes types', () => {
        expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true)
        expect(sameValue({ a: 1 }, { a: '1' })).toBe(false)
        expect(sameValue([1, 2], [2, 1])).toBe(false)
    })
})
