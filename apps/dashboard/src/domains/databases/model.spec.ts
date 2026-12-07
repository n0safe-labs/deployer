import { describe, expect, it } from 'vitest'

import type { DatabaseHaMember } from '@deployer/bff-contracts'

import {
    databaseAccess,
    databaseHost,
    databaseListInput,
    databaseStatus,
    engineLabel,
    haFailoverUnavailableReason,
    haMemberStatus,
    haStatus,
    healthyStandby,
    normalizeDatabaseSort,
    pitrBaseBackupStatus,
    pitrStatus,
    pitrUnsupportedReason,
    shortHash,
    walSegmentStatus,
} from './model'

const member = (
    overrides: Partial<DatabaseHaMember> = {}
): DatabaseHaMember => ({
    id: '11111111-1111-4111-8111-111111111111',
    databaseId: '22222222-2222-4222-8222-222222222222',
    role: 'standby',
    status: 'streaming',
    serviceName: 'db-acme-orders-standby',
    volumeName: 'deployer-ha-volume',
    endpoint: 'db-acme-orders',
    nodeId: null,
    lastLsn: null,
    replayLsn: null,
    lagBytes: 0,
    lagSeconds: 0,
    healthy: true,
    lastSeenAt: null,
    leaseEpoch: 1,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const haStatusInput = (
    overrides: Partial<Parameters<typeof haFailoverUnavailableReason>[0]> = {}
): Parameters<typeof haFailoverUnavailableReason>[0] => ({
    engine: 'postgres',
    status: 'active',
    topology: 'replica-set',
    message: 'Replica set active',
    lastError: null,
    primary: member({ role: 'primary' }),
    standbys: [member()],
    ...overrides,
})

describe('the managed database screen model', () => {
    it('labels every engine without inventing one', () => {
        expect(engineLabel('postgres')).toBe('PostgreSQL')
        expect(engineLabel('mysql')).toBe('MySQL')
        expect(engineLabel('redis')).toBe('Redis')
    })

    it('turns each status into a word and a shape', () => {
        expect(databaseStatus('provisioning')).toEqual({
            tone: 'motion',
            word: 'Provisioning',
        })
        expect(databaseStatus('running')).toEqual({
            tone: 'live',
            word: 'Running',
        })
        expect(databaseStatus('stopped')).toEqual({
            tone: 'idle',
            word: 'Stopped',
        })
        expect(databaseStatus('failed').tone).toBe('fault')
        expect(databaseStatus('removing').tone).toBe('motion')
    })

    it('derives the same overlay host the runtime uses and caps it at 63 characters', () => {
        expect(
            databaseHost('1234abcd-0000-4000-8000-000000000000', 'Orders DB')
        ).toBe('db-1234abcd-orders-db')
        expect(
            databaseHost(
                '1234abcd-0000-4000-8000-000000000000',
                'a'.repeat(100)
            )
        ).toHaveLength(63)
    })

    it('says internal when no port is published, and public while one is', () => {
        expect(
            databaseAccess({ publicPort: null, publicPortExpiresAt: null })
        ).toEqual({ tone: 'idle', word: 'Internal', expiresAt: null })
        const expiresAt = new Date('2026-01-01T01:00:00.000Z')
        expect(
            databaseAccess(
                {
                    publicPort: 15432,
                    publicPortExpiresAt: expiresAt,
                },
                new Date('2026-01-01T00:30:00.000Z')
            )
        ).toEqual({
            tone: 'live',
            word: 'Public :15432',
            expiresAt,
        })
        expect(
            databaseAccess(
                {
                    publicPort: 15432,
                    publicPortExpiresAt: expiresAt,
                },
                new Date('2026-01-01T02:00:00.000Z')
            )
        ).toEqual({ tone: 'idle', word: 'Internal', expiresAt: null })
    })

    it('maps the URL state to the runtime list grammar', () => {
        expect(
            databaseListInput({
                q: ' api ',
                engine: 'postgres',
                status: 'running',
                projectId: '33333333-3333-4333-8333-333333333333',
                sort: { id: 'name', direction: 'asc' },
                offset: 20,
                limit: 50,
            })
        ).toEqual({
            limit: 50,
            offset: 20,
            sortBy: 'name',
            sortDirection: 'asc',
            filter: {
                name: { operator: 'ilike', value: 'api' },
                engine: { operator: 'eq', value: 'postgres' },
                status: { operator: 'eq', value: 'running' },
                projectId: {
                    operator: 'eq',
                    value: '33333333-3333-4333-8333-333333333333',
                },
            },
        })
        expect(
            databaseListInput({
                q: '',
                engine: 'all',
                status: 'all',
                projectId: '',
                sort: null,
                offset: 0,
                limit: 20,
            })
        ).toEqual({
            limit: 20,
            offset: 0,
            sortBy: 'updatedAt',
            sortDirection: 'desc',
        })
    })

    it('falls back to the API default for a sort field it does not accept', () => {
        expect(
            normalizeDatabaseSort({ id: 'status', direction: 'asc' })
        ).toEqual({ id: 'updatedAt', direction: 'desc' })
        expect(
            normalizeDatabaseSort({ id: 'engine', direction: 'asc' })
        ).toEqual({ id: 'engine', direction: 'asc' })
    })

    it('keeps PITR statuses honest, including degraded', () => {
        expect(pitrStatus('active')).toEqual({ tone: 'live', word: 'Active' })
        expect(pitrStatus('degraded')).toEqual({
            tone: 'fault',
            word: 'Degraded',
        })
        expect(pitrBaseBackupStatus('running').tone).toBe('motion')
        expect(pitrBaseBackupStatus('pruned').tone).toBe('idle')
        expect(walSegmentStatus('missing').tone).toBe('fault')
        expect(pitrUnsupportedReason('mysql')).toBe(
            "Point-in-time recovery is only available for Postgres databases, not 'mysql'"
        )
        expect(pitrUnsupportedReason('postgres')).toBeNull()
    })

    it('mirrors the HA words and only offers failover with a healthy standby', () => {
        expect(haStatus('single-node')).toEqual({
            tone: 'idle',
            word: 'Single node',
        })
        expect(haMemberStatus('cloning').tone).toBe('motion')
        expect(haMemberStatus('fenced').tone).toBe('idle')

        expect(healthyStandby({ standbys: [member()] })?.id).toBe(
            '11111111-1111-4111-8111-111111111111'
        )
        expect(haFailoverUnavailableReason(haStatusInput())).toBeNull()
        expect(
            haFailoverUnavailableReason(
                haStatusInput({
                    standbys: [member({ healthy: false, status: 'lagging' })],
                })
            )
        ).toBe(
            'No healthy standby is streaming; a failover needs a caught-up standby'
        )
        expect(
            haFailoverUnavailableReason(
                haStatusInput({
                    status: 'single-node',
                    topology: 'single-node',
                    message: 'One member only',
                    lastError: 'This deployment has one Swarm node',
                    standbys: [],
                    primary: null,
                })
            )
        ).toBe('This deployment has one Swarm node')
        expect(
            haFailoverUnavailableReason(
                haStatusInput({
                    engine: 'redis',
                    status: 'single-node',
                    topology: 'single-node',
                    message: 'single node',
                })
            )
        ).toBe(
            "Streaming replication is only available for Postgres databases, not 'redis'"
        )
    })

    it('shortens a checksum and never turns a missing one into zero', () => {
        expect(shortHash(null)).toBe('—')
        expect(shortHash('abcdef0123456789')).toBe('abcdef012345')
    })
})
