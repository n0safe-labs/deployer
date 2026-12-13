import { describe, expect, it } from 'vitest'

import { EMPTY_TREE, type TreeState } from '../../../tree/core/types'

import { companyDefault } from './provider-default'
import { DNS_PROVIDER_KEY } from './provider-usage'

function group(
    id: string,
    parentId: string | null,
    slug: string,
    reserved = false
) {
    return {
        id,
        parentId,
        slug,
        name: slug,
        description: '',
        projectId: null,
        reserved,
    }
}

function set(id: string, nodeId: string, value: string, enforced = false) {
    return { id, nodeId, key: DNS_PROVIDER_KEY, value, enforced, envKind: null }
}

const tree = (settings: TreeState['settings']): TreeState => ({
    ...EMPTY_TREE,
    groups: [
        group('root', null, 'acme'),
        group('g1', 'root', 'shop'),
        group('g2', 'root', 'blog'),
        group('hidden', 'root', '_internal', true),
    ],
    settings,
})

describe('company default provider', () => {
    it('knows nothing before the tree is read', () => {
        expect(companyDefault(EMPTY_TREE, 'p1')).toEqual({
            rootId: null,
            currentId: null,
            enforced: false,
            isDefault: false,
            overrides: [],
        })
    })

    it('says no default is set when the root has no value', () => {
        expect(companyDefault(tree([]), 'p1')).toEqual({
            rootId: 'root',
            currentId: null,
            enforced: false,
            isDefault: false,
            overrides: [],
        })
    })

    it('says which account is the default and whether this one is', () => {
        const state = tree([set('s1', 'root', 'p1')])
        expect(companyDefault(state, 'p1').isDefault).toBe(true)
        const other = companyDefault(state, 'p2')
        expect(other.isDefault).toBe(false)
        expect(other.currentId).toBe('p1')
    })

    it('lists the groups that choose another account, by path, leaving out reserved groups and the same account', () => {
        const state = tree([
            set('s1', 'root', 'p1'),
            set('s2', 'g2', 'p2'),
            set('s3', 'g1', 'p3'),
            set('s4', 'hidden', 'p9'),
        ])
        expect(companyDefault(state, 'p1').overrides).toEqual([
            { groupId: 'g2', path: 'acme/blog', providerId: 'p2' },
            { groupId: 'g1', path: 'acme/shop', providerId: 'p3' },
        ])
        expect(
            companyDefault(state, 'p2').overrides.map((entry) => entry.groupId)
        ).toEqual(['g1'])
    })

    it('reports an enforced default', () => {
        expect(
            companyDefault(tree([set('s1', 'root', 'p1', true)]), 'p1').enforced
        ).toBe(true)
    })
})
