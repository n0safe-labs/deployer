import { describe, expect, it } from 'vitest'

import { containsSettingValue, sameValue } from './settings'

import type { SettingValue } from '../core/types'

/** Rows of objects are the future `rows` control; the type grows with the registry (doc 20). */
const rows = (value: unknown): SettingValue => value as SettingValue

/**
 * Enforcement is "a lower level may add, never remove". That rule used to be applied with
 * `Array.includes`, which compares references: a list of rows read from JSON never contains the
 * same object twice, so an enforced list could not be kept or edited at all.
 */
describe('containsSettingValue', () => {
    it('keeps an enforced list when the next value holds equal rows, not the same references', () => {
        const inherited = rows([
            { name: 'PORT', value: '3000' },
            { name: 'LOG_LEVEL', value: 'info' },
        ])
        const next = rows([
            { value: '3000', name: 'PORT' },
            { name: 'LOG_LEVEL', value: 'info' },
            { name: 'NEW', value: '1' },
        ])

        expect(containsSettingValue(inherited, next)).toBe(true)
    })

    it('refuses a list that drops or changes an enforced row', () => {
        const inherited = rows([{ name: 'PORT', value: '3000' }])

        expect(containsSettingValue(inherited, rows([]))).toBe(false)
        expect(
            containsSettingValue(
                inherited,
                rows([{ name: 'PORT', value: '4000' }])
            )
        ).toBe(false)
    })

    it('compares nested objects structurally', () => {
        expect(
            containsSettingValue(
                rows({ limit: { cpu: 1, memory: 512 } }),
                rows({ limit: { memory: 512, cpu: 1 }, other: true })
            )
        ).toBe(true)
        expect(
            containsSettingValue(
                rows({ limit: { cpu: 1 } }),
                rows({ limit: { cpu: 2 } })
            )
        ).toBe(false)
    })

    it('allows adding keys but not removing the enforced ones', () => {
        expect(containsSettingValue(rows({ a: 1 }), rows({ a: 1, b: 2 }))).toBe(
            true
        )
        expect(containsSettingValue(rows({ a: 1, b: 2 }), rows({ a: 1 }))).toBe(
            false
        )
    })
})

describe('sameValue', () => {
    it('ignores key order and distinguishes types', () => {
        expect(sameValue(rows({ a: 1, b: 2 }), rows({ b: 2, a: 1 }))).toBe(true)
        expect(sameValue(rows({ a: 1 }), rows({ a: '1' }))).toBe(false)
        expect(sameValue(rows([1, 2]), rows([2, 1]))).toBe(false)
    })
})
