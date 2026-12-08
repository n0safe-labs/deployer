import { describe, expect, it } from 'vitest'

import { resolveCatalogOwner } from './service.repository'

const group = (n: number) => `group-${String(n)}`

describe('resolveCatalogOwner (service catalog)', () => {
    it('takes the nearest owner on the group chain', () => {
        const parents = new Map([
            [group(3), group(2)],
            [group(2), group(1)],
            [group(1), null],
        ])
        const owners = new Map([
            [group(1), 'platform'],
            [group(2), 'storefront'],
        ])

        expect(resolveCatalogOwner(group(3), parents, owners)).toBe(
            'storefront'
        )
    })

    it('falls back to an ancestor when the nearest group has no owner', () => {
        const parents = new Map([
            [group(2), group(1)],
            [group(1), null],
        ])
        expect(
            resolveCatalogOwner(group(2), parents, new Map([[group(1), 'web']]))
        ).toBe('web')
    })

    it('is null when no group above the service sets an owner', () => {
        const parents = new Map([[group(1), null]])
        expect(resolveCatalogOwner(group(1), parents, new Map())).toBeNull()
        expect(resolveCatalogOwner(null, parents, new Map())).toBeNull()
    })

    it('terminates on a parent cycle instead of looping', () => {
        const parents = new Map([
            [group(1), group(2)],
            [group(2), group(1)],
        ])
        expect(
            resolveCatalogOwner(group(1), parents, new Map([[group(2), 'x']]))
        ).toBe('x')
    })
})
