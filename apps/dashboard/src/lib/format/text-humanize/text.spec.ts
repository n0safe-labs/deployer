import { describe, expect, it } from 'vitest'

import { textValue } from './text'

describe('textValue', () => {
    it('renders absent values as empty', () => {
        expect(textValue(null)).toBe('')
        expect(textValue(undefined)).toBe('')
    })

    it('returns strings as-is', () => {
        expect(textValue('abc')).toBe('abc')
        expect(textValue('')).toBe('')
    })

    it('stringifies numbers, booleans, and bigints', () => {
        expect(textValue(42)).toBe('42')
        expect(textValue(0)).toBe('0')
        expect(textValue(true)).toBe('true')
        expect(textValue(false)).toBe('false')
        expect(textValue(BigInt(10))).toBe('10')
    })

    it('renders objects and arrays as JSON', () => {
        expect(textValue({ a: 1 })).toBe('{"a":1}')
        expect(textValue([1, 2])).toBe('[1,2]')
    })

    it('renders unserializable values as empty', () => {
        const circular: Record<string, unknown> = {}
        circular.self = circular
        expect(textValue(circular)).toBe('')
    })
})
