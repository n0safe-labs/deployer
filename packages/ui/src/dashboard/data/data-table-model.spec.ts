import { describe, expect, it } from 'vitest'

import {
    ariaSort,
    nextSort,
    parseSort,
    selectionState,
    serializeSort,
    toggleAll,
    toggleId,
} from './data-table-model'

describe('nextSort', () => {
    it('cycles ascending, descending, none', () => {
        const a = nextSort(null, 'name')
        expect(a).toEqual({ id: 'name', direction: 'asc' })
        const b = nextSort(a, 'name')
        expect(b).toEqual({ id: 'name', direction: 'desc' })
        expect(nextSort(b, 'name')).toBeNull()
    })
    it('starts another column ascending', () => {
        expect(nextSort({ id: 'name', direction: 'desc' }, 'age')).toEqual({
            id: 'age',
            direction: 'asc',
        })
    })
})

describe('ariaSort', () => {
    it('reports only the sorted column', () => {
        const sort = { id: 'name', direction: 'desc' } as const
        expect(ariaSort(sort, 'name')).toBe('descending')
        expect(ariaSort(sort, 'age')).toBe('none')
        expect(ariaSort(null, 'name')).toBe('none')
        expect(ariaSort({ id: 'name', direction: 'asc' }, 'name')).toBe(
            'ascending'
        )
    })
})

describe('parseSort / serializeSort', () => {
    it('round trips', () => {
        expect(parseSort('createdAt:desc')).toEqual({
            id: 'createdAt',
            direction: 'desc',
        })
        expect(serializeSort({ id: 'createdAt', direction: 'desc' })).toBe(
            'createdAt:desc'
        )
        expect(serializeSort(null)).toBeNull()
    })
    it('rejects garbage', () => {
        expect(parseSort('')).toBeNull()
        expect(parseSort(null)).toBeNull()
        expect(parseSort('name')).toBeNull()
        expect(parseSort('name:sideways')).toBeNull()
        expect(parseSort(':asc')).toBeNull()
    })
})

describe('selection helpers', () => {
    const ids = ['a', 'b', 'c']

    it('reports none, some and all', () => {
        expect(selectionState(new Set(), ids)).toBe('none')
        expect(selectionState(new Set(['a']), ids)).toBe('some')
        expect(selectionState(new Set(ids), ids)).toBe('all')
        expect(selectionState(new Set(['a']), [])).toBe('none')
    })

    it('toggles one id without mutating the input', () => {
        const before = new Set(['a'])
        const after = toggleId(before, 'b')
        expect([...after].sort()).toEqual(['a', 'b'])
        expect([...before]).toEqual(['a'])
        expect([...toggleId(after, 'a')]).toEqual(['b'])
    })

    it('select-all selects the page, then clears the page but keeps other pages', () => {
        const all = toggleAll(new Set(['z']), ids)
        expect([...all].sort()).toEqual(['a', 'b', 'c', 'z'])
        const cleared = toggleAll(all, ids)
        expect([...cleared]).toEqual(['z'])
        expect([...toggleAll(new Set(['a']), ids)].sort()).toEqual([
            'a',
            'b',
            'c',
        ])
    })
})
