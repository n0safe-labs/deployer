import { describe, expect, it } from 'vitest'

import {
    EMPTY_TREE,
    type SettingEntry,
    type TreeState,
} from '../../tree/core/types'

import {
    assessAll,
    assessDomain,
    describeCheck,
    dnsProviderProblem,
    domainsInUse,
    filterDomains,
    stateOf,
    summarise,
    zoneFor,
    type DomainInUse,
    type DomainUser,
} from './domain-model'

function setting(
    id: string,
    nodeId: string,
    key: string,
    value: unknown,
    enforced = false
): SettingEntry {
    return { id, nodeId, key, value: value as never, enforced, envKind: null }
}

function tree(settings: SettingEntry[]): TreeState {
    return {
        ...EMPTY_TREE,
        groups: [
            {
                id: 'g-root',
                parentId: null,
                slug: 'northwind',
                name: 'Northwind',
                description: '',
                projectId: null,
                reserved: false,
            },
            {
                id: 'g-shop',
                parentId: 'g-root',
                slug: 'shop',
                name: 'Shop',
                description: '',
                projectId: null,
                reserved: false,
            },
        ],
        services: [
            {
                id: 's-web',
                groupId: 'g-shop',
                slug: 'web',
                name: 'Web',
                projectId: null,
            },
        ],
        settings,
    }
}

const HREF_ROOT = '/groups/northwind?section=domains&tab=settings'
const HREF_SHOP = '/groups/northwind/shop?section=domains&tab=settings'

describe('domainsInUse', () => {
    it('lists the platform domain first, then each distinct group domain, normalised', () => {
        const rows = domainsInUse(
            tree([
                setting('1', 'g-root', 'domains.domain', 'Example.com.'),
                setting('2', 'g-shop', 'domains.domain', 'shop.example.com'),
                setting('3', 'g-root', 'domains.dnsProvider', 'p1'),
            ]),
            'Platform.io'
        )
        expect(rows.map((row) => row.domain)).toEqual([
            'platform.io',
            'example.com',
            'shop.example.com',
        ])
        expect(rows.map((row) => row.platform)).toEqual([true, false, false])
        expect(rows[1]?.users).toEqual([
            {
                nodeId: 'g-root',
                kind: 'group',
                name: 'Northwind',
                path: 'northwind',
                href: HREF_ROOT,
                dnsProvider: 'p1',
            },
        ])
        // The shop group sets no provider of its own, so it inherits the root's.
        expect(rows[2]?.users).toEqual([
            {
                nodeId: 'g-shop',
                kind: 'group',
                name: 'Shop',
                path: 'northwind/shop',
                href: HREF_SHOP,
                dnsProvider: 'p1',
            },
        ])
    })

    it('lists a node under the domain it ends up with when a group above enforces one', () => {
        const rows = domainsInUse(
            tree([
                setting('1', 'g-root', 'domains.domain', 'corp.com', true),
                setting('2', 'g-shop', 'domains.domain', 'shop.example.com'),
            ]),
            null
        )
        expect(rows.map((row) => row.domain)).toEqual(['corp.com'])
        expect(rows[0]?.users.map((user) => user.path)).toEqual([
            'northwind',
            'northwind/shop',
        ])
    })

    it('links a service to the settings of its group', () => {
        const rows = domainsInUse(
            tree([setting('1', 's-web', 'domains.domain', 'web.example.com')]),
            null
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]?.users).toEqual([
            {
                nodeId: 's-web',
                kind: 'service',
                name: 'Web',
                path: 'northwind/shop/web',
                href: HREF_SHOP,
                dnsProvider: null,
            },
        ])
    })

    it('merges the platform domain with a group that uses the same one', () => {
        const rows = domainsInUse(
            tree([setting('1', 'g-root', 'domains.domain', 'EXAMPLE.com')]),
            'example.com'
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]?.platform).toBe(true)
        expect(rows[0]?.users.map((user) => user.kind)).toEqual([
            'platform',
            'group',
        ])
    })

    it('skips a setting that only narrows, a blank value, and no public domain', () => {
        const rows = domainsInUse(
            tree([
                setting('1', 'g-root', 'domains.domain', null),
                setting('2', 'g-shop', 'domains.domain', '  '),
            ]),
            ''
        )
        expect(rows).toEqual([])
    })
})

describe('zoneFor', () => {
    const zones = [
        { id: 'a', name: 'example.com' },
        { id: 'b', name: 'shop.example.com' },
        { id: 'c', name: 'notexample.com' },
    ]
    it('picks the longest zone that contains the name', () => {
        expect(zoneFor('a.shop.example.com', zones)?.id).toBe('b')
        expect(zoneFor('shop.example.com', zones)?.id).toBe('b')
        expect(zoneFor('www.example.com', zones)?.id).toBe('a')
        expect(zoneFor('EXAMPLE.com.', zones)?.id).toBe('a')
    })
    it('does not match a name that merely ends with the same letters', () => {
        expect(zoneFor('xexample.com', zones)).toBeUndefined()
        expect(zoneFor('other.org', zones)).toBeUndefined()
    })
})

describe('assessDomain, summarise and filterDomains', () => {
    const zones = [
        { id: 'z1', name: 'example.com', status: 'active' },
        { id: 'z2', name: 'pending.org', status: 'pending' },
    ]
    const user = (name: string, dnsProvider: string | null): DomainUser => ({
        nodeId: name,
        kind: 'group',
        name,
        path: name.toLowerCase(),
        href: null,
        dnsProvider,
    })
    const row = (domain: string, users: DomainUser[]): DomainInUse => ({
        domain,
        platform: false,
        users,
    })
    const rows = [
        row('example.com', [user('Apex', 'p1')]),
        row('shop.example.com', [user('Shop', null)]),
        row('pending.org', [user('Late', 'p1')]),
        row('corp.com', [user('Corp', 'p1')]),
    ]

    it('answers for a zone of its own whose provider is this account', () => {
        const a = assessDomain(rows[0]!, zones, 'p1')
        expect(a.relation).toBe('own-zone')
        expect(a.answered).toBe(true)
        expect(a.gaps).toEqual([])
        expect(a.needsAction).toBe(false)
        expect(a.unresolved).toBe(false)
    })

    it('answers through a parent zone but flags a group that writes elsewhere', () => {
        const a = assessDomain(rows[1]!, zones, 'p1')
        expect(a.relation).toBe('inside-zone')
        expect(a.zone?.id).toBe('z1')
        expect(a.answered).toBe(true)
        expect(a.gaps.map((gap) => gap.name)).toEqual(['Shop'])
        expect(a.needsAction).toBe(true)
    })

    it('does not count a pending zone as answering', () => {
        const a = assessDomain(rows[2]!, zones, 'p1')
        expect(a.relation).toBe('own-zone')
        expect(a.answered).toBe(false)
        expect(a.needsAction).toBe(true)
        expect(stateOf(a, 'Cloudflare')).toMatchObject({
            tone: 'idle',
            word: 'Zone pending',
        })
    })

    it('has no zone for a domain outside every zone', () => {
        const a = assessDomain(rows[3]!, zones, 'p1')
        expect(a.relation).toBe('no-zone')
        expect(a.unresolved).toBe(true)
        expect(a.needsAction).toBe(true)
        expect(stateOf(a, 'Cloudflare').word).toBe('No zone in this account')
    })

    it('words the state of an answering zone', () => {
        expect(
            stateOf(assessDomain(rows[0]!, zones, 'p1'), 'Cloudflare')
        ).toMatchObject({ tone: 'live', word: 'This account answers' })
        expect(
            stateOf(assessDomain(rows[1]!, zones, 'p1'), 'Cloudflare').word
        ).toBe('Answered by a parent zone')
    })

    it('counts and filters', () => {
        const entries = assessAll(rows, zones, 'p1')
        expect(summarise(entries)).toEqual({
            total: 4,
            answered: 2,
            unresolved: 1,
            action: 3,
        })
        expect(
            filterDomains(entries, 'unresolved', '').map(
                (entry) => entry.row.domain
            )
        ).toEqual(['corp.com'])
        expect(
            filterDomains(entries, 'answered', '').map(
                (entry) => entry.row.domain
            )
        ).toEqual(['example.com', 'shop.example.com'])
        expect(
            filterDomains(entries, 'action', '').map(
                (entry) => entry.row.domain
            )
        ).toEqual(['shop.example.com', 'pending.org', 'corp.com'])
        expect(
            filterDomains(entries, 'all', 'SHOP').map(
                (entry) => entry.row.domain
            )
        ).toEqual(['shop.example.com'])
        expect(
            filterDomains(entries, 'all', 'late').map(
                (entry) => entry.row.domain
            )
        ).toEqual(['pending.org'])
        expect(filterDomains(entries, 'all', '  ')).toHaveLength(4)
    })
})

describe('dnsProviderProblem', () => {
    const state = tree([
        setting('1', 'g-root', 'domains.dnsProvider', 'p1', true),
    ])
    it('refuses a write below a group that enforces the provider', () => {
        expect(dnsProviderProblem(state, 'g-shop', 'p2')).toMatch(/enforces/)
    })
    it('allows the write at the level that enforces it', () => {
        expect(dnsProviderProblem(state, 'g-root', 'p2')).toBeNull()
    })
})

describe('describeCheck', () => {
    const base = {
        expectedIp: null,
        resolvedIps: [] as string[],
        httpReachable: null,
        httpStatusCode: null,
        dnsMatch: null,
        detail: null,
        outcome: 'checked' as const,
    }

    it('says not checked, never unreachable, when the check could not run', () => {
        expect(describeCheck({ ...base, outcome: 'notChecked' })).toEqual({
            tone: 'idle',
            word: 'Not checked',
            detail: 'The check could not run.',
        })
        expect(
            describeCheck({
                ...base,
                outcome: 'notChecked',
                detail: 'No network',
            }).detail
        ).toBe('No network')
    })

    it('reports a name that does not resolve', () => {
        expect(describeCheck(base)).toMatchObject({
            tone: 'fault',
            word: 'Does not resolve',
        })
    })

    it('reports an address that is not the expected one', () => {
        expect(
            describeCheck({
                ...base,
                resolvedIps: ['1.2.3.4'],
                dnsMatch: false,
                expectedIp: '5.6.7.8',
                httpReachable: true,
                httpStatusCode: 200,
            })
        ).toEqual({
            tone: 'fault',
            word: 'Resolves elsewhere',
            detail: 'Resolves to 1.2.3.4, not 5.6.7.8. Answers over HTTP (200).',
        })
    })

    it('reports a match and the web answer', () => {
        expect(
            describeCheck({
                ...base,
                resolvedIps: ['1.2.3.4'],
                dnsMatch: true,
                httpReachable: true,
                httpStatusCode: 200,
            })
        ).toEqual({
            tone: 'live',
            word: 'Resolves as expected',
            detail: 'Resolves to 1.2.3.4. Answers over HTTP (200).',
        })
    })

    it('does not claim a match when no address was expected', () => {
        expect(describeCheck({ ...base, resolvedIps: ['1.2.3.4'] })).toEqual({
            tone: 'live',
            word: 'Resolves',
            detail: 'Resolves to 1.2.3.4. Web access not checked.',
        })
        expect(
            describeCheck({
                ...base,
                resolvedIps: ['1.2.3.4'],
                httpReachable: false,
            })
        ).toMatchObject({
            tone: 'idle',
            detail: 'Resolves to 1.2.3.4. Does not answer over HTTP.',
        })
    })
})
