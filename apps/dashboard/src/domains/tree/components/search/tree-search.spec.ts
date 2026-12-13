import { describe, expect, it } from 'vitest'

import { EMPTY_TREE, type TreeState } from '../../core/types'

import { rankMatch, searchTree } from './tree-search'

const group = (
    id: string,
    parentId: string | null,
    slug: string,
    name = slug
) => ({
    id,
    parentId,
    slug,
    name,
    description: '',
    projectId: null,
    reserved: false,
})

const state: TreeState = {
    ...EMPTY_TREE,
    groups: [
        group('r', null, 'northwind'),
        group('s', 'r', 'storefront'),
        group('w', 'r', 'shop-tools'),
    ],
    services: [
        {
            id: 'svc1',
            groupId: 's',
            slug: 'shop',
            name: 'shop',
            projectId: null,
        },
        {
            id: 'svc2',
            groupId: 's',
            slug: 'api',
            name: 'Webshop API',
            projectId: null,
        },
    ],
}

describe('rankMatch', () => {
    it('ranks a name prefix 0', () => {
        expect(rankMatch('shop', 'northwind/storefront/shop', 'sho')).toBe(0)
    })
    it('ranks a path segment prefix 1', () => {
        // name "Webshop API" does not start with "store"; segment "storefront" does
        expect(
            rankMatch('Webshop API', 'northwind/storefront/api', 'store')
        ).toBe(1)
    })
    it('ranks a substring 2', () => {
        // "shop" is inside "Webshop" and in no segment start
        expect(
            rankMatch('Webshop API', 'northwind/storefront/api', 'shop')
        ).toBe(2)
    })
    it('returns null without a match', () => {
        expect(rankMatch('shop', 'northwind/storefront/shop', 'zzz')).toBeNull()
    })
})

describe('searchTree', () => {
    it('finds the service by "shop" with name prefixes first', () => {
        const result = searchTree(state, 'shop')
        // shop-tools (group, rank 0, path northwind/shop-tools), shop (service, rank 0,
        // path northwind/storefront/shop), then Webshop API (rank 2).
        expect(result.map((match) => match.path)).toEqual([
            'northwind/shop-tools',
            'northwind/storefront/shop',
            'northwind/storefront/api',
        ])
        expect(result.map((match) => match.rank)).toEqual([0, 0, 2])
    })

    it('caps each kind separately', () => {
        expect(
            searchTree(state, '', 1)
                .map((match) => match.kind)
                .sort()
        ).toEqual(['group', 'service'])
    })
})
