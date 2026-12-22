import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    SAFE_FAULT_RUNBOOK_PATH,
    type SafeFaultDrillCreateInput,
} from '@deployer/fleet-contracts/modules/game-day-drills/schemas'
import type {
    FleetSafeFaultAuditEventRow,
    FleetSafeFaultDrillRow,
    FleetSafeFaultInjectionRow,
    FleetSafeFaultTimelineRow,
    NewFleetSafeFaultAuditEventRow,
    NewFleetSafeFaultDrillRow,
    NewFleetSafeFaultInjectionRow,
    NewFleetSafeFaultTimelineRow,
} from '@deployer/schema/global/fleet/game-day-drills'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetDb } from '../../core/database/fleet-db'
import { FleetInvalid, FleetNotFound } from '../../core/fleet.errors'

import {
    SafeFaultDrillConflictError,
    SafeFaultDrillRefusedError,
    SafeFaultPortUnavailableError,
} from './game-day-drills.errors'
import {
    DrillClockPort,
    DrillFactsPort,
    FaultApiDoorPort,
    FaultPgTaskPort,
    FaultReplicaPort,
    FaultWireguardPort,
    type DrillClockPortShape,
    type DrillFactsPortShape,
    type FaultApiDoorPortShape,
    type FaultPgTaskPortShape,
    type FaultReplicaPortShape,
    type FaultWireguardPortShape,
} from './game-day-drills.ports'
import {
    SafeFaultDrillsRepository,
    type SafeFaultDrillListFilter,
    type SafeFaultDrillsRepositoryShape,
    type UpdateSafeFaultDrillInput,
    type UpdateSafeFaultInjectionInput,
} from './game-day-drills.repository'
import type {
    SafeFaultAbortAvailabilityFact,
    SafeFaultBackupFreshnessFact,
    SafeFaultBlastRadiusFact,
    SafeFaultClusterNodesFact,
} from './game-day-drills.rules'
import { SafeFaultDrillsService } from './game-day-drills.service'

const service = new SafeFaultDrillsService.live()

let idSequence = 0
function nextId(prefix: string): string {
    idSequence += 1
    return `${prefix}-${String(idSequence).padStart(12, '0')}`
}

class FakeFaultReplicaPort implements FaultReplicaPortShape {
    stopCalls: Record<string, unknown>[] = []
    restoreCalls: Record<string, unknown>[] = []
    onStop?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined
    onRestore?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined

    constructor(private readonly events: string[]) {}

    stopReplica(
        target: Record<string, unknown>
    ): ReturnType<FaultReplicaPortShape['stopReplica']> {
        this.stopCalls.push(target)
        this.events.push('stop_replica')
        return this.onStop?.(target) ?? Effect.void
    }

    restoreReplica(
        target: Record<string, unknown>
    ): ReturnType<FaultReplicaPortShape['restoreReplica']> {
        this.restoreCalls.push(target)
        this.events.push('restore_replica')
        return this.onRestore?.(target) ?? Effect.void
    }
}

class FakeFaultPgTaskPort implements FaultPgTaskPortShape {
    killCalls: Record<string, unknown>[] = []
    verifyCalls: Record<string, unknown>[] = []
    onKill?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined
    onVerify?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined

    constructor(private readonly events: string[]) {}

    killPgTask(
        target: Record<string, unknown>
    ): ReturnType<FaultPgTaskPortShape['killPgTask']> {
        this.killCalls.push(target)
        this.events.push('kill_pg_task')
        return this.onKill?.(target) ?? Effect.void
    }

    verifyPgTaskRecovered(
        target: Record<string, unknown>
    ): ReturnType<FaultPgTaskPortShape['verifyPgTaskRecovered']> {
        this.verifyCalls.push(target)
        this.events.push('verify_pg_task_recovered')
        return this.onVerify?.(target) ?? Effect.void
    }
}

class FakeFaultWireguardPort implements FaultWireguardPortShape {
    dropCalls: Record<string, unknown>[] = []
    restoreCalls: Record<string, unknown>[] = []
    onDrop?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined
    onRestore?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined

    constructor(private readonly events: string[]) {}

    dropPeer(
        target: Record<string, unknown>
    ): ReturnType<FaultWireguardPortShape['dropPeer']> {
        this.dropCalls.push(target)
        this.events.push('drop_wireguard')
        return this.onDrop?.(target) ?? Effect.void
    }

    restorePeer(
        target: Record<string, unknown>
    ): ReturnType<FaultWireguardPortShape['restorePeer']> {
        this.restoreCalls.push(target)
        this.events.push('restore_wireguard')
        return this.onRestore?.(target) ?? Effect.void
    }
}

class FakeFaultApiDoorPort implements FaultApiDoorPortShape {
    blockCalls: Record<string, unknown>[] = []
    unblockCalls: Record<string, unknown>[] = []
    onBlock?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined
    onUnblock?: (
        target: Record<string, unknown>
    ) => Effect.Effect<void, SafeFaultPortUnavailableError> | undefined

    constructor(private readonly events: string[]) {}

    blockDoor(
        target: Record<string, unknown>
    ): ReturnType<FaultApiDoorPortShape['blockDoor']> {
        this.blockCalls.push(target)
        this.events.push('block_api_door')
        return this.onBlock?.(target) ?? Effect.void
    }

    unblockDoor(
        target: Record<string, unknown>
    ): ReturnType<FaultApiDoorPortShape['unblockDoor']> {
        this.unblockCalls.push(target)
        this.events.push('unblock_api_door')
        return this.onUnblock?.(target) ?? Effect.void
    }
}

type FakePorts = {
    readonly events: string[]
    readonly replica: FakeFaultReplicaPort
    readonly pgTask: FakeFaultPgTaskPort
    readonly wireguard: FakeFaultWireguardPort
    readonly apiDoor: FakeFaultApiDoorPort
}

function makeFakePorts(): FakePorts {
    const events: string[] = []
    return {
        events,
        replica: new FakeFaultReplicaPort(events),
        pgTask: new FakeFaultPgTaskPort(events),
        wireguard: new FakeFaultWireguardPort(events),
        apiDoor: new FakeFaultApiDoorPort(events),
    }
}

type FakeFactsOptions = {
    readonly nodes?: SafeFaultClusterNodesFact
    readonly backup?: SafeFaultBackupFreshnessFact
    readonly blast?: SafeFaultBlastRadiusFact
    readonly abortAvailability?: () => Effect.Effect<SafeFaultAbortAvailabilityFact>
}

class FakeFactsPort implements DrillFactsPortShape {
    nodes: SafeFaultClusterNodesFact
    backup: SafeFaultBackupFreshnessFact
    blast: SafeFaultBlastRadiusFact
    private readonly abortFn:
        (() => Effect.Effect<SafeFaultAbortAvailabilityFact>) | undefined
    clusterCalls = 0
    backupCalls: { readonly maxAgeMs: number }[] = []
    blastCalls: { readonly plan: readonly unknown[] }[] = []

    constructor(options: FakeFactsOptions = {}) {
        this.nodes = options.nodes ?? {
            available: true,
            activeNodes: 3,
            managerNodes: 1,
        }
        this.backup = options.backup ?? {
            available: true,
            latestCompletedAt: '2026-12-16T09:00:00.000Z',
            ageMs: 60_000,
        }
        this.blast = options.blast ?? {
            available: true,
            affectedTargets: 1,
            affectedServices: 1,
        }
        this.abortFn = options.abortAvailability
    }

    clusterNodes(): ReturnType<DrillFactsPortShape['clusterNodes']> {
        this.clusterCalls += 1
        return Effect.succeed(this.nodes)
    }

    backupFreshness(input: {
        readonly maxAgeMs: number
    }): ReturnType<DrillFactsPortShape['backupFreshness']> {
        this.backupCalls.push(input)
        return Effect.succeed(this.backup)
    }

    blastRadius(input: {
        readonly plan: readonly unknown[]
    }): ReturnType<DrillFactsPortShape['blastRadius']> {
        this.blastCalls.push(input)
        return Effect.succeed(this.blast)
    }

    abortAvailability(): ReturnType<
        NonNullable<DrillFactsPortShape['abortAvailability']>
    > {
        return this.abortFn === undefined
            ? Effect.succeed({
                  available: true,
              } satisfies SafeFaultAbortAvailabilityFact)
            : this.abortFn()
    }
}

class FakeClock implements DrillClockPortShape {
    current: number
    onWait?: () => Promise<void>
    waitCalls: number[] = []

    constructor(start = Date.parse('2026-12-16T10:00:00.000Z')) {
        this.current = start
    }

    now(): ReturnType<DrillClockPortShape['now']> {
        const value = new Date(this.current)
        this.current += 1000
        return value
    }

    wait(ms: number): ReturnType<DrillClockPortShape['wait']> {
        this.waitCalls.push(ms)
        const clock = this
        return Effect.gen(function* () {
            if (clock.onWait !== undefined) {
                yield* Effect.promise(clock.onWait)
            }
            clock.current += ms
        })
    }
}

class InMemorySafeFaultRepository implements SafeFaultDrillsRepositoryShape {
    drills = new Map<string, FleetSafeFaultDrillRow>()
    injections = new Map<string, FleetSafeFaultInjectionRow[]>()
    timeline = new Map<string, FleetSafeFaultTimelineRow[]>()
    audits: FleetSafeFaultAuditEventRow[] = []

    insertDrill(
        values: NewFleetSafeFaultDrillRow
    ): ReturnType<SafeFaultDrillsRepositoryShape['insertDrill']> {
        const now = new Date()
        const row: FleetSafeFaultDrillRow = {
            id: values.id ?? nextId('drill'),
            organizationId: values.organizationId,
            scenario: values.scenario,
            status: values.status ?? 'planned',
            blastCap: values.blastCap,
            observationMs: values.observationMs,
            maxBackupAgeMs: values.maxBackupAgeMs,
            faultPlan: values.faultPlan ?? [],
            preconditions: values.preconditions ?? {},
            abortRequestedAt: values.abortRequestedAt ?? null,
            startedAt: values.startedAt ?? null,
            finishedAt: values.finishedAt ?? null,
            metrics: values.metrics ?? null,
            rtoReport: values.rtoReport ?? null,
            refusalCode: values.refusalCode ?? null,
            refusalDependency: values.refusalDependency ?? null,
            refusalManualPath: values.refusalManualPath ?? null,
            refusalReason: values.refusalReason ?? null,
            failureCode: values.failureCode ?? null,
            failureReason: values.failureReason ?? null,
            rowVersion: values.rowVersion ?? 1,
            createdBy: values.createdBy,
            updatedBy: values.updatedBy,
            createdAt: values.createdAt ?? now,
            updatedAt: values.updatedAt ?? now,
        }
        this.drills.set(row.id, row)
        return Effect.succeed(row)
    }

    findDrill(
        organizationId: string,
        id: string
    ): ReturnType<SafeFaultDrillsRepositoryShape['findDrill']> {
        const row = this.drills.get(id)
        return Effect.succeed(
            row?.organizationId === organizationId ? row : null
        )
    }

    listDrills(
        filter: SafeFaultDrillListFilter
    ): ReturnType<SafeFaultDrillsRepositoryShape['listDrills']> {
        const rows = [...this.drills.values()]
            .filter((row) => row.organizationId === filter.organizationId)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, filter.limit)
        return Effect.succeed(rows)
    }

    updateDrill(
        input: UpdateSafeFaultDrillInput
    ): ReturnType<SafeFaultDrillsRepositoryShape['updateDrill']> {
        const row = this.drills.get(input.id)
        if (
            row?.organizationId !== input.organizationId ||
            row.rowVersion !== input.expectedRowVersion
        ) {
            return Effect.fail(
                new SafeFaultDrillConflictError({
                    code: 'row_version_conflict',
                    reason: 'The safe-fault game day drill changed concurrently; reload and retry.',
                })
            )
        }
        const updated: FleetSafeFaultDrillRow = {
            ...row,
            ...(input.patch as Partial<FleetSafeFaultDrillRow>),
            rowVersion: input.expectedRowVersion + 1,
        }
        this.drills.set(row.id, updated)
        return Effect.succeed(updated)
    }

    insertInjections(
        values: readonly NewFleetSafeFaultInjectionRow[]
    ): ReturnType<SafeFaultDrillsRepositoryShape['insertInjections']> {
        const created = values.map((value) => {
            const row: FleetSafeFaultInjectionRow = {
                id: value.id ?? nextId('fault'),
                drillId: value.drillId,
                sequence: value.sequence,
                faultKind: value.faultKind,
                target: value.target ?? {},
                status: value.status ?? 'planned',
                injectedAt: value.injectedAt ?? null,
                revertedAt: value.revertedAt ?? null,
                detail: value.detail ?? null,
            }
            const list = this.injections.get(row.drillId) ?? []
            list.push(row)
            this.injections.set(row.drillId, list)
            return row
        })
        return Effect.succeed(created)
    }

    listInjections(
        drillId: string
    ): ReturnType<SafeFaultDrillsRepositoryShape['listInjections']> {
        const rows = [...(this.injections.get(drillId) ?? [])].sort(
            (a, b) => a.sequence - b.sequence
        )
        return Effect.succeed(rows)
    }

    updateInjection(
        input: UpdateSafeFaultInjectionInput
    ): ReturnType<SafeFaultDrillsRepositoryShape['updateInjection']> {
        const list = this.injections.get(input.drillId) ?? []
        const index = list.findIndex((row) => row.id === input.id)
        const existing = list[index]
        if (existing === undefined) return Effect.succeed(null)
        const updated: FleetSafeFaultInjectionRow = {
            ...existing,
            ...(input.patch as Partial<FleetSafeFaultInjectionRow>),
        }
        list[index] = updated
        this.injections.set(input.drillId, list)
        return Effect.succeed(updated)
    }

    appendTimeline(
        values: NewFleetSafeFaultTimelineRow
    ): ReturnType<SafeFaultDrillsRepositoryShape['appendTimeline']> {
        const row: FleetSafeFaultTimelineRow = {
            id: values.id ?? nextId('event'),
            drillId: values.drillId,
            sequence: values.sequence,
            at: values.at,
            kind: values.kind,
            faultId: values.faultId ?? null,
            detail: values.detail ?? null,
        }
        const list = this.timeline.get(row.drillId) ?? []
        if (list.some((event) => event.sequence === row.sequence)) {
            throw new Error(
                `duplicate timeline sequence ${String(row.sequence)}`
            )
        }
        list.push(row)
        this.timeline.set(row.drillId, list)
        return Effect.succeed(row)
    }

    listTimeline(
        drillId: string
    ): ReturnType<SafeFaultDrillsRepositoryShape['listTimeline']> {
        const rows = [...(this.timeline.get(drillId) ?? [])].sort(
            (a, b) => a.sequence - b.sequence
        )
        return Effect.succeed(rows)
    }

    appendAudit(
        values: NewFleetSafeFaultAuditEventRow
    ): ReturnType<SafeFaultDrillsRepositoryShape['appendAudit']> {
        const row: FleetSafeFaultAuditEventRow = {
            id: values.id ?? nextId('audit'),
            organizationId: values.organizationId,
            drillId: values.drillId ?? null,
            actorId: values.actorId,
            action: values.action,
            detail: values.detail ?? {},
            createdAt: values.createdAt ?? new Date(),
        }
        this.audits.push(row)
        return Effect.succeed(row)
    }
}

type Env = {
    readonly repo: InMemorySafeFaultRepository
    readonly ports: FakePorts
    readonly facts: FakeFactsPort
    readonly clock: FakeClock
    readonly org: string
    readonly actorId: string
}

function makeEnv(
    over: Partial<{
        repo: InMemorySafeFaultRepository
        ports: FakePorts
        facts: FakeFactsPort
        clock: FakeClock
        org: string
        actorId: string
    }> = {}
): Env {
    return {
        repo: over.repo ?? new InMemorySafeFaultRepository(),
        ports: over.ports ?? makeFakePorts(),
        facts: over.facts ?? new FakeFactsPort(),
        clock: over.clock ?? new FakeClock(),
        org: over.org ?? 'org-a',
        actorId: over.actorId ?? 'actor-a',
    }
}

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    env: Env,
    over: { readonly org?: string; readonly actorId?: string } = {}
): Promise<A> {
    const wrapped = effect.pipe(
        Effect.provideService(SafeFaultDrillsRepository, env.repo as never),
        Effect.provideService(FaultReplicaPort, env.ports.replica as never),
        Effect.provideService(FaultPgTaskPort, env.ports.pgTask as never),
        Effect.provideService(FaultWireguardPort, env.ports.wireguard as never),
        Effect.provideService(FaultApiDoorPort, env.ports.apiDoor as never),
        Effect.provideService(DrillFactsPort, env.facts as never),
        Effect.provideService(DrillClockPort, env.clock as never),
        Effect.provideService(
            CurrentActor,
            Actor.user(over.actorId ?? env.actorId, 'operator', 'session-1')
        ),
        Effect.provideService(FleetDb, {} as never),
        Effect.provideService(DatabasePort, {} as never)
    )
    return runWithTenant(over.org ?? env.org, () =>
        Effect.runPromise(wrapped as never)
    )
}

async function catchError<A>(promise: Promise<A>): Promise<unknown> {
    try {
        await promise
        return null
    } catch (error) {
        return error
    }
}

const DEFAULT_FAULTS: SafeFaultDrillCreateInput['faults'] = [
    { kind: 'stop_replica', target: { service: 'api', replica: 'api.1' } },
    { kind: 'kill_pg_task', target: { pid: 42 } },
]

function makeCreateInput(
    over: Partial<SafeFaultDrillCreateInput> = {}
): SafeFaultDrillCreateInput {
    return {
        scenario: 'Kill one api replica and observe recovery',
        blastCap: 2,
        observationMs: 5_000,
        maxBackupAgeMs: 86_400_000,
        faults: DEFAULT_FAULTS,
        ...over,
    }
}

describe('safe-fault game day drills happy path', () => {
    it('creates, injects, observes, reverts in reverse order and persists the completed report', async () => {
        const env = makeEnv()
        const created = await run(service.create(makeCreateInput()), env)
        expect(created).toMatchObject({
            scenario: 'Kill one api replica and observe recovery',
            status: 'planned',
            blastCap: 2,
            observationMs: 5_000,
            maxBackupAgeMs: 86_400_000,
            createdBy: 'actor-a',
            updatedBy: 'actor-a',
            metrics: null,
            rtoReport: null,
        })
        expect(created.faults.map((fault) => fault.status)).toEqual([
            'planned',
            'planned',
        ])
        expect(created.timeline).toEqual([])
        expect(env.repo.drills.get(created.id)?.organizationId).toBe('org-a')
        expect(env.repo.audits.map((audit) => audit.action)).toContain(
            'drill.created'
        )

        const started = await run(service.start({ drillId: created.id }), env, {
            actorId: 'actor-b',
        })
        expect(started.status).toBe('completed')
        expect(started.startedAt).not.toBeNull()
        expect(started.finishedAt).not.toBeNull()
        expect(started.metrics).toMatchObject({
            injectionMs: expect.any(Number),
            observationMs: expect.any(Number),
            recoveryMs: expect.any(Number),
            rtoMs: expect.any(Number),
        })
        expect(started.faults.map((fault) => fault.status)).toEqual([
            'reverted',
            'reverted',
        ])
        expect(
            started.faults.every(
                (fault) =>
                    fault.injectedAt !== null && fault.revertedAt !== null
            )
        ).toBe(true)
        expect(env.ports.events).toEqual([
            'stop_replica',
            'kill_pg_task',
            'verify_pg_task_recovered',
            'restore_replica',
        ])
        expect(env.clock.waitCalls).toEqual([5_000])
        expect(started.timeline.map((event) => event.kind)).toEqual([
            'precondition_passed',
            'injection_started',
            'fault_injected',
            'fault_injected',
            'observation_started',
            'observation_completed',
            'reclaim_started',
            'fault_reverted',
            'fault_reverted',
            'completed',
        ])
        expect(
            new Set(started.timeline.map((event) => event.sequence)).size
        ).toBe(started.timeline.length)

        const row = env.repo.drills.get(created.id)
        expect(row).toMatchObject({
            organizationId: 'org-a',
            createdBy: 'actor-a',
            updatedBy: 'actor-b',
            status: 'completed',
        })
        expect(env.repo.audits.map((audit) => audit.action)).toEqual(
            expect.arrayContaining([
                'drill.created',
                'drill.started',
                'drill.observing',
                'drill.completed',
            ])
        )
        expect(
            env.repo.audits.find((audit) => audit.action === 'drill.completed')
                ?.actorId
        ).toBe('actor-b')
        expect(
            env.repo.audits.every((audit) => audit.organizationId === 'org-a')
        ).toBe(true)

        const fetched = await run(service.get(created.id), env)
        expect(fetched.id).toBe(created.id)
        expect(fetched.timeline).toHaveLength(started.timeline.length)

        const report = await run(service.report(created.id), env)
        expect(report).toMatchObject({
            drillId: created.id,
            scenario: created.scenario,
            outcome: 'completed',
        })
        expect(report.recoveryChecks).toHaveLength(2)
        expect(report.recoveryChecks.every((check) => check.recovered)).toBe(
            true
        )
        expect(report.faults).toHaveLength(2)
        expect(report.timelineEvents).toHaveLength(started.timeline.length)
        expect(report.rtoMs).toBeGreaterThanOrEqual(report.observationMs)
        expect(report.rtoMs).toBeGreaterThan(0)
    })

    it('conflicts when starting a completed drill or aborting a terminal drill', async () => {
        const env = makeEnv()
        const created = await run(service.create(makeCreateInput()), env)
        await run(service.start({ drillId: created.id }), env)

        const startAgain = await catchError(
            run(service.start({ drillId: created.id }), env)
        )
        expect(startAgain).toBeInstanceOf(SafeFaultDrillConflictError)
        expect(startAgain).toMatchObject({
            code: 'drill_not_startable',
            existingStatus: 'completed',
        })

        const abortTerminal = await catchError(
            run(service.abort({ drillId: created.id }), env)
        )
        expect(abortTerminal).toBeInstanceOf(SafeFaultDrillConflictError)
        expect(abortTerminal).toMatchObject({
            code: 'drill_not_abortable',
            existingStatus: 'completed',
        })
    })

    it('rejects an invalid fault plan without persisting a drill', async () => {
        const env = makeEnv()
        const error = await catchError(
            run(
                service.create(
                    makeCreateInput({
                        faults: [
                            {
                                kind: 'stop_replica',
                                target: { replica: 'api.1' },
                            },
                            {
                                kind: 'stop_replica',
                                target: { replica: 'api.1' },
                            },
                        ],
                    })
                ),
                env
            )
        )
        expect(error).toBeInstanceOf(FleetInvalid)
        expect(env.repo.drills.size).toBe(0)
    })
})

describe('safe-fault precondition refusals', () => {
    const refusalCases: readonly {
        readonly name: string
        readonly options: FakeFactsOptions
        readonly code: string
        readonly dependency: string
    }[] = [
        {
            name: 'single active node',
            options: {
                nodes: { available: true, activeNodes: 1, managerNodes: 1 },
            },
            code: 'multi_node_required',
            dependency: 'cluster-membership',
        },
        {
            name: 'backup unavailable',
            options: {
                backup: {
                    available: false,
                    dependency: 'platform-backup',
                    manualPath: SAFE_FAULT_RUNBOOK_PATH,
                    reason: 'No completed backup exists.',
                },
            },
            code: 'fresh_backup_required',
            dependency: 'platform-backup',
        },
        {
            name: 'backup stale',
            options: {
                backup: {
                    available: true,
                    latestCompletedAt: '2026-12-10T00:00:00.000Z',
                    ageMs: 96_000_000,
                },
            },
            code: 'fresh_backup_required',
            dependency: 'platform-backup',
        },
        {
            name: 'blast cap exceeded',
            options: {
                blast: {
                    available: true,
                    affectedTargets: 3,
                    affectedServices: 1,
                },
            },
            code: 'blast_cap_exceeded',
            dependency: 'blast-radius',
        },
        {
            name: 'abort unavailable',
            options: {
                abortAvailability: () =>
                    Effect.succeed({
                        available: false,
                        dependency: 'drill-abort',
                        manualPath: SAFE_FAULT_RUNBOOK_PATH,
                        reason: 'Abort coordinator is unavailable.',
                    }),
            },
            code: 'abort_unavailable',
            dependency: 'drill-abort',
        },
    ]

    for (const refusalCase of refusalCases) {
        it(`persists blocked state and names dependency/manual path on ${refusalCase.name}`, async () => {
            const env = makeEnv({
                facts: new FakeFactsPort(refusalCase.options),
            })
            const created = await run(service.create(makeCreateInput()), env)
            const error = await catchError(
                run(service.start({ drillId: created.id }), env)
            )
            expect(error).toBeInstanceOf(SafeFaultDrillRefusedError)
            expect(error).toMatchObject({
                code: refusalCase.code,
                dependency: refusalCase.dependency,
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
                drillId: created.id,
            })
            const row = env.repo.drills.get(created.id)
            expect(row).toMatchObject({
                status: 'blocked',
                refusalCode: refusalCase.code,
                refusalDependency: refusalCase.dependency,
                refusalManualPath: SAFE_FAULT_RUNBOOK_PATH,
            })
            expect(row?.refusalReason).toBeTruthy()
            expect(row?.finishedAt).not.toBeNull()
            expect(row?.preconditions).not.toEqual({})
            const timeline = env.repo.timeline.get(created.id) ?? []
            expect(timeline.map((event) => event.kind)).toEqual([
                'precondition_refused',
            ])
            expect(
                env.repo.audits.some(
                    (audit) => audit.action === 'drill.blocked'
                )
            ).toBe(true)
            expect(env.ports.events).toEqual([])
            expect(env.clock.waitCalls).toEqual([])
        })
    }
})

describe('safe-fault abort handling', () => {
    it('aborts during observation, reverts injected faults in reverse order and persists an aborted report', async () => {
        const env = makeEnv()
        const created = await run(service.create(makeCreateInput()), env)
        env.clock.onWait = async () => {
            await run(service.abort({ drillId: created.id }), env, {
                actorId: 'actor-c',
            })
        }
        const started = await run(service.start({ drillId: created.id }), env)
        expect(started.status).toBe('aborted')
        expect(started.abortRequestedAt).not.toBeNull()
        expect(started.finishedAt).not.toBeNull()
        expect(env.ports.events).toEqual([
            'stop_replica',
            'kill_pg_task',
            'verify_pg_task_recovered',
            'restore_replica',
        ])
        expect(started.faults.map((fault) => fault.status)).toEqual([
            'reverted',
            'reverted',
        ])
        const kinds = started.timeline.map((event) => event.kind)
        expect(kinds).toEqual(
            expect.arrayContaining([
                'observation_started',
                'abort_requested',
                'fault_reverted',
                'aborted',
            ])
        )
        expect(started.rtoReport).toMatchObject({
            drillId: created.id,
            outcome: 'aborted',
        })
        const report = await run(service.report(created.id), env)
        expect(report.outcome).toBe('aborted')
        expect(report.recoveryChecks.every((check) => check.recovered)).toBe(
            true
        )
        expect(
            env.repo.audits.some(
                (audit) => audit.action === 'drill.abort_requested'
            )
        ).toBe(true)
        expect(
            env.repo.audits.some((audit) => audit.action === 'drill.aborted')
        ).toBe(true)
    })

    it('stops before the next fault when aborted from a fault port callback and reverts the injected one', async () => {
        const env = makeEnv()
        const created = await run(service.create(makeCreateInput()), env)
        env.ports.replica.onStop = () =>
            Effect.promise(async () => {
                await run(service.abort({ drillId: created.id }), env)
            })
        const started = await run(service.start({ drillId: created.id }), env)
        expect(started.status).toBe('aborted')
        expect(env.ports.events).toEqual(['stop_replica', 'restore_replica'])
        expect(
            env.repo.injections.get(created.id)?.map((row) => row.status)
        ).toEqual(['reverted', 'planned'])
        expect(started.rtoReport).toMatchObject({ outcome: 'aborted' })
        expect(env.clock.waitCalls).toEqual([])
    })

    it('marks a planned drill aborted with an aborted report when aborted before start', async () => {
        const env = makeEnv()
        const created = await run(service.create(makeCreateInput()), env)
        const aborted = await run(service.abort({ drillId: created.id }), env)
        expect(aborted).toMatchObject({
            status: 'aborted',
            finishedAt: expect.any(String),
        })
        expect(aborted.timeline.map((event) => event.kind)).toEqual([
            'abort_requested',
            'aborted',
        ])
        expect(aborted.rtoReport).toMatchObject({ outcome: 'aborted' })
        expect(
            aborted.rtoReport?.recoveryChecks.every(
                (check) => check.recovered === false
            )
        ).toBe(true)
        expect(env.ports.events).toEqual([])
        const startAfter = await catchError(
            run(service.start({ drillId: created.id }), env)
        )
        expect(startAfter).toBeInstanceOf(SafeFaultDrillConflictError)
        expect(startAfter).toMatchObject({
            code: 'drill_not_startable',
            existingStatus: 'aborted',
        })
    })
})

describe('safe-fault failure and report readiness', () => {
    it('reverts previously injected faults and persists failed state when injection fails', async () => {
        const env = makeEnv()
        env.ports.pgTask.onKill = () =>
            Effect.fail(
                new SafeFaultPortUnavailableError({
                    dependency: 'postgres-control',
                    manualPath: SAFE_FAULT_RUNBOOK_PATH,
                    reason: 'Postgres control capability is unavailable.',
                })
            )
        const created = await run(service.create(makeCreateInput()), env)
        const error = await catchError(
            run(service.start({ drillId: created.id }), env)
        )
        expect(error).toBeInstanceOf(SafeFaultDrillRefusedError)
        expect(error).toMatchObject({
            code: 'fault_injection_failed',
            dependency: 'postgres-control',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
            drillId: created.id,
        })
        expect(env.ports.events).toEqual([
            'stop_replica',
            'kill_pg_task',
            'restore_replica',
        ])
        const row = env.repo.drills.get(created.id)
        expect(row).toMatchObject({
            status: 'failed',
            failureCode: 'fault_injection_failed',
            rtoReport: null,
            metrics: null,
        })
        expect(row?.failureReason).toContain('Postgres control')
        const injections = env.repo.injections.get(created.id) ?? []
        expect(injections.map((injection) => injection.status)).toEqual([
            'reverted',
            'failed',
        ])
        expect(injections[0]?.revertedAt).not.toBeNull()
        expect(injections[1]?.injectedAt).toBeNull()
        const timeline = env.repo.timeline.get(created.id) ?? []
        expect(timeline.map((event) => event.kind)).toEqual([
            'precondition_passed',
            'injection_started',
            'fault_injected',
            'fault_injection_failed',
            'fault_reverted',
            'failed',
        ])
        expect(
            env.repo.audits.some((audit) => audit.action === 'drill.failed')
        ).toBe(true)
        const reportError = await catchError(
            run(service.report(created.id), env)
        )
        expect(reportError).toBeInstanceOf(SafeFaultDrillRefusedError)
        expect(reportError).toMatchObject({
            code: 'report_not_ready',
            dependency: 'drill-run-not-completed',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
            drillId: created.id,
        })
    })

    it('persists revert_failed honestly and keeps the report not ready when revert/verification fails', async () => {
        const env = makeEnv()
        env.ports.pgTask.onVerify = () =>
            Effect.fail(
                new SafeFaultPortUnavailableError({
                    dependency: 'postgres-control',
                    manualPath: SAFE_FAULT_RUNBOOK_PATH,
                    reason: 'Postgres recovery verification failed.',
                })
            )
        const created = await run(service.create(makeCreateInput()), env)
        const error = await catchError(
            run(service.start({ drillId: created.id }), env)
        )
        expect(error).toBeInstanceOf(SafeFaultDrillRefusedError)
        expect(error).toMatchObject({
            code: 'fault_revert_failed',
            dependency: 'postgres-control',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
            drillId: created.id,
        })
        expect(env.ports.events).toEqual([
            'stop_replica',
            'kill_pg_task',
            'verify_pg_task_recovered',
            'restore_replica',
        ])
        const row = env.repo.drills.get(created.id)
        expect(row).toMatchObject({
            status: 'revert_failed',
            failureCode: 'fault_revert_failed',
            rtoReport: null,
            metrics: null,
        })
        expect(row?.failureReason).toContain('revert')
        const injections = env.repo.injections.get(created.id) ?? []
        expect(injections.map((injection) => injection.status)).toEqual([
            'reverted',
            'revert_failed',
        ])
        const kinds = (env.repo.timeline.get(created.id) ?? []).map(
            (event) => event.kind
        )
        expect(kinds).toEqual(
            expect.arrayContaining([
                'fault_revert_failed',
                'fault_reverted',
                'revert_failed',
            ])
        )
        expect(
            env.repo.audits.some(
                (audit) => audit.action === 'drill.revert_failed'
            )
        ).toBe(true)
        const reportError = await catchError(
            run(service.report(created.id), env)
        )
        expect(reportError).toBeInstanceOf(SafeFaultDrillRefusedError)
        expect(reportError).toMatchObject({
            code: 'report_not_ready',
            dependency: 'drill-run-not-completed',
        })
    })

    it('refuses report with report_not_ready before a run completes', async () => {
        const env = makeEnv()
        const created = await run(service.create(makeCreateInput()), env)
        const error = await catchError(run(service.report(created.id), env))
        expect(error).toBeInstanceOf(SafeFaultDrillRefusedError)
        expect(error).toMatchObject({
            code: 'report_not_ready',
            dependency: 'drill-run-not-completed',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
            drillId: created.id,
        })
    })
})

describe('safe-fault tenant scoping', () => {
    it('denies cross-tenant get/list/abort/report and keeps rows scoped to their tenant', async () => {
        const env = makeEnv({ org: 'org-a' })
        const created = await run(service.create(makeCreateInput()), env)
        const otherOrg = { org: 'org-b' }

        const getError = await catchError(
            run(service.get(created.id), env, otherOrg)
        )
        expect(getError).toBeInstanceOf(FleetNotFound)
        const abortError = await catchError(
            run(service.abort({ drillId: created.id }), env, otherOrg)
        )
        expect(abortError).toBeInstanceOf(FleetNotFound)
        const reportError = await catchError(
            run(service.report(created.id), env, otherOrg)
        )
        expect(reportError).toBeInstanceOf(FleetNotFound)
        const otherList = await run(service.list({}), env, otherOrg)
        expect(otherList).toEqual([])
        const ownList = await run(service.list({}), env)
        expect(ownList.map((drill) => drill.id)).toEqual([created.id])
        expect(env.repo.drills.get(created.id)).toMatchObject({
            organizationId: 'org-a',
            status: 'planned',
        })
        expect(
            env.repo.audits.every((audit) => audit.organizationId === 'org-a')
        ).toBe(true)
    })
})

describe('safe-fault live ports', () => {
    it('live fault ports refuse with typed dependency and manual path', async () => {
        const cases: readonly {
            readonly dependency: string
            readonly effect: Effect.Effect<void, SafeFaultPortUnavailableError>
        }[] = [
            {
                dependency: 'swarm-service-control',
                effect: new FaultReplicaPort.live().stopReplica({}),
            },
            {
                dependency: 'swarm-service-control',
                effect: new FaultReplicaPort.live().restoreReplica({}),
            },
            {
                dependency: 'postgres-control',
                effect: new FaultPgTaskPort.live().killPgTask({}),
            },
            {
                dependency: 'postgres-control',
                effect: new FaultPgTaskPort.live().verifyPgTaskRecovered({}),
            },
            {
                dependency: 'wireguard-control',
                effect: new FaultWireguardPort.live().dropPeer({}),
            },
            {
                dependency: 'wireguard-control',
                effect: new FaultWireguardPort.live().restorePeer({}),
            },
            {
                dependency: 'api-door-control',
                effect: new FaultApiDoorPort.live().blockDoor({}),
            },
            {
                dependency: 'api-door-control',
                effect: new FaultApiDoorPort.live().unblockDoor({}),
            },
        ]
        for (const candidate of cases) {
            const error = await catchError(Effect.runPromise(candidate.effect))
            expect(error).toBeInstanceOf(SafeFaultPortUnavailableError)
            expect(error).toMatchObject({
                dependency: candidate.dependency,
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
                reason: expect.any(String),
            })
        }
    })

    it('live facts port refuses unavailable facts and live clock reads time and waits', async () => {
        const facts = new DrillFactsPort.live()
        const nodes = await Effect.runPromise(facts.clusterNodes() as never)
        expect(nodes).toMatchObject({
            available: false,
            dependency: 'cluster-membership',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
        })
        const backup = await Effect.runPromise(
            facts.backupFreshness({ maxAgeMs: 86_400_000 }) as never
        )
        expect(backup).toMatchObject({
            available: false,
            dependency: 'platform-backup',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
        })
        const blast = await Effect.runPromise(
            facts.blastRadius({ plan: DEFAULT_FAULTS }) as never
        )
        expect(blast).toMatchObject({
            available: false,
            dependency: 'drill-facts',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
        })

        const clock = new DrillClockPort.live()
        expect(clock.now()).toBeInstanceOf(Date)
        await Effect.runPromise(clock.wait(1) as never)
    })

    it('live facts make start refuse honestly as blocked', async () => {
        const env = makeEnv({
            facts: new DrillFactsPort.live() as never,
        })
        const created = await run(service.create(makeCreateInput()), env)
        const error = await catchError(
            run(service.start({ drillId: created.id }), env)
        )
        expect(error).toBeInstanceOf(SafeFaultDrillRefusedError)
        expect(error).toMatchObject({
            code: 'multi_node_required',
            dependency: 'cluster-membership',
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
        })
        expect(env.repo.drills.get(created.id)?.status).toBe('blocked')
    })
})
