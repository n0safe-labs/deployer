import { describe, expect, it } from 'vitest'

import {
    EMPTY_TREE,
    type GroupNode,
    type SettingEntry,
    type TreeState,
} from '../../../tree/core/types'

import {
    carriesPublicEdge,
    groupSettingsHref,
    providerUsage,
    tunnelSummary,
    usageLine,
} from './provider-usage'

const KEY = 'domains.dnsProvider'

function group(
    id: string,
    parentId: string | null,
    slug: string,
    reserved = false
): GroupNode {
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

function entry(
    id: string,
    nodeId: string,
    value: SettingEntry['value'],
    enforced = false
): SettingEntry {
    return { id, nodeId, key: KEY, value, enforced, envKind: null }
}

/**
 *   northwind (r)
 *   ├─ storefront (a)
 *   │  └─ web (c)
 *   └─ billing (b)
 *   _internal (i, reserved, its own root)
 */
const groups: GroupNode[] = [
    group('r', null, 'northwind'),
    group('a', 'r', 'storefront'),
    group('b', 'r', 'billing'),
    group('c', 'a', 'web'),
    group('i', null, '_internal', true),
]

function tree(
    settings: SettingEntry[],
    extra: Partial<TreeState> = {}
): TreeState {
    return { ...EMPTY_TREE, groups, settings, ...extra }
}

describe('providerUsage', () => {
    // The root sets cf1, billing sets cf2.
    const state = tree([entry('s1', 'r', 'cf1'), entry('s2', 'b', 'cf2')])

    it('lists the group that sets the account and every group below that inherits it', () => {
        const usage = providerUsage(state, 'cf1')
        expect(usage.groups.map((use) => use.path)).toEqual([
            'northwind',
            'northwind/storefront',
            'northwind/storefront/web',
        ])
        expect(usage.groups.map((use) => use.setHere)).toEqual([
            true,
            false,
            false,
        ])
        expect(usage.groups.map((use) => use.fromPath)).toEqual([
            null,
            'northwind',
            'northwind',
        ])
    })

    it('lets the nearest level win, so a group that overrides is not counted for the inherited account', () => {
        const usage = providerUsage(state, 'cf2')
        expect(usage.groups.map((use) => use.path)).toEqual([
            'northwind/billing',
        ])
        expect(usage.groups[0]?.setHere).toBe(true)
    })

    it('finds nothing for an account no group points at', () => {
        expect(providerUsage(state, 'cf3')).toEqual({
            groups: [],
            services: [],
        })
        expect(providerUsage(state, '')).toEqual({ groups: [], services: [] })
    })

    it('lets an enforced value above beat the override below', () => {
        const enforced = tree([
            entry('s1', 'r', 'cf1', true),
            entry('s2', 'b', 'cf2'),
        ])
        expect(
            providerUsage(enforced, 'cf1').groups.map((use) => use.path)
        ).toEqual([
            'northwind',
            'northwind/billing',
            'northwind/storefront',
            'northwind/storefront/web',
        ])
        expect(providerUsage(enforced, 'cf2').groups).toEqual([])
    })

    it('ignores a value that is not the account id and never counts the reserved group', () => {
        const odd = tree([entry('s1', 'r', true), entry('s2', 'i', 'cf1')])
        expect(providerUsage(odd, 'cf1').groups).toEqual([])
    })

    it('lists a service that carries the setting itself, without changing the groups', () => {
        const withService = tree(
            [entry('s1', 'r', 'cf1'), entry('s3', 's1', 'cf1')],
            {
                services: [
                    {
                        id: 's1',
                        groupId: 'b',
                        slug: 'api',
                        name: 'API',
                        projectId: null,
                    },
                ],
            }
        )
        const usage = providerUsage(withService, 'cf1')
        expect(usage.services).toEqual([
            { serviceId: 's1', name: 'API', path: 'northwind/billing/api' },
        ])
        // northwind, storefront, billing and web all resolve to cf1 (nothing overrides it here).
        expect(usage.groups).toHaveLength(4)
    })
})

describe('usageLine', () => {
    it('says it plainly, with the right plural', () => {
        expect(usageLine({ groups: [], services: [] })).toBe(
            'Not used by any group'
        )
        const one = {
            groupId: 'a',
            groupName: 'a',
            path: 'a',
            setHere: true,
            fromPath: null,
        }
        const service = { serviceId: 's', name: 's', path: 'a/s' }
        expect(usageLine({ groups: [one], services: [] })).toBe(
            'Used by 1 group'
        )
        expect(usageLine({ groups: [one, one], services: [] })).toBe(
            'Used by 2 groups'
        )
        expect(usageLine({ groups: [], services: [service] })).toBe(
            'Used by 1 service'
        )
        expect(usageLine({ groups: [one, one], services: [service] })).toBe(
            'Used by 2 groups and 1 service'
        )
    })
})

describe('groupSettingsHref', () => {
    it('keeps the slashes of the path and opens the Domains settings', () => {
        expect(groupSettingsHref('northwind/billing')).toBe(
            '/groups/northwind/billing?section=domains&tab=settings'
        )
    })
})

describe('tunnels', () => {
    const tunnel = (id: string, usedByStack: boolean) => ({
        id,
        name: id,
        status: 'healthy' as const,
        connections: 1,
        createdAt: null,
        usedByStack,
    })

    it('summarises an account, and says nothing when its tunnels could not be read', () => {
        expect(tunnelSummary({ tunnels: [], readError: null })).toBe(
            'No tunnels'
        )
        expect(
            tunnelSummary({ tunnels: [tunnel('t1', false)], readError: null })
        ).toBe('1 tunnel')
        expect(
            tunnelSummary({ tunnels: [tunnel('t1', true)], readError: null })
        ).toBe('1 tunnel, and it carries the public lane')
        expect(
            tunnelSummary({
                tunnels: [tunnel('t1', false), tunnel('t2', true)],
                readError: null,
            })
        ).toBe('2 tunnels, 1 carries the public lane')
        expect(
            tunnelSummary({
                tunnels: [tunnel('t1', true)],
                readError: 'timeout',
            })
        ).toBeNull()
    })

    it('knows whether the public lane runs on an account, and when it cannot tell', () => {
        const accounts = [
            {
                providerId: 'cf1',
                providerName: 'one',
                tunnels: [tunnel('t1', true)],
                readError: null,
            },
            {
                providerId: 'cf2',
                providerName: 'two',
                tunnels: [tunnel('t2', false)],
                readError: null,
            },
            {
                providerId: 'cf3',
                providerName: 'three',
                tunnels: [],
                readError: 'timeout',
            },
        ]
        expect(carriesPublicEdge({ accounts, notChecked: [] }, 'cf1')).toBe(
            true
        )
        expect(carriesPublicEdge({ accounts, notChecked: [] }, 'cf2')).toBe(
            false
        )
        expect(
            carriesPublicEdge({ accounts, notChecked: [] }, 'cf3')
        ).toBeNull()
        expect(carriesPublicEdge({ accounts, notChecked: [] }, 'missing')).toBe(
            false
        )
        // A failed source makes "no" a guess, but a positive fact stands.
        expect(
            carriesPublicEdge({ accounts, notChecked: ['ingress'] }, 'cf2')
        ).toBeNull()
        expect(
            carriesPublicEdge({ accounts, notChecked: ['ingress'] }, 'cf1')
        ).toBe(true)
    })
})
