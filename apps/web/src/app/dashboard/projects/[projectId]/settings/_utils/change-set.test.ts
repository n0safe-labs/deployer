import { describe, expect, it } from 'vitest'

import {
    changedCount,
    changedValues,
    isEmptyChangeSet,
} from './change-set'

describe('changedValues', () => {
    it('keeps only the fields that differ', () => {
        const initial = { name: 'ada', description: 'x', baseDomain: '' }
        expect(changedValues(initial, { ...initial, name: 'ada2' })).toEqual({
            name: 'ada2',
        })
    })

    it('does not treat a stored zero or false as unchanged-but-absent', () => {
        const initial = { days: 0, enabled: false, note: '' }
        expect(changedValues(initial, { days: 0, enabled: true, note: '' })).toEqual(
            { enabled: true }
        )
    })

    it('compares arrays by value, not by reference', () => {
        const initial = { list: ['a', 'b'] }
        expect(changedValues(initial, { list: ['a', 'b'] })).toEqual({})
        expect(changedValues(initial, { list: ['b', 'a'] })).toEqual({
            list: ['b', 'a'],
        })
    })

    it('answers an empty set for an untouched draft', () => {
        const draft = { a: '1', b: 2, c: true }
        expect(isEmptyChangeSet(changedValues(draft, { ...draft }))).toBe(true)
        expect(changedCount(draft, { ...draft })).toBe(0)
    })
})
