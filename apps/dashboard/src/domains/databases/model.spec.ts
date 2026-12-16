import { describe, expect, it } from 'vitest'

import type { DatabaseHaMember } from '@deployer/bff-contracts'

import {
    databaseHealthStatus,
    databaseImageMajor,
    databaseListInput,
    databaseOperationErrorSentence,
    databaseStatus,
    engineLabel,
    formatOperationPayload,
    databaseDrillUnsupportedReason,
    databaseRestoreUnsupportedReason,
    haFailoverUnavailableReason,
    haMemberStatus,
    haStatus,
    haUpdateUnavailableReason,
    healthyStandby,
    normalizeDatabaseSort,
    pitrBaseBackupStatus,
    pitrRestorePointStatus,
    pitrRollbackUnavailableReason,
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
            word: 'Provisioned',
        })
        expect(databaseStatus('stopped')).toEqual({
            tone: 'idle',
            word: 'Stopped',
        })
        expect(databaseStatus('failed').tone).toBe('fault')
        expect(databaseStatus('removing').tone).toBe('motion')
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
            "engine_unsupported: point-in-time recovery is only available for Postgres databases, not 'mysql'"
        )
        expect(pitrUnsupportedReason('postgres')).toBeNull()
    })

    it('maps HA update availability and engine capability refusals honestly', () => {
        expect(
            haUpdateUnavailableReason({
                engine: 'postgres',
                status: 'active',
                topology: 'replica-set',
                lastError: null,
                message: 'Replica set active',
            })
        ).toBeNull()
        expect(
            haUpdateUnavailableReason({
                engine: 'mysql',
                status: 'single-node',
                topology: 'single-node',
                lastError: null,
                message: 'single node',
            })
        ).toContain('engine_unsupported')
        expect(
            haUpdateUnavailableReason({
                engine: 'postgres',
                status: 'disabled',
                topology: 'replica-set',
                lastError: null,
                message: 'High availability is disabled',
            })
        ).toContain('disabled')

        expect(databaseRestoreUnsupportedReason('redis')).toContain(
            'restore_unsupported'
        )
        expect(databaseRestoreUnsupportedReason('mysql')).toBeNull()
        expect(databaseDrillUnsupportedReason('redis')).toContain('redis')
        expect(databaseDrillUnsupportedReason('mongodb')).toBeNull()
    })

    it('keeps PITR restore history and rollback states honest', () => {
        expect(pitrRestorePointStatus('completed')).toEqual({
            tone: 'live',
            word: 'Completed',
        })
        expect(pitrRestorePointStatus('rolled_back')).toEqual({
            tone: 'idle',
            word: 'Rolled back',
        })
        expect(
            pitrRollbackUnavailableReason(
                { status: 'completed', previousVolume: 'vol-old' },
                'postgres'
            )
        ).toBeNull()
        expect(
            pitrRollbackUnavailableReason(
                { status: 'completed', previousVolume: null },
                'postgres'
            )
        ).toContain('restore_point_unavailable')
        expect(
            pitrRollbackUnavailableReason(
                { status: 'completed', previousVolume: 'vol-old' },
                'mysql'
            )
        ).toContain('engine_unsupported')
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
            "engine_unsupported: streaming replication is only available for Postgres databases, not 'redis'"
        )
    })

    it('shortens a checksum and never turns a missing one into zero', () => {
        expect(shortHash(null)).toBe('—')
        expect(shortHash('abcdef0123456789')).toBe('abcdef012345')
    })

    it('reads the image major for the upgrade warning, registry ports included', () => {
        expect(databaseImageMajor('postgres:16-alpine')).toBe(16)
        expect(databaseImageMajor('postgres:17-alpine')).toBe(17)
        expect(databaseImageMajor('localhost:5000/postgres:16')).toBe(16)
        expect(databaseImageMajor('postgres:latest')).toBeNull()
        expect(databaseImageMajor('postgres@sha256:abc')).toBeNull()
    })

    it('turns lifecycle refusal codes into actionable sentences', () => {
        expect(databaseOperationErrorSentence(null)).toBeNull()
        expect(
            databaseOperationErrorSentence('engine_upgrade_requires_restore')
        ).toMatch(/backup/)
        expect(databaseOperationErrorSentence('dependent_branches')).toMatch(
            /delete them/i
        )
        expect(databaseOperationErrorSentence('confirmation_expired')).toMatch(
            /expired/i
        )
        expect(databaseOperationErrorSentence('restore_unsupported')).toMatch(
            /no logical restore/
        )
        expect(databaseOperationErrorSentence('engine_unsupported')).toMatch(
            /does not support/
        )
    })

    it('pretty-prints operation payloads bounded and never echoes a secret', () => {
        expect(formatOperationPayload(null)).toBeNull()
        expect(
            formatOperationPayload({ cpuMillicores: 500, memoryMb: 512 })
        ).toEqual({
            text: '{\n  "cpuMillicores": 500,\n  "memoryMb": 512\n}',
            truncated: false,
        })
        expect(
            formatOperationPayload({
                password: 'hunter2',
                nested: {
                    secretToken: 'abc',
                    keep: true,
                    list: [{ apiKey: 'xyz' }, 'plain'],
                },
                connectionString: 'postgres://user:hunter2@db/app',
            })
        ).toEqual({
            text: [
                '{',
                '  "password": "[redacted]",',
                '  "nested": {',
                '    "secretToken": "[redacted]",',
                '    "keep": true,',
                '    "list": [',
                '      {',
                '        "apiKey": "[redacted]"',
                '      },',
                '      "plain"',
                '    ]',
                '  },',
                '  "connectionString": "[redacted]"',
                '}',
            ].join('\n'),
            truncated: false,
        })
        const bounded = formatOperationPayload({ detail: 'x'.repeat(100) }, 20)
        expect(bounded?.truncated).toBe(true)
        expect(bounded?.text.length).toBe(20)
    })

    it('labels a probed health status without echoing the recorded one', () => {
        expect(databaseHealthStatus('ready')).toEqual({
            tone: 'live',
            word: 'Ready',
        })
        expect(databaseHealthStatus('unreachable').tone).toBe('fault')
        expect(databaseHealthStatus('starting').tone).toBe('motion')
        expect(databaseHealthStatus('stopped').tone).toBe('idle')
        expect(databaseHealthStatus('failed').tone).toBe('fault')
    })
})
