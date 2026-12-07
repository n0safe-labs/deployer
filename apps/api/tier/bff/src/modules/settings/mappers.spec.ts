import { describe, expect, it } from 'vitest'

import {
    bodyOf,
    iso,
    maskDatabaseUrl,
    toMeshAgent,
    toProfile,
    toSecrets,
    toStored,
    toStepUp,
    type InventoryLike,
} from './mappers'

describe('iso', () => {
    it('accepts a Date or the string it becomes over HTTP', () => {
        expect(iso(new Date('2026-01-02T03:04:05Z'))).toBe(
            '2026-01-02T03:04:05.000Z'
        )
        expect(iso('2026-01-02T03:04:05Z')).toBe('2026-01-02T03:04:05.000Z')
    })

    it('does not throw on an unreadable date', () => {
        expect(iso('not a date')).toBe('not a date')
    })
})

describe('bodyOf', () => {
    it('reads a compact answer and a detailed one the same way', () => {
        expect(bodyOf({ a: 1 })).toEqual({ a: 1 })
        expect(bodyOf({ status: 201, body: { a: 1 } } as never)).toEqual({
            a: 1,
        })
    })
})

describe('toProfile and toStepUp', () => {
    it('turns dates into ISO strings and a missing role into null', () => {
        const profile = toProfile({
            id: 'u',
            name: 'Ada',
            email: 'ada@example.com',
            emailVerified: true,
            image: null,
            createdAt: new Date('2026-01-01T00:00:00Z'),
        })
        expect(profile.role).toBeNull()
        expect(profile.createdAt).toBe('2026-01-01T00:00:00.000Z')

        const stepUp = toStepUp({
            steppedUp: false,
            critical: false,
            method: null,
            verifiedAt: null,
            expiresAt: null,
            windowSeconds: 300,
        })
        expect(stepUp.expiresAt).toBeNull()
    })
})

describe('maskDatabaseUrl', () => {
    it('hides the password and keeps the rest', () => {
        expect(
            maskDatabaseUrl('postgresql://app:s3cret@db:5432/deployer')
        ).toBe('postgresql://app:••••@db:5432/deployer')
    })

    it('masks a password that contains an at sign', () => {
        expect(maskDatabaseUrl('postgresql://app:p@ss@db/x')).toBe(
            'postgresql://app:••••@db/x'
        )
    })

    it('masks a password query parameter', () => {
        expect(maskDatabaseUrl('postgresql://db/x?password=abc&ssl=1')).toBe(
            'postgresql://db/x?password=••••&ssl=1'
        )
    })

    it('leaves a URL without credentials, and null, alone', () => {
        expect(maskDatabaseUrl('postgresql://db:5432/x')).toBe(
            'postgresql://db:5432/x'
        )
        expect(maskDatabaseUrl(null)).toBeNull()
    })
})

describe('toMeshAgent', () => {
    it('lists the local node first and reads absent availability as available', () => {
        const agent = toMeshAgent({
            nodes: [
                { nodeId: 'b', address: '10.0.0.2', local: false },
                { nodeId: 'a', address: '10.0.0.1', local: true, version: '' },
            ],
            replicas: [1, 2, 3],
        })
        expect(agent.available).toBe(true)
        expect(agent.members.map((m) => m.nodeId)).toEqual(['a', 'b'])
        expect(agent.members[0]?.version).toBeNull()
        expect(agent.replicas).toBe(3)
    })

    it('carries an unavailable agent and why', () => {
        const agent = toMeshAgent({
            nodes: [],
            replicas: [],
            available: false,
            error: 'socket missing',
        })
        expect(agent).toMatchObject({
            available: false,
            error: 'socket missing',
        })
    })
})

const inventory: InventoryLike = {
    nodes: [
        {
            nodeId: 'n1',
            reachable: true,
            secrets: [
                {
                    id: 'platform',
                    purpose: 'Signs sessions',
                    consumers: ['bff'],
                    earlierGenerations: [1, 2],
                },
            ],
        },
        { nodeId: 'n3', reachable: false, secrets: [] },
    ],
    adoption: [
        {
            id: 'platform',
            current: 'abc',
            currentGeneration: 3,
            nodes: [
                {
                    nodeId: 'n1',
                    fingerprint: 'abc',
                    generation: 3,
                    adoptedAt: null,
                    status: 'current',
                },
                {
                    nodeId: 'n2',
                    fingerprint: 'old',
                    generation: 2,
                    adoptedAt: null,
                    status: 'stale',
                },
            ],
        },
    ],
}

describe('toSecrets', () => {
    it('puts behind nodes first and names a silent node unreachable', () => {
        const [secret] = toSecrets(inventory)
        expect(secret?.nodes.map((n) => [n.nodeId, n.status])).toEqual([
            ['n3', 'unreachable'],
            ['n2', 'stale'],
            ['n1', 'current'],
        ])
        expect(secret?.behind).toBe(2)
        expect(secret?.earlierGenerations).toEqual([2, 1])
        expect(secret?.purpose).toBe('Signs sessions')
    })

    it('returns nothing when the service reports no adoption', () => {
        expect(toSecrets({ nodes: [], adoption: [] })).toEqual([])
    })
})

describe('toStored', () => {
    it('reads the service key vocabulary into generations', () => {
        expect(
            toStored({
                totals: { 'column:1': 4, 'column:3': 9, legacy: 2 },
            })
        ).toEqual({
            byGeneration: [
                { generation: 3, rows: 9 },
                { generation: 1, rows: 4 },
            ],
            legacy: 2,
            plaintext: 0,
        })
    })
})
