import { describe, expect, it } from 'vitest'

import type { DatabaseHaMember } from '@deployer/runtime-contracts'

import {
    HA_MAX_HEALTHY_LAG_BYTES,
    HA_MAX_HEALTHY_LAG_SECONDS,
    HA_PG_HBA_CONFIG_PATH,
    HA_PROMOTE_SQL,
    HA_READ_ONLY_SQL,
    HA_REPLICATION_USER,
    HA_WRITE_PROBE_SQL,
    assertHaDistinctVolumes,
    assertHaFailoverConfirmed,
    assertHaFenceConfirmed,
    assertHaLeaseOwned,
    assertHaPromotionVerified,
    buildHaPrimarySpec,
    buildHaStandbySpec,
    buildHaStatus,
    classifyHaMember,
    decideHaLease,
    haCloneCommand,
    haPrimaryConninfo,
    hasLiveHaTasks,
    lsnLagBytes,
    parseHaInRecovery,
    parseHaPrimaryObservation,
    parseHaStandbyObservation,
    parseHaTimeline,
    planHaTopology,
    replayLagSeconds,
    safeHaError,
    selectHaPromotionCandidate,
} from './ha.rules'

import type {
    HaPromotionMember,
    HaPromotionObservation,
    HaReplicaSetSnapshot,
} from './ha.rules'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const DATABASE_ID = '11111111-1111-4111-8111-111111111111'
const REPLICA_SET_ID = '22222222-2222-4222-8222-222222222222'
const PRIMARY_ID = '33333333-3333-4333-8333-333333333333'
const STANDBY_ID = '44444444-4444-4444-8444-444444444444'
const STANDBY_TWO_ID = '55555555-5555-4555-8555-555555555555'
const PASSWORD = 's3cr3t-p@ss word'
const SERVICE = 'db-1234abcd-postgres'
const DATA_VOLUME = 'deployer-db-1234abcd'

const NODES = [
    { id: 'node-a', ready: true, availability: 'active' },
    { id: 'node-b', ready: true, availability: 'active' },
    { id: 'node-c', ready: true, availability: 'active' },
]

function specInput(overrides: Record<string, unknown> = {}) {
    return {
        databaseId: DATABASE_ID,
        replicaSetId: REPLICA_SET_ID,
        serviceName: SERVICE,
        image: 'postgres:16-alpine',
        port: 5432,
        volumeName: DATA_VOLUME,
        databaseName: 'app',
        username: 'app',
        password: PASSWORD,
        nodeId: 'node-a',
        ...overrides,
    }
}

function member(overrides: Partial<DatabaseHaMember> = {}): DatabaseHaMember {
    return {
        id: PRIMARY_ID,
        databaseId: DATABASE_ID,
        role: 'primary',
        status: 'streaming',
        serviceName: SERVICE,
        volumeName: DATA_VOLUME,
        endpoint: SERVICE,
        nodeId: 'node-a',
        lastLsn: '0/2000000',
        replayLsn: '0/2000000',
        lagBytes: 0,
        lagSeconds: 0,
        healthy: true,
        lastSeenAt: NOW,
        leaseEpoch: 1,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function replicaSet(
    overrides: Partial<HaReplicaSetSnapshot> = {}
): HaReplicaSetSnapshot {
    return {
        id: REPLICA_SET_ID,
        databaseId: DATABASE_ID,
        status: 'active',
        topology: 'replica-set',
        endpoint: SERVICE,
        standbyCount: 1,
        autoFailover: false,
        leaseOwnerMemberId: PRIMARY_ID,
        leaseEpoch: 1,
        leaseExpiresAt: new Date(NOW.getTime() + 30_000),
        primaryMemberId: PRIMARY_ID,
        lastFailoverAt: null,
        lastError: null,
        ...overrides,
    }
}

function promotionMember(
    overrides: Partial<HaPromotionMember> = {}
): HaPromotionMember {
    return {
        id: STANDBY_ID,
        role: 'standby',
        status: 'streaming',
        serviceName: `${SERVICE}-standby-1`,
        replayLsn: '0/2000000',
        ...overrides,
    }
}

function observation(
    overrides: Partial<HaPromotionObservation> = {}
): HaPromotionObservation {
    return {
        memberId: STANDBY_ID,
        running: true,
        inRecovery: true,
        replayLsn: '0/2000000',
        lastSeenAt: NOW,
        lagSeconds: 0,
        ...overrides,
    }
}

describe('planHaTopology', () => {
    it('refuses a non-Postgres engine', () => {
        const plan = planHaTopology({
            engine: 'mysql',
            standbyCount: 1,
            nodes: NODES,
        })
        expect(plan).toMatchObject({ ok: false, code: 'invalid_engine' })
    })

    it('reports single-node when only one node is eligible', () => {
        const plan = planHaTopology({
            engine: 'postgres',
            standbyCount: 1,
            nodes: [{ id: 'node-a', ready: true, availability: 'active' }],
        })
        expect(plan).toMatchObject({ ok: false, code: 'single_node' })
    })

    it('refuses a standby count the cluster cannot place', () => {
        const plan = planHaTopology({
            engine: 'postgres',
            standbyCount: 2,
            nodes: NODES.slice(0, 2),
        })
        expect(plan).toMatchObject({ ok: false, code: 'not_enough_nodes' })
    })

    it('assigns distinct nodes and honours the primary preference', () => {
        const plan = planHaTopology({
            engine: 'postgres',
            standbyCount: 2,
            nodes: NODES,
            preferredNodeId: 'node-b',
        })
        expect(plan).toEqual({
            ok: true,
            topology: 'replica-set',
            standbyCount: 2,
            nodeIds: ['node-b', 'node-a', 'node-c'],
        })
    })

    it('ignores down or drained nodes', () => {
        const plan = planHaTopology({
            engine: 'postgres',
            standbyCount: 1,
            nodes: [
                ...NODES,
                { id: 'node-down', ready: false, availability: 'active' },
                { id: 'node-drain', ready: true, availability: 'pause' },
            ],
        })
        expect(plan.ok).toBe(true)
        if (plan.ok) expect(plan.nodeIds).toEqual(['node-a', 'node-b'])
    })

    it('rejects an invalid standby count', () => {
        expect(
            planHaTopology({
                engine: 'postgres',
                standbyCount: 0,
                nodes: NODES,
            })
        ).toMatchObject({ ok: false, code: 'invalid_topology' })
    })
})

describe('HA names', () => {
    it('never shares a volume between members', () => {
        expect(() => {
            assertHaDistinctVolumes([DATA_VOLUME, DATA_VOLUME])
        }).toThrow(/own data volume/)
        expect(() => {
            assertHaDistinctVolumes([
                DATA_VOLUME,
                'deployer-db-ha-1111111111111111-s1',
            ])
        }).not.toThrow()
    })
})

describe('buildHaPrimarySpec', () => {
    it('enables replication, mounts the primary data volume and pins the node', () => {
        const spec = buildHaPrimarySpec(specInput())
        expect(spec.mounts).toEqual([
            {
                type: 'volume',
                source: DATA_VOLUME,
                target: '/var/lib/postgresql/data',
                readOnly: false,
            },
        ])
        expect(spec.args).toEqual(
            expect.arrayContaining([
                'wal_level=replica',
                'max_wal_senders=10',
                'hot_standby=on',
                `hba_file=${HA_PG_HBA_CONFIG_PATH}`,
            ])
        )
        expect(spec.configs).toEqual([
            {
                source: 'deployer-ha-pg-hba',
                target: HA_PG_HBA_CONFIG_PATH,
            },
        ])
        expect(spec.placementConstraints).toEqual(['node.id==node-a'])
        expect(spec.placementMaxReplicasPerNode).toBe(1)
        expect(spec.env).toContain(`REPLICATION_USER=${HA_REPLICATION_USER}`)
        expect(spec.env).toContain(`POSTGRES_PASSWORD=${PASSWORD}`)
        // No member of the spec may put a credential in a label.
        expect(JSON.stringify(spec.labels)).not.toContain(PASSWORD)
        expect(spec.labels['deployer.ha_role']).toBe('primary')
        expect(spec.endpointPorts).toEqual([])
    })

    it('preserves a PITR archive on a separate volume', () => {
        const spec = buildHaPrimarySpec(
            specInput({
                pitr: { archiveVolume: 'deployer-pitr-wal-1111111111111111' },
            })
        )
        expect(spec.mounts.map((mount) => mount.target)).toEqual([
            '/var/lib/postgresql/data',
            '/wal-archive',
        ])
        expect(spec.args).toContain('archive_mode=on')
        expect(spec.args).toContain('wal_level=replica')
        // The PITR args must not be duplicated when HA already sets wal_level.
        expect(
            spec.args.filter((arg) => arg === 'wal_level=replica')
        ).toHaveLength(1)
    })

    it('refuses the PITR archive on the data volume', () => {
        expect(() =>
            buildHaPrimarySpec(
                specInput({ pitr: { archiveVolume: DATA_VOLUME } })
            )
        ).toThrow(/separate volume/)
    })
})

describe('buildHaStandbySpec', () => {
    it('mounts only its own volume and never carries the password in conninfo or labels', () => {
        const spec = buildHaStandbySpec({
            ...specInput({
                serviceName: `${SERVICE}-standby-1`,
                volumeName: 'deployer-db-ha-1111111111111111-s1',
                nodeId: 'node-b',
            }),
            primaryHost: SERVICE,
            primaryPort: 5432,
            applicationName: `${SERVICE}-standby-1`,
        })
        expect(spec.mounts).toEqual([
            {
                type: 'volume',
                source: 'deployer-db-ha-1111111111111111-s1',
                target: '/var/lib/postgresql/data',
                readOnly: false,
            },
        ])
        expect(spec.mounts).toHaveLength(1)
        expect(spec.secrets).toBeUndefined()
        expect(spec.env).toContain(`PGPASSWORD=${PASSWORD}`)
        const conninfo = spec.env.find((entry) =>
            entry.startsWith('PRIMARY_CONNINFO=')
        )
        expect(conninfo).toBeDefined()
        expect(conninfo).not.toContain(PASSWORD)
        expect(conninfo).toContain(`user='${HA_REPLICATION_USER}'`)
        expect(conninfo).toContain(`application_name='${SERVICE}-standby-1'`)
        expect(spec.args.join(' ')).not.toContain(PASSWORD)
        expect(JSON.stringify(spec.labels)).not.toContain(PASSWORD)
        expect(spec.labels['deployer.ha_role']).toBe('standby')
        expect(spec.placementConstraints).toEqual(['node.id==node-b'])
        expect(spec.endpointPorts).toEqual([])
    })
})

describe('standby clone', () => {
    it('runs pg_basebackup -R with a password-free conninfo', () => {
        const conninfo = haPrimaryConninfo({
            host: SERVICE,
            port: 5432,
            user: HA_REPLICATION_USER,
            applicationName: `${SERVICE}-standby-1`,
        })
        const [shell, flag, script, label, arg] = haCloneCommand(conninfo)
        expect(shell).toBe('sh')
        expect(flag).toBe('-c')
        expect(label).toBe('ha-standby-clone')
        expect(arg).toBe(conninfo)
        expect(script).toContain('pg_basebackup -R')
        expect(script).toContain('$PGDATA')
        expect(script).not.toContain(PASSWORD)
        expect(conninfo).not.toContain(PASSWORD)
    })
})

describe('observation parsing', () => {
    it('reads the primary LSN and every replication row', () => {
        const parsed = parseHaPrimaryObservation(
            [
                'STATE|f',
                'LSN|0/3000000',
                `REPL|${SERVICE}-standby-1|streaming|0/3000000|0/2F00000`,
            ].join('\n')
        )
        expect(parsed).toEqual({
            inRecovery: false,
            currentLsn: '0/3000000',
            replicas: [
                {
                    applicationName: `${SERVICE}-standby-1`,
                    state: 'streaming',
                    sentLsn: '0/3000000',
                    replayLsn: '0/2F00000',
                },
            ],
        })
    })

    it('reads the standby recovery state and replay timestamp', () => {
        const parsed = parseHaStandbyObservation(
            'STATE|t|0/2F00000|2026-12-07T11:59:30.000Z'
        )
        expect(parsed?.inRecovery).toBe(true)
        expect(parsed?.replayLsn).toBe('0/2F00000')
        expect(parsed?.replayAt?.toISOString()).toBe('2026-12-07T11:59:30.000Z')
        expect(parseHaStandbyObservation('STATE|x||')).toBeNull()
        expect(parseHaPrimaryObservation('')).toBeNull()
        expect(parseHaInRecovery('t\n')).toBe(true)
        expect(parseHaInRecovery('f\n')).toBe(false)
        expect(parseHaInRecovery('?')).toBeNull()
        expect(parseHaTimeline('\n2\n')).toBe(2)
        expect(parseHaTimeline('')).toBeNull()
        expect(parseHaTimeline('not-a-timeline')).toBeNull()
    })
})

describe('lag math', () => {
    it('measures WAL bytes and clamps a standby ahead of the primary to zero', () => {
        expect(lsnLagBytes('0/2000000', '0/1000000')).toBe(0x1000000)
        expect(lsnLagBytes('0/1000000', '0/2000000')).toBe(0)
        expect(lsnLagBytes(null, '0/1000000')).toBeNull()
        expect(lsnLagBytes('nope', '0/1000000')).toBeNull()
    })

    it('measures replay age in whole seconds and never goes negative', () => {
        expect(replayLagSeconds(new Date(NOW.getTime() - 12_500), NOW)).toBe(12)
        expect(replayLagSeconds(new Date(NOW.getTime() + 5_000), NOW)).toBe(0)
        expect(replayLagSeconds(null, NOW)).toBeNull()
    })
})

describe('member health', () => {
    it('is healthy only while running, in the right role, and inside the lag budget', () => {
        expect(
            classifyHaMember({
                role: 'primary',
                storedStatus: 'streaming',
                running: true,
                inRecovery: false,
                lagBytes: 0,
                lagSeconds: 0,
            })
        ).toEqual({ status: 'streaming', healthy: true })
        expect(
            classifyHaMember({
                role: 'primary',
                storedStatus: 'streaming',
                running: true,
                inRecovery: true,
                lagBytes: 0,
                lagSeconds: 0,
            })
        ).toEqual({ status: 'degraded', healthy: false })
        expect(
            classifyHaMember({
                role: 'standby',
                storedStatus: 'streaming',
                running: true,
                inRecovery: true,
                lagBytes: HA_MAX_HEALTHY_LAG_BYTES - 1,
                lagSeconds: HA_MAX_HEALTHY_LAG_SECONDS,
            })
        ).toEqual({ status: 'streaming', healthy: true })
        expect(
            classifyHaMember({
                role: 'standby',
                storedStatus: 'streaming',
                running: true,
                inRecovery: true,
                lagBytes: HA_MAX_HEALTHY_LAG_BYTES + 1,
                lagSeconds: 0,
            })
        ).toEqual({ status: 'lagging', healthy: false })
        expect(
            classifyHaMember({
                role: 'standby',
                storedStatus: 'streaming',
                running: true,
                inRecovery: false,
                lagBytes: 0,
                lagSeconds: 0,
            })
        ).toEqual({ status: 'degraded', healthy: false })
        expect(
            classifyHaMember({
                role: 'standby',
                storedStatus: 'fenced',
                running: true,
                inRecovery: true,
                lagBytes: 0,
                lagSeconds: 0,
            })
        ).toEqual({ status: 'fenced', healthy: false })
    })

    it('keeps a provisioning member provisioning when it has not started yet', () => {
        expect(
            classifyHaMember({
                role: 'standby',
                storedStatus: 'cloning',
                running: false,
                inRecovery: null,
                lagBytes: 0,
                lagSeconds: 0,
            })
        ).toEqual({ status: 'cloning', healthy: false })
    })
})

describe('lease and split-brain refusal', () => {
    it('acquires a free lease at epoch 1', () => {
        expect(
            decideHaLease({
                lease: { ownerMemberId: null, epoch: 0, expiresAt: null },
                candidateMemberId: STANDBY_ID,
                now: NOW,
                ttlMs: 30_000,
            })
        ).toMatchObject({
            ok: true,
            kind: 'acquire',
            ownerMemberId: STANDBY_ID,
            epoch: 1,
        })
    })

    it('renews only its own unexpired lease at the same epoch', () => {
        expect(
            decideHaLease({
                lease: {
                    ownerMemberId: STANDBY_ID,
                    epoch: 7,
                    expiresAt: new Date(NOW.getTime() + 10_000),
                },
                candidateMemberId: STANDBY_ID,
                now: NOW,
                ttlMs: 30_000,
            })
        ).toMatchObject({ ok: true, kind: 'renew', epoch: 7 })
    })

    it('refuses while another member holds an unexpired lease', () => {
        expect(
            decideHaLease({
                lease: {
                    ownerMemberId: PRIMARY_ID,
                    epoch: 3,
                    expiresAt: new Date(NOW.getTime() + 10_000),
                },
                candidateMemberId: STANDBY_ID,
                now: NOW,
                ttlMs: 30_000,
            })
        ).toMatchObject({ ok: false, code: 'lease_held', epoch: 3 })
    })

    it('acquires an expired lease with the next epoch', () => {
        expect(
            decideHaLease({
                lease: {
                    ownerMemberId: PRIMARY_ID,
                    epoch: 3,
                    expiresAt: new Date(NOW.getTime() - 1),
                },
                candidateMemberId: STANDBY_ID,
                now: NOW,
                ttlMs: 30_000,
            })
        ).toMatchObject({ ok: true, kind: 'acquire', epoch: 4 })
    })

    it('requires the exact owner and epoch at promotion time', () => {
        expect(
            assertHaLeaseOwned({
                lease: {
                    ownerMemberId: STANDBY_ID,
                    epoch: 4,
                    expiresAt: new Date(NOW.getTime() + 10_000),
                },
                memberId: STANDBY_ID,
                epoch: 4,
                now: NOW,
            })
        ).toEqual({ ok: true })
        expect(
            assertHaLeaseOwned({
                lease: {
                    ownerMemberId: STANDBY_ID,
                    epoch: 4,
                    expiresAt: new Date(NOW.getTime() + 10_000),
                },
                memberId: STANDBY_ID,
                epoch: 3,
                now: NOW,
            })
        ).toMatchObject({ ok: false, code: 'lease_not_held' })
        expect(
            assertHaLeaseOwned({
                lease: {
                    ownerMemberId: PRIMARY_ID,
                    epoch: 4,
                    expiresAt: new Date(NOW.getTime() + 10_000),
                },
                memberId: STANDBY_ID,
                epoch: 4,
                now: NOW,
            })
        ).toMatchObject({ ok: false, code: 'lease_not_held' })
    })
})

describe('fencing', () => {
    it('does not treat a running task as fenced even when its desired state is shutdown', () => {
        expect(
            hasLiveHaTasks([{ state: 'running', desiredState: 'shutdown' }])
        ).toBe(true)
        expect(
            hasLiveHaTasks([{ state: 'complete', desiredState: 'shutdown' }])
        ).toBe(false)
        expect(
            hasLiveHaTasks([{ state: 'pending', desiredState: 'shutdown' }])
        ).toBe(false)
        expect(assertHaFenceConfirmed([])).toEqual({ ok: true })
        expect(
            assertHaFenceConfirmed([{ state: 'running', desiredState: 'run' }])
        ).toMatchObject({ ok: false })
    })
})

describe('promotion selection', () => {
    it('promotes the standby with the most advanced replayed LSN', () => {
        const decision = selectHaPromotionCandidate({
            standbys: [
                promotionMember(),
                promotionMember({
                    id: STANDBY_TWO_ID,
                    serviceName: `${SERVICE}-standby-2`,
                    replayLsn: '0/2500000',
                }),
            ],
            observations: [
                observation(),
                observation({
                    memberId: STANDBY_TWO_ID,
                    replayLsn: '0/2500000',
                    lagSeconds: 2,
                }),
            ],
            primaryLastLsn: '0/3000000',
            now: NOW,
        })
        expect(decision).toEqual({
            ok: true,
            memberId: STANDBY_TWO_ID,
            serviceName: `${SERVICE}-standby-2`,
            replayLsn: '0/2500000',
            dataLossBytes: 0xb00000,
        })
    })

    it('excludes stale, stopped or out-of-recovery standbys', () => {
        const decision = selectHaPromotionCandidate({
            standbys: [promotionMember()],
            observations: [
                observation({ lastSeenAt: new Date(NOW.getTime() - 120_000) }),
            ],
            primaryLastLsn: '0/3000000',
            now: NOW,
        })
        expect(decision).toMatchObject({ ok: false, code: 'no_candidate' })

        const outOfRecovery = selectHaPromotionCandidate({
            standbys: [promotionMember()],
            observations: [observation({ inRecovery: false })],
            primaryLastLsn: '0/3000000',
            now: NOW,
        })
        expect(outOfRecovery).toMatchObject({
            ok: false,
            code: 'no_candidate',
        })
    })

    it('refuses an explicitly requested unhealthy candidate', () => {
        const decision = selectHaPromotionCandidate({
            standbys: [promotionMember()],
            observations: [observation({ running: false })],
            requestedMemberId: STANDBY_ID,
            primaryLastLsn: '0/3000000',
            now: NOW,
        })
        expect(decision).toMatchObject({
            ok: false,
            code: 'candidate_unavailable',
        })
    })

    it('does not promote a fenced former primary', () => {
        const decision = selectHaPromotionCandidate({
            standbys: [
                promotionMember({ status: 'fenced', serviceName: SERVICE }),
            ],
            observations: [observation()],
            primaryLastLsn: '0/3000000',
            now: NOW,
        })
        expect(decision).toMatchObject({ ok: false, code: 'no_candidate' })
    })
})

describe('promotion safety', () => {
    it('requires explicit confirmation for a manual failover', () => {
        expect(assertHaFailoverConfirmed(false)).toMatchObject({
            ok: false,
            code: 'confirmation_required',
        })
        expect(assertHaFailoverConfirmed(true)).toEqual({ ok: true })
    })

    it('verifies the new primary is out of recovery and accepts a write', () => {
        expect(
            assertHaPromotionVerified({ inRecovery: true, writeExitCode: 0 })
        ).toMatchObject({ ok: false })
        expect(
            assertHaPromotionVerified({ inRecovery: false, writeExitCode: 1 })
        ).toMatchObject({ ok: false })
        expect(
            assertHaPromotionVerified({ inRecovery: null, writeExitCode: 0 })
        ).toMatchObject({ ok: false })
        expect(
            assertHaPromotionVerified({ inRecovery: false, writeExitCode: 0 })
        ).toEqual({ ok: true })
        expect(HA_PROMOTE_SQL).toContain('pg_promote')
        expect(HA_WRITE_PROBE_SQL).toContain('CREATE TEMP TABLE')
        expect(HA_WRITE_PROBE_SQL).toContain('ROLLBACK')
        expect(HA_READ_ONLY_SQL).toContain('default_transaction_read_only = on')
    })
})

describe('buildHaStatus', () => {
    it('reports single-node for a non-Postgres engine', () => {
        const status = buildHaStatus({
            databaseId: DATABASE_ID,
            engine: 'mysql',
            endpoint: SERVICE,
            set: replicaSet(),
            members: [],
            lastEvent: null,
            now: NOW,
        })
        expect(status).toMatchObject({
            status: 'single-node',
            topology: 'single-node',
            enabled: false,
        })
    })

    it('reports disabled before the first enable', () => {
        const status = buildHaStatus({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            endpoint: SERVICE,
            set: null,
            members: [],
            lastEvent: null,
            now: NOW,
        })
        expect(status).toMatchObject({
            status: 'disabled',
            topology: 'single-node',
            enabled: false,
        })
    })

    it('never upgrades a single-node set to active', () => {
        const status = buildHaStatus({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            endpoint: SERVICE,
            set: replicaSet({ topology: 'single-node', status: 'single-node' }),
            members: [member()],
            lastEvent: null,
            now: NOW,
        })
        expect(status).toMatchObject({
            status: 'single-node',
            enabled: false,
        })
    })

    it('is active only with a healthy primary, a held lease and healthy standbys', () => {
        const status = buildHaStatus({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            endpoint: SERVICE,
            set: replicaSet(),
            members: [
                member(),
                member({
                    id: STANDBY_ID,
                    role: 'standby',
                    serviceName: `${SERVICE}-standby-1`,
                    volumeName: 'deployer-db-ha-1111111111111111-s1',
                    nodeId: 'node-b',
                    lastLsn: '0/2000000',
                    replayLsn: '0/1F00000',
                    lagBytes: 1_048_576,
                    lagSeconds: 2,
                    healthy: true,
                    leaseEpoch: 1,
                }),
            ],
            lastEvent: null,
            now: NOW,
        })
        expect(status).toMatchObject({
            status: 'active',
            enabled: true,
            topology: 'replica-set',
            standbyCount: 1,
            maxLagBytes: 1_048_576,
        })
        expect(status.primary?.id).toBe(PRIMARY_ID)
        expect(status.standbys).toHaveLength(1)
    })

    it('degrades when a standby lags or the lease is not held', () => {
        const lagging = buildHaStatus({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            endpoint: SERVICE,
            set: replicaSet(),
            members: [
                member(),
                member({
                    id: STANDBY_ID,
                    role: 'standby',
                    serviceName: `${SERVICE}-standby-1`,
                    volumeName: 'deployer-db-ha-1111111111111111-s1',
                    status: 'lagging',
                    healthy: false,
                    lagBytes: HA_MAX_HEALTHY_LAG_BYTES + 1,
                    lastSeenAt: NOW,
                }),
            ],
            lastEvent: null,
            now: NOW,
        })
        expect(lagging.status).toBe('degraded')
        const noLease = buildHaStatus({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            endpoint: SERVICE,
            set: replicaSet({
                leaseOwnerMemberId: null,
                leaseExpiresAt: null,
            }),
            members: [member()],
            lastEvent: null,
            now: NOW,
        })
        expect(noLease.status).toBe('degraded')
        expect(noLease.lease.held).toBe(false)
    })

    it('reports disabled after disable even though members still exist', () => {
        const status = buildHaStatus({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            endpoint: SERVICE,
            set: replicaSet({ status: 'disabled' }),
            members: [member()],
            lastEvent: null,
            now: NOW,
        })
        expect(status).toMatchObject({
            status: 'disabled',
            enabled: false,
            topology: 'replica-set',
        })
    })
})

describe('safeHaError', () => {
    it('redacts the password, PGPASSWORD and URL credentials', () => {
        const safe = safeHaError(
            `failed PGPASSWORD=${PASSWORD} postgresql://app:${PASSWORD}@db/app ${PASSWORD}`,
            PASSWORD
        )
        expect(safe).not.toContain(PASSWORD)
        expect(safe).toContain('PGPASSWORD=[redacted]')
        expect(safe).toContain('[redacted]@db/app')
    })
})
