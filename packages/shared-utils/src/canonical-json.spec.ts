import { describe, expect, it } from 'vitest'

import { canonicalJson } from './canonical-json'

class CustomThing {
    readonly kind = 'custom'
    toJSON(): string {
        return 'should-not-be-used'
    }
}

describe('canonicalJson', () => {
    it('sorts object keys recursively by UTF-16 code unit and preserves array order', () => {
        expect(
            canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })
        ).toBe('{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}')
        expect(canonicalJson([[2, 1], [3]])).toBe('[[2,1],[3]]')
    })

    it('sorts integer-like keys as strings, not numerically', () => {
        expect(canonicalJson({ '2': 2, '10': 1 })).toBe('{"10":1,"2":2}')
    })

    it('drops undefined object properties but keeps null', () => {
        expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}')
        expect(canonicalJson({ b: undefined, a: 1 })).toBe('{"a":1}')
    })

    it('encodes undefined and holes in arrays as null', () => {
        expect(canonicalJson([undefined, 1])).toBe('[null,1]')
        const sparse: unknown[] = []
        sparse[0] = 1
        sparse[2] = 3
        expect(canonicalJson(sparse)).toBe('[1,null,3]')
    })

    it('throws on a top-level undefined instead of inventing a value', () => {
        expect(() => canonicalJson(undefined)).toThrow(TypeError)
        expect(() => canonicalJson(undefined)).toThrow(/type undefined/)
    })

    it('throws on functions and symbols anywhere', () => {
        expect(() => canonicalJson([() => 1])).toThrow(TypeError)
        expect(() => canonicalJson({ fn: () => 1 })).toThrow(TypeError)
        expect(() => canonicalJson([Symbol('s')])).toThrow(TypeError)
        expect(() => canonicalJson({ sym: Symbol('s') })).toThrow(TypeError)
        expect(() => canonicalJson(() => 1)).toThrow(TypeError)
    })

    it('throws on bigint anywhere', () => {
        expect(() => canonicalJson(10n)).toThrow(TypeError)
        expect(() => canonicalJson({ n: 10n })).toThrow(TypeError)
        expect(() => canonicalJson([10n])).toThrow(TypeError)
    })

    it('throws on non-finite numbers', () => {
        expect(() => canonicalJson(Number.NaN)).toThrow(/non-finite/)
        expect(() => canonicalJson(Infinity)).toThrow(/non-finite/)
        expect(() => canonicalJson(-Infinity)).toThrow(/non-finite/)
        expect(() => canonicalJson({ a: Number.NaN })).toThrow(/non-finite/)
    })

    it('formats numbers exactly as JSON.stringify does', () => {
        expect(canonicalJson(-0)).toBe('0')
        expect(canonicalJson(1e21)).toBe('1e+21')
        expect(canonicalJson(1e21)).toBe(JSON.stringify(1e21))
        expect(canonicalJson(1e-7)).toBe('1e-7')
        expect(canonicalJson(0.1 + 0.2)).toBe('0.30000000000000004')
        expect(canonicalJson(1 / 3)).toBe('0.3333333333333333')
        expect(canonicalJson(0.5)).toBe('0.5')
        expect(canonicalJson({ n: 0.1 + 0.2 })).toBe(
            '{"n":0.30000000000000004}'
        )
    })

    it('throws on circular structures but encodes shared DAG references twice', () => {
        const cycle: Record<string, unknown> = {}
        cycle.self = cycle
        expect(() => canonicalJson(cycle)).toThrow(TypeError)
        expect(() => canonicalJson(cycle)).toThrow(/cyclic|circular/)

        const shared = { x: 1 }
        expect(canonicalJson({ a: shared, b: [shared] })).toBe(
            '{"a":{"x":1},"b":[{"x":1}]}'
        )
    })

    it('throws on non-plain objects and ignores toJSON', () => {
        expect(() => canonicalJson(new Date())).toThrow(/plain object/)
        expect(() => canonicalJson({ at: new Date() })).toThrow(/plain object/)
        expect(() => canonicalJson(new Map([['a', 1]]))).toThrow(/plain object/)
        expect(() => canonicalJson(new Set([1]))).toThrow(/plain object/)
        expect(() => canonicalJson(new CustomThing())).toThrow(/plain object/)
    })

    it('allows null-prototype objects', () => {
        const record: Record<string, unknown> = Object.create(null) as Record<
            string,
            unknown
        >
        record.b = 2
        record.a = 1
        expect(canonicalJson(record)).toBe('{"a":1,"b":2}')
    })

    it('escapes strings via JSON.stringify, including lone surrogates', () => {
        expect(canonicalJson('a"b\n')).toBe(JSON.stringify('a"b\n'))
        expect(canonicalJson('\ud800')).toBe('"\\ud800"')
        expect(canonicalJson('\ud800')).toBe(JSON.stringify('\ud800'))
    })

    it('keeps an own "__proto__" key from JSON.parse', () => {
        const parsed = JSON.parse('{"__proto__":1,"a":2}') as unknown
        expect(canonicalJson(parsed)).toBe('{"__proto__":1,"a":2}')
    })

    it('handles empty keys and empty containers', () => {
        expect(canonicalJson({ '': 1, a: 2 })).toBe('{"":1,"a":2}')
        expect(canonicalJson({})).toBe('{}')
        expect(canonicalJson([])).toBe('[]')
        expect(canonicalJson(null)).toBe('null')
        expect(canonicalJson({ a: {}, b: [null, []] })).toBe(
            '{"a":{},"b":[null,[]]}'
        )
        expect(canonicalJson(true)).toBe('true')
        expect(canonicalJson(false)).toBe('false')
    })
})
