import { describe, expect, it } from 'vitest'

import {
    activeFiltersOf,
    clearFiltersOf,
    formatSort,
    LIST_MODES,
    listQuerySchema,
    parseListQuery,
    parseSort,
    pickPatchedKeys,
    serializeListQuery,
    type ListQuery,
} from '../grammar'

const FULL: ListQuery = {
    q: 'api gateway',
    status: 'failed',
    env: 'production',
    project: 'prj_1',
    service: 'svc_1',
    node: 'node_1',
    group: 'zone-a',
    sort: 'createdAt.desc',
    page: 2,
    view: 'prod',
    sel: ['dep_1', 'dep_2'],
    from: '2026-01-01',
    to: '2026-01-31',
}

describe('list query grammar', () => {
    it('round-trips every key through the URL', () => {
        const search = serializeListQuery(FULL).toString()
        expect(parseListQuery(search)).toEqual(FULL)
        expect(parseListQuery(new URLSearchParams(search))).toEqual(FULL)
    })

    it('omits defaults from the URL and restores them when absent', () => {
        expect(serializeListQuery({}).toString()).toBe('')
        expect(parseListQuery('')).toEqual(listQuerySchema.parse({}))
    })

    it('keeps a comma in a search term out of the sel list', () => {
        const search = serializeListQuery({ q: 'a,b', sel: [] }).toString()
        expect(parseListQuery(search)).toEqual(
            listQuerySchema.parse({ q: 'a,b' })
        )
    })

    it('reads sort as one key plus direction', () => {
        expect(parseSort('')).toBeNull()
        expect(parseSort('name')).toEqual({ key: 'name', direction: 'asc' })
        expect(parseSort('name.desc')).toEqual({
            key: 'name',
            direction: 'desc',
        })
        expect(formatSort('name')).toBe('name')
        expect(formatSort('name', 'desc')).toBe('name.desc')
    })

    it('lists one chip per active filter, in grammar order', () => {
        expect(
            activeFiltersOf(
                listQuerySchema.parse({ status: 'failed', env: '' })
            )
        ).toEqual([{ key: 'status', label: 'Status', value: 'failed' }])
    })

    it('clears filters without touching sort, selection or page size', () => {
        const cleared = clearFiltersOf(FULL)
        expect(cleared.sort).toBe('createdAt.desc')
        expect(cleared.sel).toEqual(FULL.sel)
        expect(cleared.page).toBe(1)
        expect(cleared.view).toBe('')
        expect(activeFiltersOf(cleared)).toEqual([])
    })

    it('keeps a partial write partial, so untouched filters survive', () => {
        const parsed = listQuerySchema.partial().parse({ status: 'failed' })
        const patch = pickPatchedKeys(['status'], parsed)
        expect(patch).toEqual({ status: 'failed' })
        expect('q' in patch).toBe(false)
    })

    it('says whether paging is real', () => {
        expect(LIST_MODES.ledger.paged).toBe(true)
        expect(LIST_MODES.ledger.total).toBe('api')
        expect(LIST_MODES.inventory.paged).toBe(false)
        expect(LIST_MODES.inventory.total).toBe('snapshot')
    })
})
