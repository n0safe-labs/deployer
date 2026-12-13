import { describe, expect, it } from 'vitest'

import {
    buildSearch,
    buildSearchParams,
    defineSearchSchema,
    param,
    parseSearchParams,
    parseWithSchema,
    readUrlState,
    serializeWithSchema,
} from './search-params'

const schema = defineSearchSchema({
    q: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
    status: param.oneOf(['all', 'live'] as const, 'all'),
    mine: param.bool(),
    tags: param.list(),
    sort: param.sort(),
})

describe('param round-trips', () => {
    it('string: empty and absent both read as the fallback, fallback serializes to null', () => {
        const p = param.string('hi')
        expect(p.parse(null)).toBe('hi')
        expect(p.parse('')).toBe('')
        expect(p.serialize('hi')).toBeNull()
        expect(p.serialize('')).toBeNull()
        expect(p.serialize('yo')).toBe('yo')
    })

    it('int: garbage falls back, bounds clamp, default serializes to null', () => {
        const p = param.int(20, { min: 1, max: 100 })
        expect(p.parse('7')).toBe(7)
        expect(p.parse('abc')).toBe(20)
        expect(p.parse('12.5')).toBe(20)
        expect(p.parse('0')).toBe(1)
        expect(p.parse('-3')).toBe(1)
        expect(p.parse('9999')).toBe(100)
        expect(p.serialize(20)).toBeNull()
        expect(p.serialize(3)).toBe('3')
    })

    it('oneOf: unknown values fall back', () => {
        const p = param.oneOf(['all', 'live'] as const, 'all')
        expect(p.parse('live')).toBe('live')
        expect(p.parse('exploded')).toBe('all')
        expect(p.parse(null)).toBe('all')
        expect(p.serialize('all')).toBeNull()
    })

    it('bool: true/1 and false/0 parse, anything else is the fallback', () => {
        const p = param.bool()
        expect(p.parse('true')).toBe(true)
        expect(p.parse('1')).toBe(true)
        expect(p.parse('false')).toBe(false)
        expect(p.parse('0')).toBe(false)
        expect(p.parse('maybe')).toBe(false)
        expect(param.bool(true).parse('maybe')).toBe(true)
        expect(p.serialize(true)).toBe('true')
        expect(p.serialize(false)).toBeNull()
    })

    it('list: comma-joined, empty holes dropped, empty serializes to null', () => {
        const p = param.list()
        expect(p.parse('a,b')).toEqual(['a', 'b'])
        expect(p.parse('a,,b,')).toEqual(['a', 'b'])
        expect(p.parse('')).toEqual([])
        expect(p.parse(null)).toEqual([])
        expect(p.serialize(['a', 'b'])).toBe('a,b')
        expect(p.serialize([])).toBeNull()
    })

    it('sort: id:asc and id:desc round-trip, garbage is the fallback', () => {
        const p = param.sort()
        expect(p.parse('name:asc')).toEqual({ id: 'name', direction: 'asc' })
        expect(p.parse('name:desc')).toEqual({ id: 'name', direction: 'desc' })
        expect(p.parse('name:sideways')).toBeNull()
        expect(p.parse(':asc')).toBeNull()
        expect(p.parse('')).toBeNull()
        expect(p.serialize(null)).toBeNull()
        expect(p.serialize({ id: 'name', direction: 'asc' })).toBe('name:asc')
        const withFallback = param.sort({ id: 'createdAt', direction: 'desc' })
        expect(
            withFallback.serialize({ id: 'createdAt', direction: 'desc' })
        ).toBeNull()
    })
})

describe('parse inputs', () => {
    const expected = {
        q: 'api',
        offset: 40,
        limit: 20,
        status: 'live',
        mine: true,
        tags: ['a', 'b'],
        sort: { id: 'name', direction: 'desc' as const },
    }

    it('reads from a string, a ?-prefixed string, and URLSearchParams identically', () => {
        const raw = 'q=api&offset=40&status=live&mine=1&tags=a,b&sort=name:desc'
        expect(readUrlState(schema, raw)).toEqual(expected)
        expect(readUrlState(schema, `?${raw}`)).toEqual(expected)
        expect(readUrlState(schema, new URLSearchParams(raw))).toEqual(expected)
    })

    it('parseSearchParams / parseWithSchema agree with readUrlState', () => {
        const raw = 'q=api&offset=40'
        expect(parseSearchParams(schema, raw)).toEqual(
            readUrlState(schema, raw)
        )
        expect(parseWithSchema(schema, raw)).toEqual(readUrlState(schema, raw))
    })
})

describe('serialize helpers', () => {
    it('buildSearchParams / serializeWithSchema return URLSearchParams with defaults omitted', () => {
        const params = buildSearchParams(schema, 'run=abc', {
            q: 'api',
            limit: 20,
        })
        expect(params).toBeInstanceOf(URLSearchParams)
        expect(params.toString()).toBe('run=abc&q=api')
        expect(
            serializeWithSchema(schema, '', { status: 'live' }).toString()
        ).toBe('status=live')
    })

    it('buildSearch accepts URLSearchParams as current and preserves unknown params', () => {
        expect(
            buildSearch(schema, new URLSearchParams('run=abc'), { mine: true })
        ).toBe('run=abc&mine=true')
    })

    it('parse after serialize round-trips typed values', () => {
        const values = {
            q: 'x',
            offset: 5,
            status: 'live' as const,
            tags: ['a'],
        }
        const search = buildSearch(schema, '', values)
        const read = readUrlState(schema, search)
        expect(read.q).toBe('x')
        expect(read.offset).toBe(5)
        expect(read.status).toBe('live')
        expect(read.tags).toEqual(['a'])
    })
})
