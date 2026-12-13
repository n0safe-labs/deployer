import { describe, expect, it } from 'vitest'

import {
    buildUrlStateParsers,
    expandResetPatch,
    toNuqsParser,
} from './nuqs-parsers'
import { defineSearchSchema, param, type UrlState } from './search-params'

describe('toNuqsParser round-trips (wire formats unchanged from param.*)', () => {
    it('string: default is the fallback; the fallback and empty serialize to null', () => {
        const parser = toNuqsParser(param.string())
        expect(parser.defaultValue).toBe('')
        expect(parser.parse('yo')).toBe('yo')
        expect(parser.parse('')).toBe('')
        expect(parser.serialize('yo')).toBe('yo')
        expect(parser.serialize('')).toBeNull()

        const withFallback = toNuqsParser(param.string('hi'))
        expect(withFallback.defaultValue).toBe('hi')
        expect(withFallback.parse('yo')).toBe('yo')
        expect(withFallback.serialize('hi')).toBeNull()
    })

    it('int: garbage falls back, bounds clamp, default serializes to null', () => {
        const parser = toNuqsParser(param.int(20, { min: 1, max: 100 }))
        expect(parser.defaultValue).toBe(20)
        expect(parser.parse('7')).toBe(7)
        expect(parser.parse('abc')).toBe(20)
        expect(parser.parse('12.5')).toBe(20)
        expect(parser.parse('0')).toBe(1)
        expect(parser.parse('9999')).toBe(100)
        expect(parser.serialize(3)).toBe('3')
        expect(parser.serialize(20)).toBeNull()
    })

    it('oneOf: unknown values fall back to the default', () => {
        const parser = toNuqsParser(
            param.oneOf(['all', 'live'] as const, 'all')
        )
        expect(parser.defaultValue).toBe('all')
        expect(parser.parse('live')).toBe('live')
        expect(parser.parse('exploded')).toBe('all')
        expect(parser.serialize('live')).toBe('live')
        expect(parser.serialize('all')).toBeNull()
    })

    it('bool: 1/0 and true/false parse; the fallback serializes to null', () => {
        const parser = toNuqsParser(param.bool())
        expect(parser.defaultValue).toBe(false)
        expect(parser.parse('1')).toBe(true)
        expect(parser.parse('true')).toBe(true)
        expect(parser.parse('0')).toBe(false)
        expect(parser.parse('false')).toBe(false)
        expect(parser.parse('maybe')).toBe(false)
        expect(parser.serialize(true)).toBe('true')
        expect(parser.serialize(false)).toBeNull()

        const fallbackTrue = toNuqsParser(param.bool(true))
        expect(fallbackTrue.defaultValue).toBe(true)
        expect(fallbackTrue.parse('maybe')).toBe(true)
        expect(fallbackTrue.serialize(true)).toBeNull()
    })

    it('list: comma-joined round-trip, empty is the default, eq is by contents', () => {
        const parser = toNuqsParser(param.list())
        expect(parser.defaultValue).toEqual([])
        expect(parser.parse('a,b')).toEqual(['a', 'b'])
        expect(parser.parse('')).toEqual([])
        expect(parser.serialize(['a', 'b'])).toBe('a,b')
        expect(parser.serialize([])).toBeNull()
        expect(parser.eq(['a', 'b'], ['a', 'b'])).toBe(true)
        expect(parser.eq(['a'], ['b'])).toBe(false)
        expect(parser.eq([], [])).toBe(true)
    })

    it('sort: id:asc/id:desc round-trip, garbage is the (null) default', () => {
        const parser = toNuqsParser(param.sort())
        // A null default cannot take nuqs `withDefault` (it requires NonNullable);
        // absent reads as null without one, so no defaultValue is attached.
        expect(parser.defaultValue).toBeUndefined()
        expect(parser.parse('name:asc')).toEqual({
            id: 'name',
            direction: 'asc',
        })
        expect(parser.parse('name:desc')).toEqual({
            id: 'name',
            direction: 'desc',
        })
        expect(parser.parse('name:sideways')).toBeNull()
        expect(parser.serialize({ id: 'name', direction: 'asc' })).toBe(
            'name:asc'
        )
        expect(parser.serialize(null)).toBeNull()
        expect(
            parser.eq(
                { id: 'name', direction: 'asc' },
                { id: 'name', direction: 'asc' }
            )
        ).toBe(true)
        expect(parser.eq(null, null)).toBe(true)
    })

    it('sort with a fallback: the fallback is the default and serializes to null', () => {
        const fallback = { id: 'createdAt', direction: 'desc' } as const
        const parser = toNuqsParser(param.sort(fallback))
        expect(parser.defaultValue).toEqual(fallback)
        expect(parser.parse('name:sideways')).toEqual(fallback)
        expect(parser.serialize(fallback)).toBeNull()
        expect(parser.serialize({ id: 'name', direction: 'asc' })).toBe(
            'name:asc'
        )
        expect(parser.eq(fallback, { ...fallback })).toBe(true)
    })
})

describe('buildUrlStateParsers', () => {
    it('builds one defaulted parser per schema key', () => {
        const schema = defineSearchSchema({
            q: param.string(),
            offset: param.int(0, { min: 0 }),
            sort: param.sort({ id: 'name', direction: 'asc' }),
        })
        const parsers = buildUrlStateParsers(schema)
        expect(Object.keys(parsers)).toEqual(['q', 'offset', 'sort'])
        expect(parsers.q.defaultValue).toBe('')
        expect(parsers.q.parse('api')).toBe('api')
        expect(parsers.offset.defaultValue).toBe(0)
        expect(parsers.offset.parse('-5')).toBe(0)
        expect(parsers.sort.defaultValue).toEqual({
            id: 'name',
            direction: 'asc',
        })
        expect(parsers.sort.parse('ts:desc')).toEqual({
            id: 'ts',
            direction: 'desc',
        })
    })
})

describe('expandResetPatch', () => {
    const schema = defineSearchSchema({
        q: param.string(),
        status: param.string(),
        offset: param.int(0, { min: 0 }),
        page: param.int(1, { min: 1 }),
        sort: param.sort({ id: 'createdAt', direction: 'desc' }),
        tags: param.list(),
    })

    it('resets resetKeys to their defaults when a non-reset key changes', () => {
        expect(
            expandResetPatch(schema, { q: 'api' }, ['offset', 'page'])
        ).toEqual({ q: 'api', offset: 0, page: 1 })
    })

    it('leaves resetKeys alone when the patch only touches reset keys', () => {
        expect(
            expandResetPatch(schema, { offset: 40 }, ['offset', 'page'])
        ).toEqual({ offset: 40 })
    })

    it('keeps a reset key set explicitly in the same patch', () => {
        expect(
            expandResetPatch(schema, { q: 'api', offset: 40 }, [
                'offset',
                'page',
            ])
        ).toEqual({ q: 'api', offset: 40, page: 1 })
    })

    it('ignores undefined values: stripped, and they do not trigger or block a reset', () => {
        expect(
            expandResetPatch(schema, { q: undefined, offset: 40 }, [
                'offset',
                'page',
            ])
        ).toEqual({ offset: 40 })
        expect(expandResetPatch(schema, { q: undefined }, ['offset'])).toEqual(
            {}
        )
        // An undefined reset key is stripped too, so it is NOT explicit: the
        // non-reset change resets it to its default.
        expect(
            expandResetPatch(schema, { q: 'api', offset: undefined }, [
                'offset',
            ])
        ).toEqual({ q: 'api', offset: 0 })
    })

    it('empty and reset-free patches pass through (minus undefined/unknown keys)', () => {
        expect(expandResetPatch(schema, {}, ['offset'])).toEqual({})
        expect(expandResetPatch(schema, { q: 'api' })).toEqual({ q: 'api' })
        expect(expandResetPatch(schema, { q: 'api' }, [])).toEqual({
            q: 'api',
        })
        expect(
            expandResetPatch(
                schema,
                { q: 'api', bogus: 'x' } as Partial<UrlState<typeof schema>>,
                ['offset']
            )
        ).toEqual({ q: 'api', offset: 0 })
    })

    it('reset defaults come from parse(null) per param kind', () => {
        expect(
            expandResetPatch(schema, { status: 'live' }, ['sort', 'tags'])
        ).toEqual({
            status: 'live',
            sort: { id: 'createdAt', direction: 'desc' },
            tags: [],
        })
    })
})
