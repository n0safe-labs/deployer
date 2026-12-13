import { describe, expect, it } from 'vitest'

import type {
    NetworkDnsRecord,
    NetworkDnsRecordCheck,
    NetworkDnsZone,
    NetworkLaneRecord,
} from '@deployer/bff-contracts'

import { EMPTY_TREE, type TreeState } from '../../../tree/core/types'

import {
    bulkConfirmPhrase,
    conflictNote,
    decodeSegment,
    filterRecords,
    filterZones,
    groupsUsingZone,
    isWithinZone,
    laneUsing,
    platformDomainRole,
    readOnlyTypes,
    recordNameError,
    recordPreview,
    sortZones,
    toFqdn,
    ttlChoices,
    zoneStatus,
} from './zone-model'

const record = (
    overrides: Partial<NetworkDnsRecord> = {}
): NetworkDnsRecord => ({
    id: 'r1',
    type: 'A',
    name: 'shop.example.com',
    content: '203.0.113.4',
    ttl: 1,
    proxied: true,
    editable: true,
    ...overrides,
})

const zone = (overrides: Partial<NetworkDnsZone> = {}): NetworkDnsZone => ({
    id: 'z1',
    name: 'example.com',
    status: 'active',
    nameServers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
    ...overrides,
})

describe('decodeSegment', () => {
    it('decodes an id and keeps what is not encoding', () => {
        expect(decodeSegment('abc123')).toBe('abc123')
        expect(decodeSegment('a%20b')).toBe('a b')
        expect(decodeSegment('100%')).toBe('100%')
    })
})

describe('isWithinZone', () => {
    it('is true for the zone and the names below it only', () => {
        expect(isWithinZone('example.com', 'example.com')).toBe(true)
        expect(isWithinZone('Shop.Example.com.', 'example.com')).toBe(true)
        expect(isWithinZone('notexample.com', 'example.com')).toBe(false)
        expect(isWithinZone('example.com', 'shop.example.com')).toBe(false)
        expect(isWithinZone('example.com', '')).toBe(false)
    })
})

describe('toFqdn', () => {
    it('makes a typed name a full name', () => {
        expect(toFqdn('shop', 'example.com')).toBe('shop.example.com')
        expect(toFqdn('@', 'Example.com.')).toBe('example.com')
        expect(toFqdn('shop.example.com', 'example.com')).toBe(
            'shop.example.com'
        )
        expect(toFqdn('example.com', 'example.com')).toBe('example.com')
        expect(toFqdn('notexample.com', 'example.com')).toBe(
            'notexample.com.example.com'
        )
        expect(toFqdn('   ', 'example.com')).toBe('')
    })
})

describe('recordNameError', () => {
    it('accepts names, wildcards and the zone itself', () => {
        expect(recordNameError('shop', 'example.com')).toBeUndefined()
        expect(recordNameError('@', 'example.com')).toBeUndefined()
        expect(recordNameError('*', 'example.com')).toBeUndefined()
        expect(recordNameError('_dmarc', 'example.com')).toBeUndefined()
        expect(recordNameError('a.b', 'example.com')).toBeUndefined()
    })

    it('says what is wrong', () => {
        expect(recordNameError('', 'example.com')).toContain('Enter the name')
        expect(recordNameError('a b', 'example.com')).toContain('no spaces')
        expect(recordNameError('-bad', 'example.com')).toContain('“-bad”')
        expect(recordNameError('a..b', 'example.com')).toContain('empty part')
        expect(recordNameError('x'.repeat(250), 'example.com')).toContain('253')
    })
})

describe('zoneStatus', () => {
    it('gives the documented statuses a tone and a word', () => {
        expect(zoneStatus('active')).toEqual({
            tone: 'live',
            word: 'Active',
            hint: undefined,
        })
        expect(zoneStatus('Pending').tone).toBe('idle')
        expect(zoneStatus('Pending').word).toBe('Pending')
        expect(zoneStatus('Pending').hint).toBeDefined()
        expect(zoneStatus('moved').tone).toBe('fault')
        expect(zoneStatus('deleted').word).toBe('Deleted')
    })

    it('shows an unknown status as reported, with no meaning added', () => {
        expect(zoneStatus('weird-state')).toEqual({
            tone: 'idle',
            word: 'weird-state',
            hint: undefined,
        })
        expect(zoneStatus('').word).toBe('Not reported')
    })
})

describe('filterZones and sortZones', () => {
    const zones = [
        zone({
            id: 'z2',
            name: 'other.org',
            status: 'pending',
            nameServers: ['cy.ns.cloudflare.com'],
        }),
        zone(),
    ]

    it('filters by name, status and name server', () => {
        expect(filterZones(zones, 'ORG').map((entry) => entry.id)).toEqual([
            'z2',
        ])
        expect(filterZones(zones, 'pend').map((entry) => entry.id)).toEqual([
            'z2',
        ])
        expect(filterZones(zones, 'ada').map((entry) => entry.id)).toEqual([
            'z1',
        ])
        expect(filterZones(zones, '')).toHaveLength(2)
        expect(filterZones(zones, 'zzz')).toEqual([])
    })

    it('sorts by name unless a column is chosen', () => {
        expect(sortZones(zones, null).map((entry) => entry.id)).toEqual([
            'z1',
            'z2',
        ])
        expect(
            sortZones(zones, { id: 'name', direction: 'desc' }).map(
                (entry) => entry.id
            )
        ).toEqual(['z2', 'z1'])
        expect(
            sortZones(zones, { id: 'status', direction: 'asc' }).map(
                (entry) => entry.id
            )
        ).toEqual(['z1', 'z2'])
        expect(
            sortZones(zones, { id: 'status', direction: 'desc' }).map(
                (entry) => entry.id
            )
        ).toEqual(['z2', 'z1'])
    })
})

describe('groupsUsingZone', () => {
    const group = (
        id: string,
        parentId: string | null,
        slug: string,
        name: string
    ) => ({
        id,
        parentId,
        slug,
        name,
        description: '',
        projectId: null,
        reserved: false,
    })
    const setting = (
        id: string,
        nodeId: string,
        key: string,
        value: string
    ) => ({
        id,
        nodeId,
        key,
        value,
        enforced: false,
        envKind: null,
    })
    const state: TreeState = {
        ...EMPTY_TREE,
        groups: [
            group('g-root', null, 'northwind', 'Northwind'),
            group('g-shop', 'g-root', 'shop', 'Shop'),
            group('g-docs', 'g-root', 'docs', 'Docs'),
            group('g-fake', 'g-root', 'fake', 'Fake'),
        ],
        settings: [
            setting('s1', 'g-shop', 'domains.domain', 'shop.example.com'),
            setting('s2', 'g-docs', 'domains.domain', 'Example.com.'),
            setting('s3', 'g-root', 'domains.domain', 'other.org'),
            setting('s4', 'g-shop', 'domains.dnsProvider', 'example.com'),
            setting('s5', 'g-fake', 'domains.domain', 'notexample.com'),
            {
                ...setting('s6', 'g-root', 'domains.domain', ''),
                value: null as never,
            },
        ],
    }

    it('lists the groups on the zone or below it, by path', () => {
        const uses = groupsUsingZone(state, 'example.com')
        expect(uses.map((use) => use.path)).toEqual([
            'northwind/docs',
            'northwind/shop',
        ])
        expect(uses.map((use) => use.domain)).toEqual([
            'example.com',
            'shop.example.com',
        ])
        expect(uses[1]?.groupName).toBe('Shop')
        expect(uses[1]?.href).toBe(
            '/groups/northwind/shop?section=domains&tab=settings'
        )
    })

    it('does not count a longer name that only ends the same way, or another key', () => {
        expect(
            groupsUsingZone(state, 'example.com').map((use) => use.groupId)
        ).not.toContain('g-fake')
        expect(
            groupsUsingZone(state, 'shop.example.com').map((use) => use.groupId)
        ).toEqual(['g-shop'])
    })

    it('counts a group once and skips a setting with no value', () => {
        expect(
            groupsUsingZone(state, 'other.org').map((use) => use.path)
        ).toEqual(['northwind'])
        expect(groupsUsingZone(state, 'nothing.io')).toEqual([])
    })
})

describe('platformDomainRole', () => {
    it('tells the zone that is the domain from the zone that holds it', () => {
        expect(platformDomainRole('example.com', 'example.com')).toBe('exact')
        expect(platformDomainRole('example.com', 'Apps.Example.com')).toBe(
            'contains'
        )
        expect(platformDomainRole('example.com', 'apps.other.org')).toBeNull()
        expect(platformDomainRole('example.com', null)).toBeNull()
        expect(platformDomainRole('apps.example.com', 'example.com')).toBeNull()
    })
})

describe('records', () => {
    it('filters by name or content', () => {
        const records = [
            record(),
            record({
                id: 'r2',
                type: 'CNAME',
                name: 'www.example.com',
                content: 'shop.example.com',
            }),
            record({
                id: 'r3',
                name: 'api.example.com',
                content: '198.51.100.7',
            }),
        ]
        expect(filterRecords(records, 'API').map((entry) => entry.id)).toEqual([
            'r3',
        ])
        expect(filterRecords(records, 'shop').map((entry) => entry.id)).toEqual(
            ['r1', 'r2']
        )
        expect(
            filterRecords(records, '198.51').map((entry) => entry.id)
        ).toEqual(['r3'])
        expect(filterRecords(records, ' ')).toHaveLength(3)
    })

    it('names the read-only types once', () => {
        expect(
            readOnlyTypes([
                record({ id: 'a', type: 'MX', editable: false }),
                record({ id: 'b', type: 'CAA', editable: false }),
                record({ id: 'c', type: 'MX', editable: false }),
                record({ id: 'd' }),
            ])
        ).toEqual(['CAA', 'MX'])
        expect(readOnlyTypes([record()])).toEqual([])
    })
})

describe('laneUsing', () => {
    const lane: NetworkLaneRecord = {
        lane: 'public',
        name: 'apps.example.com',
        type: 'CNAME',
        contents: ['tunnel.cfargotunnel.com'],
        status: 'synced',
        detail: null,
    }

    it('matches on name, type and value, ignoring case and a trailing dot', () => {
        expect(
            laneUsing(
                record({
                    type: 'CNAME',
                    name: 'Apps.example.com',
                    content: 'Tunnel.cfargotunnel.com.',
                }),
                [lane]
            )
        ).toBe('public')
    })

    it('does not match another value, type or name', () => {
        expect(
            laneUsing(
                record({
                    type: 'CNAME',
                    name: 'apps.example.com',
                    content: 'x.example.com',
                }),
                [lane]
            )
        ).toBeNull()
        expect(
            laneUsing(
                record({
                    type: 'A',
                    name: 'apps.example.com',
                    content: 'tunnel.cfargotunnel.com',
                }),
                [lane]
            )
        ).toBeNull()
        expect(
            laneUsing(
                record({
                    type: 'CNAME',
                    name: 'www.example.com',
                    content: 'tunnel.cfargotunnel.com',
                }),
                [lane]
            )
        ).toBeNull()
        expect(laneUsing(record(), [])).toBeNull()
    })
})

describe('ttlChoices', () => {
    it('runs from automatic to one day', () => {
        const choices = ttlChoices()
        expect(choices).toHaveLength(12)
        expect(choices[0]).toEqual({ value: '1', label: 'Automatic' })
        expect(choices[1]).toEqual({ value: '60', label: '1 min' })
        expect(choices[11]).toEqual({ value: '86400', label: '1 day' })
    })

    it('keeps a lifetime the list does not offer, in place', () => {
        const choices = ttlChoices(90)
        expect(choices.map((choice) => choice.value).slice(0, 4)).toEqual([
            '1',
            '60',
            '90',
            '120',
        ])
        expect(choices[2]?.label).toBe('90 s')
        expect(ttlChoices(300)).toHaveLength(12)
    })
})

describe('recordPreview', () => {
    const base = {
        mode: 'create' as const,
        type: 'A' as const,
        fqdn: 'shop.example.com',
        content: ' 203.0.113.4 ',
        proxied: true,
        ttl: 1,
        providerLabel: 'Cloudflare',
    }

    it('says what a proxied record does', () => {
        expect(recordPreview(base)).toBe(
            'Creates shop.example.com → 203.0.113.4, proxied through Cloudflare'
        )
    })

    it('says how a direct record answers, and for how long', () => {
        expect(recordPreview({ ...base, proxied: false })).toBe(
            'Creates shop.example.com → 203.0.113.4, answered directly'
        )
        expect(recordPreview({ ...base, proxied: false, ttl: 300 })).toBe(
            'Creates shop.example.com → 203.0.113.4, answered directly and cached for 5 min'
        )
    })

    it('says changes for an edit and quotes a text record', () => {
        expect(
            recordPreview({
                ...base,
                mode: 'edit',
                type: 'TXT',
                fqdn: 'example.com',
                content: 'v=spf1 -all',
                proxied: false,
            })
        ).toBe('Changes a text record at example.com: “v=spf1 -all”')
    })

    it('shortens a long text', () => {
        const text = recordPreview({
            ...base,
            type: 'TXT',
            content: 'x'.repeat(70),
            proxied: false,
        })
        expect(text).toBe(
            `Creates a text record at shop.example.com: “${'x'.repeat(60)}…”`
        )
    })
})

describe('conflictNote', () => {
    type Check = Pick<
        NetworkDnsRecordCheck,
        'exists' | 'records' | 'notChecked' | 'detail'
    >
    const check = (overrides: Partial<Check> = {}): Check => ({
        exists: false,
        records: [],
        notChecked: [],
        detail: null,
        ...overrides,
    })
    const input = { type: 'A' as const, content: '203.0.113.4' }

    it('says when nothing answers', () => {
        expect(conflictNote(check(), input).kind).toBe('clear')
    })

    it('says when the check did not run, with the reason', () => {
        const note = conflictNote(
            check({
                exists: null,
                notChecked: ['record'],
                detail: 'Zone read failed',
            }),
            input
        )
        expect(note.kind).toBe('unknown')
        expect(note.text).toContain('Zone read failed')
    })

    it('calls the same record a duplicate', () => {
        const note = conflictNote(
            check({ exists: true, records: [record()] }),
            input
        )
        expect(note.kind).toBe('duplicate')
    })

    it('warns when the same type answers something else', () => {
        const note = conflictNote(
            check({
                exists: true,
                records: [record({ content: '198.51.100.1' })],
            }),
            input
        )
        expect(note.kind).toBe('conflict')
        expect(note.text).toContain(
            'already exists at this name with different content'
        )
        expect(note.text).toContain('198.51.100.1')
    })

    it('ignores the record being edited', () => {
        const note = conflictNote(
            check({ exists: true, records: [record()] }),
            {
                ...input,
                ignoreId: 'r1',
            }
        )
        expect(note.kind).toBe('clear')
    })

    it('keeps a CNAME alone at its name, in both directions', () => {
        expect(
            conflictNote(check({ exists: true, records: [record()] }), {
                type: 'CNAME',
                content: 'target.example.com',
            }).text
        ).toContain('cannot share')
        expect(
            conflictNote(
                check({
                    exists: true,
                    records: [
                        record({
                            type: 'CNAME',
                            content: 'target.example.com',
                        }),
                    ],
                }),
                input
            ).text
        ).toContain('A CNAME already exists')
    })

    it('leaves records of another type alone', () => {
        const note = conflictNote(
            check({
                exists: true,
                records: [record({ type: 'MX', editable: false })],
            }),
            input
        )
        expect(note.kind).toBe('other')
        expect(note.text).toContain('MX')
    })
})

describe('bulkConfirmPhrase', () => {
    it('asks for typing from five records on', () => {
        expect(bulkConfirmPhrase(4)).toBeUndefined()
        expect(bulkConfirmPhrase(5)).toBe('delete 5 records')
        expect(bulkConfirmPhrase(12)).toBe('delete 12 records')
    })
})
