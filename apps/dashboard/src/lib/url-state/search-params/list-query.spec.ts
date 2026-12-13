import { describe, expect, it } from 'vitest'

import {
    activeFiltersOf,
    clearFiltersOf,
    formatSort,
    listQuerySchema,
    nextListQueryState,
    parseListQuery,
    parseSort,
    serializeListQuery,
    type ListQueryValues,
} from './list-query'

const base: ListQueryValues = {
    q: '',
    status: '',
    env: '',
    project: '',
    service: '',
    node: '',
    group: '',
    sort: '',
    view: '',
    from: '',
    to: '',
    page: 1,
    sel: [],
}

describe('parseListQuery / serializeListQuery', () => {
    it('defaults everything for an empty search', () => {
        expect(parseListQuery('')).toEqual(base)
        expect(parseListQuery(new URLSearchParams(''))).toEqual(base)
    })

    it('reads a full representative query', () => {
        const values = parseListQuery(
            'q=api&status=failed&env=prod&project=web&service=api&node=n1&group=g1&sort=name.desc&view=grid&from=2026-01-01&to=2026-02-01&page=3&sel=a,b'
        )
        expect(values).toEqual({
            ...base,
            q: 'api',
            status: 'failed',
            env: 'prod',
            project: 'web',
            service: 'api',
            node: 'n1',
            group: 'g1',
            sort: 'name.desc',
            view: 'grid',
            from: '2026-01-01',
            to: '2026-02-01',
            page: 3,
            sel: ['a', 'b'],
        })
    })

    it('invalid or out-of-range page falls back to 1 instead of throwing', () => {
        expect(parseListQuery('page=abc').page).toBe(1)
        expect(parseListQuery('page=0').page).toBe(1)
        expect(parseListQuery('page=-4').page).toBe(1)
        expect(parseListQuery('page=2.5').page).toBe(1)
        expect(parseListQuery('page=9').page).toBe(9)
    })

    it('invalid sort reads as unsorted', () => {
        expect(parseListQuery('sort=name.sideways').sort).toBe('')
        expect(parseListQuery('sort=.desc').sort).toBe('')
        expect(parseListQuery('sort=name.asc').sort).toBe('name')
    })

    it('round-trips representative values: parse ∘ serialize is the identity', () => {
        const values: ListQueryValues = {
            ...base,
            q: 'api',
            env: 'prod',
            sort: 'name.desc',
            view: 'grid',
            page: 3,
            sel: ['a', 'b'],
        }
        expect(parseListQuery(serializeListQuery(values))).toEqual(values)
        expect(parseListQuery(serializeListQuery(base))).toEqual(base)
    })

    it('serialize omits every default', () => {
        expect(serializeListQuery(base)).toBe('')
        expect(serializeListQuery({ ...base, page: 1, sel: [] })).toBe('')
        expect(serializeListQuery({ q: 'x' })).toBe('q=x')
    })

    it('serialize preserves params outside the grammar from `current`', () => {
        expect(serializeListQuery({ q: 'x' }, 'run=abc')).toBe('run=abc&q=x')
    })

    it('the zod schema validates the typed values the parser produces', () => {
        const values = parseListQuery('q=api&page=2&sel=a')
        expect(listQuerySchema.parse(values)).toEqual(values)
        expect(listQuerySchema.parse({})).toEqual(base)
    })
})

describe('parseSort / formatSort', () => {
    it('parses bare key as ascending and .desc as descending', () => {
        expect(parseSort('name')).toEqual({ key: 'name', direction: 'asc' })
        expect(parseSort('name.desc')).toEqual({
            key: 'name',
            direction: 'desc',
        })
        expect(parseSort('name.asc')).toEqual({ key: 'name', direction: 'asc' })
    })

    it('rejects empty and malformed sorts', () => {
        expect(parseSort('')).toBeNull()
        expect(parseSort(null)).toBeNull()
        expect(parseSort(undefined)).toBeNull()
        expect(parseSort('.desc')).toBeNull()
        expect(parseSort('name.')).toBeNull()
        expect(parseSort('name.sideways')).toBeNull()
    })

    it('formats ascending bare and descending suffixed, empty for no sort', () => {
        expect(formatSort({ key: 'name', direction: 'asc' })).toBe('name')
        expect(formatSort({ key: 'name', direction: 'desc' })).toBe('name.desc')
        expect(formatSort(null)).toBe('')
        expect(formatSort(undefined)).toBe('')
    })

    it('format ∘ parse is canonical', () => {
        expect(formatSort(parseSort('name'))).toBe('name')
        expect(formatSort(parseSort('name.desc'))).toBe('name.desc')
        expect(formatSort(parseSort('name.asc'))).toBe('name')
    })
})

describe('activeFiltersOf / clearFiltersOf', () => {
    it('lists non-empty filters in grammar order, ignoring sort/view/page/sel', () => {
        const values = {
            ...base,
            to: '2026-02-01',
            q: 'api',
            env: 'prod',
            sort: 'name.desc',
            view: 'grid',
            page: 4,
            sel: ['a'],
        }
        expect(activeFiltersOf(values)).toEqual([
            { key: 'q', value: 'api' },
            { key: 'env', value: 'prod' },
            { key: 'to', value: '2026-02-01' },
        ])
        expect(activeFiltersOf(base)).toEqual([])
    })

    it('clears filters and page, preserving sort, view and sel', () => {
        const values: ListQueryValues = {
            ...base,
            q: 'api',
            status: 'failed',
            from: '2026-01-01',
            sort: 'name.desc',
            view: 'grid',
            page: 5,
            sel: ['a', 'b'],
        }
        expect(clearFiltersOf(values)).toEqual({
            ...base,
            sort: 'name.desc',
            view: 'grid',
            sel: ['a', 'b'],
        })
    })
})

describe('nextListQueryState', () => {
    const paged: ListQueryValues = { ...base, page: 4, sel: ['a'] }

    it('filter change replaces and resets the page to 1', () => {
        const decision = nextListQueryState(paged, { q: 'api' })
        expect(decision.history).toBe('replace')
        expect(decision.values).toMatchObject({ q: 'api', page: 1 })
    })

    it('sort change also replaces and resets the page', () => {
        const decision = nextListQueryState(paged, { sort: 'name.desc' })
        expect(decision.history).toBe('replace')
        expect(decision.values.page).toBe(1)
    })

    it('sel-only replaces and keeps the page', () => {
        const decision = nextListQueryState(paged, { sel: ['a', 'b'] })
        expect(decision.history).toBe('replace')
        expect(decision.values).toMatchObject({ page: 4, sel: ['a', 'b'] })
    })

    it('page change pushes and keeps other values', () => {
        const decision = nextListQueryState(paged, { page: 5 })
        expect(decision.history).toBe('push')
        expect(decision.values.page).toBe(5)
    })

    it('view change pushes and keeps the page', () => {
        const decision = nextListQueryState(paged, { view: 'grid' })
        expect(decision.history).toBe('push')
        expect(decision.values).toMatchObject({ view: 'grid', page: 4 })
    })

    it('an explicit page in the same patch as a filter wins and pushes', () => {
        const decision = nextListQueryState(paged, { q: 'api', page: 2 })
        expect(decision.history).toBe('push')
        expect(decision.values).toMatchObject({ q: 'api', page: 2 })
    })

    it('a patch that changes nothing effective keeps the page', () => {
        const decision = nextListQueryState(paged, { q: '' })
        expect(decision.history).toBe('replace')
        expect(decision.values.page).toBe(4)
    })

    it('undefined patch entries are ignored and sel is copied, not shared', () => {
        const decision = nextListQueryState(paged, { q: undefined })
        expect(decision.values.sel).toEqual(['a'])
        expect(decision.values.sel).not.toBe(paged.sel)
    })
})
