import { describe, expect, it } from 'vitest'

import {
    buildSearch,
    param,
    readUrlState,
    withSearch,
} from '@/lib/url-state/search-params/search-params'

const schema = {
    q: param.string(),
    status: param.oneOf(['all', 'live', 'failed'] as const, 'all'),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
    sort: param.sort({ id: 'createdAt', direction: 'desc' }),
    mine: param.bool(),
    tags: param.list(),
}

const read = (search: string) =>
    readUrlState(schema, new URLSearchParams(search))

describe('readUrlState', () => {
    it('returns defaults for an empty URL', () => {
        expect(read('')).toEqual({
            q: '',
            status: 'all',
            offset: 0,
            limit: 20,
            sort: { id: 'createdAt', direction: 'desc' },
            mine: false,
            tags: [],
        })
    })

    it('reads typed values', () => {
        const state = read(
            'q=api&status=failed&offset=40&limit=50&sort=name:asc&mine=true&tags=a,b'
        )
        expect(state).toEqual({
            q: 'api',
            status: 'failed',
            offset: 40,
            limit: 50,
            sort: { id: 'name', direction: 'asc' },
            mine: true,
            tags: ['a', 'b'],
        })
    })

    it('falls back on garbage instead of throwing', () => {
        const state = read(
            'status=exploded&offset=abc&limit=9999&sort=name:sideways&mine=maybe'
        )
        expect(state.status).toBe('all')
        expect(state.offset).toBe(0)
        expect(state.limit).toBe(100)
        expect(state.sort).toEqual({ id: 'createdAt', direction: 'desc' })
        expect(state.mine).toBe(false)
    })

    it('clamps below the minimum', () => {
        expect(read('offset=-5').offset).toBe(0)
    })
})

describe('buildSearch', () => {
    it('sets a value', () => {
        expect(buildSearch(schema, '', { q: 'api' })).toBe('q=api')
    })

    it('removes a param when the value is its default', () => {
        expect(buildSearch(schema, 'status=live', { status: 'all' })).toBe('')
        expect(buildSearch(schema, 'q=api', { q: '' })).toBe('')
        expect(buildSearch(schema, 'offset=40', { offset: 0 })).toBe('')
    })

    it('keeps params outside the schema and untouched ones', () => {
        expect(buildSearch(schema, 'run=abc&q=x', { status: 'live' })).toBe(
            'run=abc&q=x&status=live'
        )
    })

    it('ignores undefined in the patch', () => {
        expect(buildSearch(schema, 'q=x', { q: undefined })).toBe('q=x')
    })

    it('goes back to the first page when a filter changes', () => {
        const options = { resetKeys: ['offset'] as const }
        expect(
            buildSearch(
                schema,
                'offset=40&status=all',
                { status: 'live' },
                options
            )
        ).toBe('status=live')
    })

    it('does not reset the page when only the page changes', () => {
        const options = { resetKeys: ['offset'] as const }
        expect(
            buildSearch(schema, 'status=live', { offset: 20 }, options)
        ).toBe('status=live&offset=20')
    })

    it('does not reset the page when the filter did not actually change', () => {
        const options = { resetKeys: ['offset'] as const }
        expect(
            buildSearch(
                schema,
                'status=live&offset=20',
                { status: 'live' },
                options
            )
        ).toBe('status=live&offset=20')
    })

    it('leaves an offset set in the same patch alone', () => {
        const options = { resetKeys: ['offset'] as const }
        expect(
            buildSearch(
                schema,
                'offset=40',
                { status: 'live', offset: 20 },
                options
            )
        ).toBe('offset=20&status=live')
    })

    it('writes a sort, and drops it when it equals the default', () => {
        expect(
            buildSearch(schema, '', { sort: { id: 'name', direction: 'asc' } })
        ).toBe('sort=name%3Aasc')
        expect(
            buildSearch(schema, 'sort=name:asc', {
                sort: { id: 'createdAt', direction: 'desc' },
            })
        ).toBe('')
    })

    it('writes lists and booleans', () => {
        expect(buildSearch(schema, '', { tags: ['a', 'b'], mine: true })).toBe(
            'tags=a%2Cb&mine=true'
        )
        expect(buildSearch(schema, 'tags=a', { tags: [] })).toBe('')
    })
})

describe('withSearch', () => {
    it('adds the query only when there is one', () => {
        expect(withSearch('/releases', 'status=live')).toBe(
            '/releases?status=live'
        )
        expect(withSearch('/releases', '')).toBe('/releases')
    })
})
