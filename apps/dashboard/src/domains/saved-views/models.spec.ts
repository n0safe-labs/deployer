import { describe, expect, it } from 'vitest'

import {
    favouriteFor,
    isFavourite,
    serialiseFilters,
    staleReason,
} from './models'

describe('serialiseFilters', () => {
    it('keeps precisely the allowed keys, verbatim', () => {
        expect(
            serialiseFilters(['q', 'status', 'group', 'sort'], {
                q: 'pay',
                status: 'paused',
                group: true,
                sort: 'name:asc',
                offset: 40,
                run: 'r1',
            })
        ).toEqual({ q: 'pay', status: 'paused', group: true, sort: 'name:asc' })
    })

    it('drops values the filter map cannot hold', () => {
        expect(
            serialiseFilters(['q', 'sort'], {
                q: 'pay',
                sort: { id: 'name', direction: 'asc' },
            })
        ).toEqual({ q: 'pay' })
    })
})

describe('staleReason', () => {
    it('names the stale keys as stored', () => {
        expect(staleReason({ staleKeys: ['under', 'sort'] })).toBe(
            'No longer understood: under, sort'
        )
    })
})

describe('favourite lookup', () => {
    const favourites = [
        {
            id: 'f1',
            kind: 'service',
            resourceId: 's1',
            name: 'api',
            path: '/services/s1',
            createdAt: '2026-01-01T00:00:00.000Z',
        },
    ]

    it('keys on kind + resourceId, not on the favourite id alone', () => {
        expect(isFavourite(favourites, 'service', 's1')).toBe(true)
        expect(isFavourite(favourites, 'release', 's1')).toBe(false)
        expect(favouriteFor(favourites, 'service', 's1')?.id).toBe('f1')
        expect(favouriteFor(favourites, 'service', 's9')).toBeUndefined()
    })
})
