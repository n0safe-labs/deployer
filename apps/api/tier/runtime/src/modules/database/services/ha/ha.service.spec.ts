import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { RuntimeHaRefused } from '../../ha-refused.error'
import { RuntimeHaUnsupported } from '../../ha-unsupported.error'
import { HaStore } from '../../repositories/ha.repository'
import { PitrStore } from '../../repositories/pitr.repository'

import { HaService } from './ha.service'

import type {
    HaDatabaseRecord,
    HaMemberRecord,
    HaReplicaSetRecord,
} from '../../repositories/ha.repository'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const DATABASE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '1234abcd-1234-4123-8123-123456789abc'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const PRIMARY_ID = '44444444-4444-4444-8444-444444444444'
const STANDBY_ID = '55555555-5555-4555-8555-555555555555'
const SET_ID = '66666666-6666-4666-8666-666666666666'
const PASSWORD = 's3cr3t-p@ss word'
const SERVICE = 'db-1234abcd-postgres'
const PRIMARY_VOLUME = 'deployer-db-1234abcd'
const STANDBY_VOLUME = 'deployer-db-ha-1111111111114111-s1'

const DATABASE: HaDatabaseRecord = {
    id: DATABASE_ID,
    projectId: PROJECT_ID,
    serviceId: SERVICE_ID,
    name: 'postgres',
    engine: 'postgres',
    image: 'postgres:16-alpine',
    port: 5432,
    databaseName: 'app',
    username: 'app',
    volumeName: PRIMARY_VOLUME,
    status: 'running',
    publicPort: null,
    publicPortExpiresAt: null,
    cpuLimitMillicores: null,
    memoryLimitMb: null,
    metadata: null,
    createdAt: NOW,
    updatedAt: NOW,
    password: PASSWORD,
}

function primary(overrides: Partial<HaMemberRecord> = {}): HaMemberRecord {
    return {
        id: PRIMARY_ID,
        replicaSetId: SET_ID,
        databaseId: DATABASE_ID,
        role: 'primary',
        status: 'streaming',
        serviceName: SERVICE,
        volumeName: PRIMARY_VOLUME,
        endpoint: SERVICE,
        nodeId: 'node-a',
        lastLsn: '0/3000000',
        replayLsn: '0/3000000',
        lagBytes: 0,
        lagSeconds: 0,
        clonedAt: null,
        leaseEpoch: 1,
        lastSeenAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function standby(overrides: Partial<HaMemberRecord> = {}): HaMemberRecord {
    return {
        id: STANDBY_ID,
        replicaSetId: SET_ID,
        databaseId: DATABASE_ID,
        role: 'standby',
        status: 'streaming',
        serviceName: `${SERVICE}-standby-1`,
        volumeName: STANDBY_VOLUME,
        endpoint: `${SERVICE}-standby-1`,
        nodeId: 'node-b',
        lastLsn: '0/3000000',
        replayLsn: '0/2F00000',
        lagBytes: 0x100000,
        lagSeconds: 5,
        clonedAt: new Date('2026-12-07T10:00:00.000Z'),
        leaseEpoch: 1,
        lastSeenAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function replicaSet(
    overrides: Partial<HaReplicaSetRecord> = {}
): HaReplicaSetRecord {
    return {
        id: SET_ID,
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
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

type Memory = {
    database: HaDatabaseRecord
    set: HaReplicaSetRecord | null
    members: HaMemberRecord[]
    events: Record<string, unknown>[]
    target: { volumeName: string; primaryServiceName: string } | null
}

function memory(overrides: Partial<Memory> = {}): Memory {
    return {
        database: DATABASE,
        set: null,
        members: [],
        events: [],
        target: null,
        ...overrides,
    }
}

function stringField(value: unknown, fallback: string): string {
    return typeof value === 'string' && value.length > 0 ? value : fallback
}

function numberField(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : fallback
}

function fakeStore(state: Memory) {
    return {
        findDatabase: vi.fn(() => Effect.succeed(state.database)),
        findReplicaSet: vi.fn(() =>
            Effect.succeed(
                state.set === null
                    ? null
                    : { set: state.set, members: [...state.members] }
            )
        ),
        findReplicaSetById: vi.fn((id: string) =>
            Effect.succeed(state.set?.id === id ? state.set : null)
        ),
        createReplicaSet: vi.fn((input: Record<string, unknown>) => {
            state.set = replicaSet({
                leaseOwnerMemberId: null,
                leaseEpoch: 0,
                leaseExpiresAt: null,
                primaryMemberId: null,
                ...(input as Partial<HaReplicaSetRecord>),
                id: SET_ID,
            })
            return Effect.succeed(state.set)
        }),
        updateReplicaSet: vi.fn(
            (id: string, patch: Partial<HaReplicaSetRecord>) => {
                state.set = { ...state.set!, ...patch, updatedAt: NOW }
                return Effect.succeed(state.set)
            }
        ),
        acquireLease: vi.fn((id: string, owner: string, ttlMs: number) => {
            if (state.set === null) return Effect.succeed(null)
            const expires = state.set.leaseExpiresAt
            const held =
                state.set.leaseOwnerMemberId !== null &&
                expires !== null &&
                expires.getTime() > NOW.getTime()
            if (held && state.set.leaseOwnerMemberId !== owner) {
                return Effect.succeed(null)
            }
            state.set = {
                ...state.set,
                leaseOwnerMemberId: owner,
                leaseEpoch:
                    state.set.leaseOwnerMemberId === owner
                        ? state.set.leaseEpoch
                        : state.set.leaseEpoch + 1,
                leaseExpiresAt: new Date(NOW.getTime() + ttlMs),
                updatedAt: NOW,
            }
            return Effect.succeed(state.set)
        }),
        forceAcquireLease: vi.fn(
            (
                id: string,
                owner: string,
                expectedOwner: string | null,
                ttlMs: number
            ) => {
                if (state.set === null) return Effect.succeed(null)
                if (state.set.leaseOwnerMemberId !== expectedOwner) {
                    return Effect.succeed(null)
                }
                state.set = {
                    ...state.set,
                    leaseOwnerMemberId: owner,
                    leaseEpoch: state.set.leaseEpoch + 1,
                    leaseExpiresAt: new Date(NOW.getTime() + ttlMs),
                    updatedAt: NOW,
                }
                return Effect.succeed(state.set)
            }
        ),
        releaseLease: vi.fn(() => {
            if (state.set !== null) {
                state.set = {
                    ...state.set,
                    leaseOwnerMemberId: null,
                    leaseExpiresAt: null,
                }
            }
            return Effect.void
        }),
        insertMember: vi.fn((input: Record<string, unknown>) => {
            const created = {
                ...primary({
                    ...(input as Partial<HaMemberRecord>),
                    id: (input.id as string | undefined) ?? randomUUID(),
                    createdAt: NOW,
                    updatedAt: NOW,
                }),
            }
            state.members.push(created)
            return Effect.succeed(created)
        }),
        updateMember: vi.fn((id: string, patch: Partial<HaMemberRecord>) => {
            const index = state.members.findIndex((member) => member.id === id)
            const current = state.members[index]
            if (current === undefined) {
                return Effect.fail(new Error('missing member'))
            }
            const updated = { ...current, ...patch, updatedAt: NOW }
            state.members[index] = updated
            return Effect.succeed(updated)
        }),
        listMembers: vi.fn(() => Effect.succeed([...state.members])),
        recordEvent: vi.fn((input: Record<string, unknown>) => {
            const event = {
                id: (input.id as string | undefined) ?? randomUUID(),
                createdAt: NOW,
                ...input,
            }
            state.events.push(event)
            return Effect.succeed(event)
        }),
        listEvents: vi.fn((id: string, limit: number) =>
            Effect.succeed(
                [...state.events]
                    .reverse()
                    .slice(0, limit)
                    .map((event, index) => ({
                        id: stringField(event.id, randomUUID()),
                        databaseId: DATABASE_ID,
                        kind: stringField(event.kind, 'reconcile'),
                        outcome: stringField(event.outcome, 'succeeded'),
                        actor:
                            typeof event.actor === 'string'
                                ? event.actor
                                : null,
                        epoch: numberField(event.epoch, 0),
                        timeline: null,
                        fromPrimaryMemberId: null,
                        toPrimaryMemberId: null,
                        dataLossBytes: null,
                        message: stringField(event.message, ''),
                        createdAt: new Date(NOW.getTime() - index),
                    }))
            )
        ),
        listReconcilable: vi.fn(() =>
            Effect.succeed(state.set === null ? [] : [state.set])
        ),
        updateDatabaseTarget: vi.fn(
            (
                id: string,
                input: { volumeName: string; primaryServiceName: string }
            ) => {
                state.target = input
                return Effect.succeed(state.database)
            }
        ),
    }
}

type FakeTask = {
    readonly Status: {
        readonly State: string
        readonly ContainerStatus?: { readonly ContainerID?: string }
    }
    readonly DesiredState: string
    readonly NodeID?: string
}

type FakeDockerOptions = {
    readonly nodes?: readonly {
        readonly ID: string
        readonly Status: { readonly State: string }
        readonly Spec: { readonly Availability: string }
    }[]
    readonly standbyNames?: readonly string[]
    readonly primaryObservation?: string
    readonly standbyObservation?: (serviceName: string) => string | null
    readonly cloneExitCode?: number
    readonly cloneOutput?: string
    readonly readOnlyOutput?: string
    /** `false` keeps a custom `tasks` answer even after scale 0. */
    readonly respectScale?: boolean
    readonly tasks?: (serviceName: string) => readonly FakeTask[]
}

function fakeDocker(options: FakeDockerOptions = {}) {
    const reconciled: SwarmServiceSpecInput[] = []
    const scaled: { name: string; replicas: number }[] = []
    const cloneContainers: unknown[] = []
    const execCalls: { id: string; sql: string }[] = []
    const scaleState = new Map<string, number>()
    const nodes = options.nodes ?? [
        {
            ID: 'node-a',
            Status: { State: 'ready' },
            Spec: { Availability: 'active' },
        },
        {
            ID: 'node-b',
            Status: { State: 'ready' },
            Spec: { Availability: 'active' },
        },
    ]
    const standbyNames = options.standbyNames ?? [`${SERVICE}-standby-1`]
    const taskAnswer =
        options.tasks ??
        ((serviceName: string): readonly FakeTask[] => {
            if (serviceName === SERVICE) {
                return [
                    {
                        Status: {
                            State: 'running',
                            ContainerStatus: {
                                ContainerID: 'primary-container',
                            },
                        },
                        DesiredState: 'running',
                        NodeID: 'node-a',
                    },
                ]
            }
            if (standbyNames.includes(serviceName)) {
                return [
                    {
                        Status: {
                            State: 'running',
                            ContainerStatus: {
                                ContainerID: 'standby-container',
                            },
                        },
                        DesiredState: 'running',
                        NodeID: 'node-b',
                    },
                ]
            }
            return []
        })
    const tasks = (serviceName: string): readonly FakeTask[] => {
        if (
            options.respectScale !== false &&
            scaleState.get(serviceName) === 0
        ) {
            return []
        }
        return taskAnswer(serviceName)
    }
    const primaryObservation =
        options.primaryObservation ??
        [
            'STATE|f',
            'LSN|0/3000000',
            ...standbyNames.map(
                (name) => `REPL|${name}|streaming|0/3000000|0/2F00000`
            ),
        ].join('\n')

    const engine = {
        networks: {
            ensureOverlay: vi.fn(() => Effect.void),
        },
        volumes: {
            ensure: vi.fn(() => Effect.void),
            remove: vi.fn(() => Effect.void),
            inspect: vi.fn(() => Effect.succeed({})),
        },
        swarmConfigs: {
            inspect: vi.fn(() => Effect.succeed({ ID: 'config-1' })),
            create: vi.fn(() => Effect.succeed({ ID: 'config-1' })),
            remove: vi.fn(() => Effect.void),
        },
        swarmNodes: {
            list: vi.fn(() => Effect.succeed(nodes)),
            inspect: vi.fn(() => Effect.succeed({})),
            updateLabels: vi.fn(() => Effect.void),
            updateRoleAvailability: vi.fn(() => Effect.void),
            remove: vi.fn(() => Effect.void),
        },
        swarmSecrets: {
            create: vi.fn(() => Effect.succeed({ ID: 'secret-1' })),
            inspect: vi.fn(() => Effect.succeed({ ID: 'secret-1' })),
            remove: vi.fn(() => Effect.void),
            list: vi.fn(() => Effect.succeed([])),
        },
        swarmServices: {
            reconcile: vi.fn((spec: SwarmServiceSpecInput) => {
                reconciled.push(spec)
                scaleState.set(spec.name, spec.replicas)
                return Effect.void
            }),
            scale: vi.fn((name: string, replicas: number) => {
                scaled.push({ name, replicas })
                scaleState.set(name, replicas)
                return Effect.void
            }),
            listTasks: vi.fn((name: string) => Effect.succeed(tasks(name))),
            inspect: vi.fn(() => Effect.succeed({ ID: 'service-1' })),
            create: vi.fn(() => Effect.succeed({ ID: 'service-1' })),
            update: vi.fn(() => Effect.void),
            remove: vi.fn(() => Effect.void),
            rollback: vi.fn(() => Effect.void),
            list: vi.fn(() => Effect.succeed([])),
            listAllTasks: vi.fn(() => Effect.succeed([])),
            logs: vi.fn(() => Effect.succeed('')),
        },
        exec: {
            capture: vi.fn(
                (id: string, cmd: readonly string[], input?: string) => {
                    const sql = cmd.join(' ')
                    execCalls.push({ id, sql })
                    if (input !== undefined) {
                        return Effect.succeed({ exitCode: 0, output: '' })
                    }
                    if (sql.includes('pg_stat_replication')) {
                        return Effect.succeed({
                            exitCode: 0,
                            output: primaryObservation,
                        })
                    }
                    if (sql.includes('pg_last_wal_replay_lsn')) {
                        const serviceName = standbyNames.find(
                            (name) =>
                                id ===
                                tasks(name).find(
                                    (task) => task.Status.State === 'running'
                                )?.Status.ContainerStatus?.ContainerID
                        )
                        const output =
                            options.standbyObservation?.(serviceName ?? '') ??
                            'STATE|t|0/2F00000|2026-12-07T11:59:30.000Z'
                        return Effect.succeed({ exitCode: 0, output })
                    }
                    if (sql.includes('default_transaction_read_only = on')) {
                        return Effect.succeed({
                            exitCode: 0,
                            output: options.readOnlyOutput ?? 't\non',
                        })
                    }
                    if (sql.includes('pg_promote')) {
                        return Effect.succeed({ exitCode: 0, output: 't' })
                    }
                    if (sql.includes('pg_control_checkpoint')) {
                        return Effect.succeed({ exitCode: 0, output: '2' })
                    }
                    if (sql.includes('CREATE TEMP TABLE')) {
                        return Effect.succeed({ exitCode: 0, output: '' })
                    }
                    if (sql.includes('pg_is_in_recovery')) {
                        return Effect.succeed({ exitCode: 0, output: 'f' })
                    }
                    return Effect.succeed({ exitCode: 0, output: '' })
                }
            ),
        },
        containers: {
            create: vi.fn((options: unknown) => {
                cloneContainers.push(options)
                return Effect.succeed({ id: 'clone-container' })
            }),
            start: vi.fn(() => Effect.void),
            wait: vi.fn(() => Effect.succeed(options.cloneExitCode ?? 0)),
            remove: vi.fn(() => Effect.void),
        },
        logs: {
            read: vi.fn(() => Effect.succeed(options.cloneOutput ?? '')),
        },
    }

    return {
        engine: engine as never,
        reconciled,
        scaled,
        cloneContainers,
        execCalls,
    }
}

function pitrStore(config: unknown = null) {
    return {
        findConfig: vi.fn(() => Effect.succeed(config)),
    }
}

function service(options: { pollAttempts?: number } = {}) {
    return new HaService.live({
        now: () => NOW,
        pollAttempts: options.pollAttempts ?? 1,
        pollIntervalMs: 1,
    })
}

type ServiceInstance = ReturnType<typeof service>
type ProvidedService = ReturnType<typeof provideTo<ServiceInstance>>

function runService<T>(
    ha: ServiceInstance,
    store: ReturnType<typeof fakeStore>,
    docker: ReturnType<typeof fakeDocker>,
    effect: (service: ProvidedService) => Effect.Effect<T, unknown>
) {
    const provided = provideTo(ha, (inner) =>
        inner.pipe(
            Effect.provideService(HaStore, store as never),
            Effect.provideService(PitrStore, pitrStore() as never),
            Effect.provideService(DockerEngine, docker.engine)
        )
    )
    return Effect.runPromise(effect(provided))
}

describe('HA service', () => {
    it('reports single-node for a non-Postgres engine without touching Docker', async () => {
        const state = memory({
            database: { ...DATABASE, engine: 'mysql' },
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.status(DATABASE_ID)
        )
        expect(status).toMatchObject({
            status: 'single-node',
            topology: 'single-node',
            enabled: false,
        })
        expect(docker.reconciled).toEqual([])
    })

    it('persists single-node instead of pretending a replica set exists', async () => {
        const state = memory()
        const store = fakeStore(state)
        const docker = fakeDocker({
            nodes: [
                {
                    ID: 'node-a',
                    Status: { State: 'ready' },
                    Spec: { Availability: 'active' },
                },
            ],
        })
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.enable(DATABASE_ID, {
                standbyCount: 1,
                autoFailover: false,
            })
        )
        expect(status).toMatchObject({
            status: 'single-node',
            topology: 'single-node',
            enabled: false,
        })
        expect(state.set?.status).toBe('single-node')
        expect(state.members).toEqual([])
        expect(docker.reconciled).toEqual([])
    })

    it('refuses a non-Postgres enable with a typed validation error', async () => {
        const state = memory({
            database: { ...DATABASE, engine: 'redis' },
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const result = await runService(ha, store, docker, (provided) =>
            provided.enable(DATABASE_ID, {
                standbyCount: 1,
                autoFailover: false,
            })
        ).catch((error: unknown) => error)
        expect(result).toBeInstanceOf(RuntimeHaUnsupported)
        expect((result as RuntimeHaUnsupported).code).toBe('invalid_engine')
    })

    it('converges a primary and a standby on distinct volumes and is idempotent', async () => {
        const state = memory()
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()

        const first = await runService(ha, store, docker, (provided) =>
            provided.enable(DATABASE_ID, {
                standbyCount: 1,
                autoFailover: false,
            })
        )
        expect(first).toMatchObject({
            status: 'active',
            topology: 'replica-set',
            enabled: true,
        })
        expect(first.primary?.serviceName).toBe(SERVICE)
        expect(first.standbys).toHaveLength(1)
        expect(first.standbys[0]?.volumeName).toBe(STANDBY_VOLUME)
        expect(first.standbys[0]?.volumeName).not.toBe(PRIMARY_VOLUME)
        expect(first.lease.held).toBe(true)
        expect(docker.cloneContainers).toHaveLength(1)

        const cloneCalls = docker.cloneContainers.length
        const second = await runService(ha, store, docker, (provided) =>
            provided.enable(DATABASE_ID, {
                standbyCount: 1,
                autoFailover: false,
            })
        )
        expect(second.status).toBe('active')
        expect(docker.cloneContainers).toHaveLength(cloneCalls)
        expect(state.members).toHaveLength(2)
        // Both services were reconciled with their own volume and no shared
        // archive/data mount.
        const primarySpec = docker.reconciled.find(
            (spec) => spec.labels['deployer.ha_role'] === 'primary'
        )
        const standbySpec = docker.reconciled.find(
            (spec) => spec.labels['deployer.ha_role'] === 'standby'
        )
        expect(primarySpec?.mounts.map((mount) => mount.source)).toEqual([
            PRIMARY_VOLUME,
        ])
        expect(standbySpec?.mounts.map((mount) => mount.source)).toEqual([
            STANDBY_VOLUME,
        ])
    })

    it('reports lag as degraded when a standby falls behind', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker({
            standbyObservation: () =>
                'STATE|t|0/2000000|2026-12-07T11:50:00.000Z',
        })
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.reconcile(DATABASE_ID)
        )
        expect(status.status).toBe('degraded')
        expect(status.maxLagBytes).toBe(0x1000000)
        expect(status.standbys[0]?.status).toBe('lagging')
    })

    it('runs exactly one operation per database at a time', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const first = ha.reconcile(DATABASE_ID)
        const second = ha.reconcile(DATABASE_ID)
        const results = await Effect.runPromise(
            Effect.all([Effect.result(first), Effect.result(second)], {
                concurrency: 'unbounded',
            }).pipe(
                Effect.provideService(HaStore, store as never),
                Effect.provideService(PitrStore, pitrStore() as never),
                Effect.provideService(RuntimeDatabasePort, {} as never),
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(DockerEngine, docker.engine)
            )
        )
        const failures = results.filter((result) => result._tag === 'Failure')
        expect(failures).toHaveLength(1)
        expect(failures[0]?._tag).toBe('Failure')
        if (failures[0]?._tag === 'Failure') {
            expect(failures[0].failure).toBeInstanceOf(RuntimeConflict)
        }
    })

    it('does not restart members while the managed database is stopped', async () => {
        const state = memory({
            database: { ...DATABASE, status: 'stopped' },
            set: replicaSet(),
            members: [
                primary({ status: 'stopped' }),
                standby({ status: 'stopped' }),
            ],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        await runService(ha, store, docker, (provided) =>
            provided.reconcile(DATABASE_ID)
        )
        expect(docker.reconciled).toEqual([])
        expect(state.set?.primaryMemberId).toBe(PRIMARY_ID)
    })

    it('requires confirm: true for a manual failover', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const result = await runService(ha, store, docker, (provided) =>
            provided.failover(DATABASE_ID, { confirm: false }, 'operator-1')
        ).catch((error: unknown) => error)
        expect(result).toBeInstanceOf(RuntimeHaUnsupported)
        expect((result as RuntimeHaUnsupported).code).toBe(
            'confirmation_required'
        )
        expect(docker.reconciled).toEqual([])
    })

    it('refuses promotion while another member holds an unexpired lease', async () => {
        const state = memory({
            set: replicaSet({
                autoFailover: true,
                leaseOwnerMemberId: PRIMARY_ID,
                leaseExpiresAt: new Date(NOW.getTime() + 20_000),
            }),
            members: [
                primary({
                    status: 'failed',
                    lastSeenAt: new Date(NOW.getTime() - 10 * 60_000),
                }),
                standby(),
            ],
        })
        const store = fakeStore(state)
        // The old primary is down, but its lease is still unexpired. An
        // automatic failover must wait rather than steal it.
        const docker = fakeDocker({
            tasks: (serviceName) =>
                serviceName === SERVICE
                    ? []
                    : [
                          {
                              Status: {
                                  State: 'running',
                                  ContainerStatus: {
                                      ContainerID: 'standby-container',
                                  },
                              },
                              DesiredState: 'running',
                          },
                      ],
            respectScale: false,
        })
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.reconcile(DATABASE_ID)
        )
        expect(status.status).toBe('degraded')
        expect(
            docker.execCalls.some((call) => call.sql.includes('pg_promote'))
        ).toBe(false)
        expect(
            state.events.some((event) => event.kind === 'lease_refused')
        ).toBe(true)
    })

    it('promotes the most advanced standby, fences the old primary and audits it', async () => {
        const state = memory({
            set: replicaSet({
                leaseOwnerMemberId: null,
                leaseEpoch: 0,
                leaseExpiresAt: null,
            }),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const result = await runService(ha, store, docker, (provided) =>
            provided.failover(
                DATABASE_ID,
                {
                    confirm: true,
                    reason: `node maintenance ${PASSWORD}`,
                },
                'operator-1'
            )
        )
        expect(result.promoted.id).toBe(STANDBY_ID)
        expect(result.promoted.role).toBe('primary')
        expect(result.previousPrimary?.id).toBe(PRIMARY_ID)
        expect(result.previousPrimary?.status).toBe('fenced')
        expect(result.fencing).toBe('stopped')
        expect(result.verifiedWrites).toBe(true)
        expect(result.leaseEpoch).toBe(1)
        expect(result.timeline).toBe(2)
        expect(result.auditEventId).toBeDefined()
        expect(state.set?.primaryMemberId).toBe(STANDBY_ID)
        expect(state.set?.leaseEpoch).toBe(1)
        expect(state.target).toEqual({
            volumeName: STANDBY_VOLUME,
            primaryServiceName: `${SERVICE}-standby-1`,
        })
        const failoverEvent = state.events.find(
            (event) => event.kind === 'failover'
        )
        expect(failoverEvent?.outcome).toBe('succeeded')
        const failoverMessage = stringField(failoverEvent?.message, '')
        expect(failoverMessage).not.toContain(PASSWORD)
        expect(failoverMessage).toContain('node maintenance')
    })

    it('does not promote when the old primary cannot be fenced', async () => {
        const state = memory({
            set: replicaSet({
                leaseOwnerMemberId: null,
                leaseExpiresAt: null,
            }),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker({
            tasks: (serviceName) =>
                serviceName === SERVICE
                    ? [
                          {
                              Status: {
                                  State: 'running',
                                  ContainerStatus: {
                                      ContainerID: 'primary-container',
                                  },
                              },
                              DesiredState: 'running',
                          },
                      ]
                    : [
                          {
                              Status: {
                                  State: 'running',
                                  ContainerStatus: {
                                      ContainerID: 'standby-container',
                                  },
                              },
                              DesiredState: 'running',
                          },
                      ],
            readOnlyOutput: 't\noff',
            respectScale: false,
        })
        const ha = service()
        const result = await runService(ha, store, docker, (provided) =>
            provided.failover(DATABASE_ID, { confirm: true }, 'operator-1')
        ).catch((error: unknown) => error)
        expect(result).toBeInstanceOf(RuntimeHaRefused)
        expect((result as RuntimeHaRefused).code).toBe('fence_failed')
        expect(
            docker.execCalls.some((call) => call.sql.includes('pg_promote'))
        ).toBe(false)
        expect(state.set?.status).toBe('degraded')
    })

    it('keeps automatic failover off by default', async () => {
        const neverSeen = new Date(NOW.getTime() - 10 * 60 * 1000)
        const state = memory({
            set: replicaSet(),
            members: [
                primary({
                    status: 'failed',
                    lastSeenAt: neverSeen,
                }),
                standby(),
            ],
        })
        const store = fakeStore(state)
        const docker = fakeDocker({
            tasks: (serviceName) =>
                serviceName === SERVICE
                    ? []
                    : [
                          {
                              Status: {
                                  State: 'running',
                                  ContainerStatus: {
                                      ContainerID: 'standby-container',
                                  },
                              },
                              DesiredState: 'running',
                          },
                      ],
        })
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.reconcile(DATABASE_ID)
        )
        expect(status.status).not.toBe('active')
        expect(
            docker.execCalls.some((call) => call.sql.includes('pg_promote'))
        ).toBe(false)
    })

    it('fails over automatically only after the operator enables it', async () => {
        const state = memory({
            set: replicaSet({
                autoFailover: true,
                leaseOwnerMemberId: null,
                leaseEpoch: 0,
                leaseExpiresAt: null,
            }),
            members: [
                primary({
                    status: 'failed',
                    lastSeenAt: new Date(NOW.getTime() - 10 * 60_000),
                }),
                standby(),
            ],
        })
        const store = fakeStore(state)
        const docker = fakeDocker({
            tasks: (serviceName) =>
                serviceName === SERVICE
                    ? []
                    : [
                          {
                              Status: {
                                  State: 'running',
                                  ContainerStatus: {
                                      ContainerID: 'standby-container',
                                  },
                              },
                              DesiredState: 'running',
                          },
                      ],
            respectScale: false,
        })
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.reconcile(DATABASE_ID)
        )
        // The promoted standby is the only member left; the set is degraded
        // until the next reconcile re-clones a replacement standby.
        expect(status.status).toBe('degraded')
        expect(status.primary?.id).toBe(STANDBY_ID)
        expect(state.set?.lastFailoverAt).not.toBeNull()
        expect(
            docker.execCalls.some((call) => call.sql.includes('pg_promote'))
        ).toBe(true)
    })

    it('stops standbys and releases the lease on disable, keeping volumes', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.disable(DATABASE_ID)
        )
        expect(status.status).toBe('disabled')
        expect(status.enabled).toBe(false)
        expect(state.set?.status).toBe('disabled')
        expect(state.set?.leaseOwnerMemberId).toBeNull()
        expect(docker.scaled.filter((entry) => entry.replicas === 0)).toEqual([
            { name: `${SERVICE}-standby-1`, replicas: 0 },
        ])
        expect(
            state.members.find((member) => member.id === STANDBY_ID)?.status
        ).toBe('stopped')
        // Disabling must not delete the standby's volume or its member row.
        expect(
            state.members.find((member) => member.id === STANDBY_ID)?.volumeName
        ).toBe(STANDBY_VOLUME)

        const reenabled = await runService(ha, store, docker, (provided) =>
            provided.enable(DATABASE_ID, {
                standbyCount: 1,
                autoFailover: false,
            })
        )
        expect(reenabled.status).toBe('active')
        expect(reenabled.standbys[0]?.status).toBe('streaming')
    })

    it('reports a failed clone as degraded without throwing the enable', async () => {
        const state = memory()
        const store = fakeStore(state)
        const docker = fakeDocker({
            cloneExitCode: 1,
            cloneOutput: `pg_basebackup failed PGPASSWORD=${PASSWORD}`,
            standbyNames: [],
        })
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.enable(DATABASE_ID, {
                standbyCount: 1,
                autoFailover: false,
            })
        )
        expect(status.enabled).toBe(true)
        expect(status.status).toBe('degraded')
        expect(status.lastError).toContain('could not be cloned')
        expect(status.lastError).not.toContain(PASSWORD)
        expect(
            state.members.find((member) => member.role === 'standby')?.status
        ).toBe('failed')
    })

    it('updates autoFailover policy and persists an audit event without resizing', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.update(DATABASE_ID, { autoFailover: true }, 'operator-1')
        )
        expect(state.set?.autoFailover).toBe(true)
        expect(state.set?.standbyCount).toBe(1)
        expect(status.autoFailover).toBe(true)
        expect(
            state.events.some(
                (event) =>
                    event.kind === 'update' &&
                    event.outcome === 'succeeded' &&
                    event.actor === 'operator-1'
            )
        ).toBe(true)
        expect(docker.reconciled).toEqual([])
    })

    it('refuses an HA resize the cluster cannot place with typed not_enough_nodes', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker({
            nodes: [
                {
                    ID: 'node-a',
                    Status: { State: 'ready' },
                    Spec: { Availability: 'active' },
                },
                {
                    ID: 'node-b',
                    Status: { State: 'ready' },
                    Spec: { Availability: 'active' },
                },
            ],
        })
        const ha = service()
        const error = await runService(ha, store, docker, (provided) =>
            Effect.flip(provided.update(DATABASE_ID, { standbyCount: 2 }))
        )
        expect(error).toBeInstanceOf(RuntimeHaUnsupported)
        expect((error as RuntimeHaUnsupported).code).toBe('not_enough_nodes')
        expect(state.set?.standbyCount).toBe(1)
        expect(docker.reconciled).toEqual([])
    })

    it('reconciles a real standby added when resizing the topology', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker({
            nodes: [
                {
                    ID: 'node-a',
                    Status: { State: 'ready' },
                    Spec: { Availability: 'active' },
                },
                {
                    ID: 'node-b',
                    Status: { State: 'ready' },
                    Spec: { Availability: 'active' },
                },
                {
                    ID: 'node-c',
                    Status: { State: 'ready' },
                    Spec: { Availability: 'active' },
                },
            ],
            standbyNames: [`${SERVICE}-standby-1`, `${SERVICE}-standby-2`],
        })
        const ha = service()
        const status = await runService(ha, store, docker, (provided) =>
            provided.update(DATABASE_ID, { standbyCount: 2 }, 'operator-1')
        )
        expect(state.set?.standbyCount).toBe(2)
        expect(
            state.members.filter((member) => member.role === 'standby')
        ).toHaveLength(2)
        expect(
            docker.reconciled.some((spec) => spec.name.endsWith('-standby-2'))
        ).toBe(true)
        expect(status.standbyCount).toBe(2)
    })

    it('refuses an HA update for a non-Postgres engine with typed engine_unsupported', async () => {
        const state = memory({
            database: { ...DATABASE, engine: 'mysql' },
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const error = await runService(ha, store, docker, (provided) =>
            Effect.flip(provided.update(DATABASE_ID, { autoFailover: true }))
        )
        expect(error).toBeInstanceOf(RuntimeHaUnsupported)
        expect((error as RuntimeHaUnsupported).code).toBe('engine_unsupported')
        expect((error as RuntimeHaUnsupported).reason).toContain('mysql')
    })

    it('refuses an empty HA update body', async () => {
        const state = memory({
            set: replicaSet(),
            members: [primary(), standby()],
        })
        const store = fakeStore(state)
        const docker = fakeDocker()
        const ha = service()
        const error = await runService(ha, store, docker, (provided) =>
            Effect.flip(provided.update(DATABASE_ID, {}))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
    })
})
