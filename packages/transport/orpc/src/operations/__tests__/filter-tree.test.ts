import { describe, expect, it } from 'vitest'

import { mapScreenFilters, mergeFilters } from '../base/utils/filter-tree'

type ServiceFilter = {
    name?: { operator: 'ilike'; value: string }
    projectId?: { operator: 'eq'; value: string }
    _and?: ServiceFilter[]
}

describe('mapScreenFilters', () => {
    it('translates screen fields and ignores everything else in the input', () => {
        const filter = mapScreenFilters<
            { search?: string; operator?: string },
            ServiceFilter
        >(
            { search: 'api', operator: 'in' },
            {
                search: (value) => ({ name: { operator: 'ilike', value } }),
            }
        )

        expect(filter).toEqual({ name: { operator: 'ilike', value: 'api' } })
    })

    it('returns undefined when no screen field is set', () => {
        const filter = mapScreenFilters<{ search?: string }, ServiceFilter>(
            {},
            {
                search: (value) => ({ name: { operator: 'ilike', value } }),
            }
        )

        expect(filter).toBeUndefined()
    })

    it('ANDs a screen filter with a service scope', () => {
        const screen = mapScreenFilters<{ search?: string }, ServiceFilter>(
            { search: 'api' },
            {
                search: (value) => ({ name: { operator: 'ilike', value } }),
            }
        )

        expect(
            mergeFilters(screen, {
                projectId: { operator: 'eq', value: 'p1' },
            })
        ).toEqual({
            _and: [
                { name: { operator: 'ilike', value: 'api' } },
                { projectId: { operator: 'eq', value: 'p1' } },
            ],
        })
    })
})

describe('mergeFilters', () => {
    it('keeps a single defined filter unwrapped', () => {
        expect(
            mergeFilters<ServiceFilter>(undefined, {
                projectId: { operator: 'eq', value: 'p1' },
            })
        ).toEqual({ projectId: { operator: 'eq', value: 'p1' } })
    })

    it('flattens a pure _and node instead of nesting it', () => {
        const filter = mergeFilters<ServiceFilter>(
            {
                _and: [
                    { name: { operator: 'ilike', value: 'api' } },
                    { projectId: { operator: 'eq', value: 'p1' } },
                ],
            },
            { projectId: { operator: 'eq', value: 'p2' } }
        )

        expect(filter).toEqual({
            _and: [
                { name: { operator: 'ilike', value: 'api' } },
                { projectId: { operator: 'eq', value: 'p1' } },
                { projectId: { operator: 'eq', value: 'p2' } },
            ],
        })
    })
})
