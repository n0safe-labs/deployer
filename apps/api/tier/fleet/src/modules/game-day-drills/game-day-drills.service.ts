import { Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type {
    SafeFaultDrill,
    SafeFaultDrillActionInput,
    SafeFaultDrillCatalogueEntry,
    SafeFaultDrillCreateInput,
    SafeFaultDrillFailure,
    SafeFaultDrillInjection,
    SafeFaultDrillKind,
    SafeFaultDrillListQuery,
    SafeFaultDrillMetrics,
    SafeFaultDrillOutcome,
    SafeFaultDrillRefusal,
    SafeFaultDrillReport,
    SafeFaultDrillStatus,
    SafeFaultDrillTimelineEvent,
} from '@deployer/fleet-contracts/modules/game-day-drills/schemas'
import { SAFE_FAULT_RUNBOOK_PATH } from '@deployer/fleet-contracts/modules/game-day-drills/schemas'
import type {
    FleetSafeFaultDrillRow,
    FleetSafeFaultInjectionRow,
    FleetSafeFaultTimelineRow,
    NewFleetSafeFaultDrillRow,
} from '@deployer/schema/global/fleet/game-day-drills'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetDb } from '../../core/database/fleet-db'
import { FleetInvalid, FleetNotFound } from '../../core/fleet.errors'

import {
    SAFE_FAULT_REFUSAL_CODES,
    SafeFaultDrillConflictError,
    SafeFaultDrillRefusedError,
    SafeFaultPortUnavailableError,
    type SafeFaultRefusalCode,
} from './game-day-drills.errors'
import {
    DrillClockPort,
    DrillFactsPort,
    FaultApiDoorPort,
    FaultPgTaskPort,
    FaultReplicaPort,
    FaultWireguardPort,
    type SafeFaultTarget,
} from './game-day-drills.ports'
import { SafeFaultDrillsRepository } from './game-day-drills.repository'
import {
    SAFE_FAULT_CATALOGUE,
    buildRtoReport,
    computeDrillMetrics,
    evaluateDrillPreconditions,
    toSafeFaultInjectionView,
    toSafeFaultTimelineEventView,
    validateFaultPlan,
    type SafeFaultAbortAvailabilityFact,
} from './game-day-drills.rules'

type ServiceEnv =
    | SafeFaultDrillsRepository
    | FaultReplicaPort
    | FaultPgTaskPort
    | FaultWireguardPort
    | FaultApiDoorPort
    | DrillFactsPort
    | DrillClockPort
    | FleetDb
    | DatabasePort
    | CurrentActor

export type SafeFaultDrillsServiceShape = {
    readonly catalogue: () => Effect.Effect<SafeFaultDrillCatalogueEntry[]>
    readonly create: (
        input: SafeFaultDrillCreateInput
    ) => Effect.Effect<
        SafeFaultDrill,
        StorageFailure | FleetInvalid,
        ServiceEnv
    >
    readonly start: (
        input: SafeFaultDrillActionInput
    ) => Effect.Effect<
        SafeFaultDrill,
        | StorageFailure
        | SafeFaultDrillConflictError
        | SafeFaultDrillRefusedError
        | FleetNotFound,
        ServiceEnv
    >
    readonly abort: (
        input: SafeFaultDrillActionInput
    ) => Effect.Effect<
        SafeFaultDrill,
        StorageFailure | SafeFaultDrillConflictError | FleetNotFound,
        ServiceEnv
    >
    readonly get: (
        drillId: string
    ) => Effect.Effect<
        SafeFaultDrill,
        StorageFailure | FleetNotFound,
        ServiceEnv
    >
    readonly list: (
        query: SafeFaultDrillListQuery
    ) => Effect.Effect<SafeFaultDrill[], StorageFailure, ServiceEnv>
    readonly report: (
        drillId: string
    ) => Effect.Effect<
        SafeFaultDrillReport,
        StorageFailure | SafeFaultDrillRefusedError | FleetNotFound,
        ServiceEnv
    >
}

type PortRefusal = {
    readonly code: SafeFaultRefusalCode
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}

type RevertFailure = {
    readonly row: FleetSafeFaultInjectionRow
    readonly error: unknown
}

type RevertOutcome = {
    readonly reverted: FleetSafeFaultInjectionRow[]
    readonly failures: RevertFailure[]
}

const TERMINAL_STATUSES: readonly SafeFaultDrillStatus[] = [
    'completed',
    'aborted',
    'failed',
    'revert_failed',
    'blocked',
]

function iso(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function clampLimit(
    value: number | undefined,
    fallback = 50,
    max = 200
): number {
    if (value === undefined || !Number.isInteger(value)) return fallback
    return Math.min(max, Math.max(1, value))
}

function refusalFromUnknown(
    error: unknown,
    fallback: {
        readonly code: SafeFaultRefusalCode
        readonly dependency: string
        readonly reason: string
    }
): PortRefusal {
    if (error instanceof SafeFaultPortUnavailableError) {
        return {
            code: fallback.code,
            dependency: error.dependency,
            reason: error.reason,
            manualPath: error.manualPath,
        }
    }
    if (error !== null && typeof error === 'object') {
        const record = error as Record<string, unknown>
        const dependency =
            typeof record.dependency === 'string' && record.dependency !== ''
                ? record.dependency
                : fallback.dependency
        const manualPath =
            typeof record.manualPath === 'string' && record.manualPath !== ''
                ? record.manualPath
                : SAFE_FAULT_RUNBOOK_PATH
        const reason =
            typeof record.reason === 'string' && record.reason !== ''
                ? record.reason
                : typeof record.publicMessage === 'function'
                  ? (() => {
                        const message = (
                            record.publicMessage as () => unknown
                        )()
                        return typeof message === 'string' && message !== ''
                            ? message
                            : fallback.reason
                    })()
                  : typeof record.message === 'string' && record.message !== ''
                    ? record.message
                    : fallback.reason
        return { code: fallback.code, dependency, reason, manualPath }
    }
    return { ...fallback, manualPath: SAFE_FAULT_RUNBOOK_PATH }
}

function refusalViewOf(
    row: FleetSafeFaultDrillRow
): SafeFaultDrillRefusal | null {
    if (row.refusalCode === null) return null
    return {
        code: row.refusalCode,
        dependency: row.refusalDependency ?? 'safe-fault-drills',
        reason:
            row.refusalReason ?? 'The safe-fault game day drill was refused.',
        manualPath: row.refusalManualPath ?? SAFE_FAULT_RUNBOOK_PATH,
    }
}

function failureViewOf(
    row: FleetSafeFaultDrillRow
): SafeFaultDrillFailure | null {
    if (row.failureCode === null) return null
    return {
        code: row.failureCode,
        reason: row.failureReason ?? 'The safe-fault game day drill failed.',
    }
}

function metricsOf(row: FleetSafeFaultDrillRow): SafeFaultDrillMetrics | null {
    if (row.metrics === null) return null
    return row.metrics as unknown as SafeFaultDrillMetrics
}

function reportOf(row: FleetSafeFaultDrillRow): SafeFaultDrillReport | null {
    if (row.rtoReport === null) return null
    return row.rtoReport as unknown as SafeFaultDrillReport
}

function toInjectionView(
    row: FleetSafeFaultInjectionRow
): SafeFaultDrillInjection {
    return toSafeFaultInjectionView({
        id: row.id,
        sequence: row.sequence,
        faultKind: row.faultKind,
        target: row.target,
        status: row.status,
        injectedAt: row.injectedAt,
        revertedAt: row.revertedAt,
        detail: row.detail,
    })
}

function toTimelineView(
    row: FleetSafeFaultTimelineRow
): SafeFaultDrillTimelineEvent {
    return toSafeFaultTimelineEventView({
        id: row.id,
        sequence: row.sequence,
        at: row.at,
        kind: row.kind,
        faultId: row.faultId,
        detail: row.detail,
    })
}

function toDrillView(
    row: FleetSafeFaultDrillRow,
    injections: readonly FleetSafeFaultInjectionRow[],
    timeline: readonly FleetSafeFaultTimelineRow[]
): SafeFaultDrill {
    return {
        id: row.id,
        scenario: row.scenario,
        status: row.status,
        blastCap: row.blastCap,
        observationMs: row.observationMs,
        maxBackupAgeMs: row.maxBackupAgeMs,
        faultPlan: row.faultPlan.map((item) => ({
            kind: item.kind,
            target: item.target,
        })),
        preconditions: row.preconditions,
        abortRequestedAt: iso(row.abortRequestedAt),
        startedAt: iso(row.startedAt),
        finishedAt: iso(row.finishedAt),
        metrics: metricsOf(row),
        rtoReport: reportOf(row),
        refusal: refusalViewOf(row),
        failure: failureViewOf(row),
        rowVersion: row.rowVersion,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        faults: injections.map(toInjectionView),
        timeline: timeline.map(toTimelineView),
    }
}

/**
 * Safe-fault Game Day drill orchestration: validate -> check preconditions ->
 * inject faults sequentially -> observe -> revert/verify in reverse -> persist
 * report/audit. Tenant scope and actor come from the request context, never
 * from the input. Refusals and failures are persisted truthfully before the
 * typed error is raised.
 */
class SafeFaultDrillsServiceImpl implements SafeFaultDrillsServiceShape {
    private principal(): Effect.Effect<
        { readonly actorId: string; readonly organizationId: string },
        never,
        CurrentActor
    > {
        return Effect.gen(function* () {
            const actor = yield* CurrentActor
            return {
                actorId: actor.id,
                organizationId: currentOrganizationId(),
            }
        })
    }

    private writeAudit(
        organizationId: string,
        actorId: string,
        action: string,
        detail: Record<string, unknown>,
        drillId: string
    ): Effect.Effect<
        void,
        StorageFailure,
        SafeFaultDrillsRepository | FleetDb | DatabasePort | DrillClockPort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* SafeFaultDrillsRepository
            const clock = yield* DrillClockPort
            yield* repo.appendAudit({
                organizationId,
                drillId,
                actorId,
                action,
                detail,
                createdAt: clock.now(),
            })
        })
    }

    private appendTimelineEvent(input: {
        readonly drillId: string
        readonly at: Date
        readonly kind: string
        readonly faultId?: string | null
        readonly detail?: Record<string, unknown> | null
    }): Effect.Effect<
        FleetSafeFaultTimelineRow,
        StorageFailure,
        SafeFaultDrillsRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* SafeFaultDrillsRepository
            const existing = yield* repo.listTimeline(input.drillId)
            const sequence = existing.reduce(
                (max, event) => Math.max(max, event.sequence + 1),
                0
            )
            return yield* repo.appendTimeline({
                drillId: input.drillId,
                sequence,
                at: input.at,
                kind: input.kind,
                faultId: input.faultId ?? null,
                detail: input.detail ?? null,
            })
        })
    }

    private saveDrill(
        current: FleetSafeFaultDrillRow,
        actorId: string,
        patch: Partial<NewFleetSafeFaultDrillRow>
    ): Effect.Effect<
        FleetSafeFaultDrillRow,
        StorageFailure | SafeFaultDrillConflictError,
        SafeFaultDrillsRepository | FleetDb | DatabasePort | DrillClockPort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* SafeFaultDrillsRepository
            const clock = yield* DrillClockPort
            return yield* repo.updateDrill({
                organizationId: current.organizationId,
                id: current.id,
                expectedRowVersion: current.rowVersion,
                patch: {
                    ...patch,
                    updatedBy: actorId,
                    updatedAt: patch.updatedAt ?? clock.now(),
                },
            })
        })
    }

    private viewOf(
        drill: FleetSafeFaultDrillRow
    ): Effect.Effect<
        SafeFaultDrill,
        StorageFailure,
        SafeFaultDrillsRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* SafeFaultDrillsRepository
            const injections = yield* repo.listInjections(drill.id)
            const timeline = yield* repo.listTimeline(drill.id)
            return toDrillView(drill, injections, timeline)
        })
    }

    private injectFault(
        faultKind: SafeFaultDrillKind,
        target: SafeFaultTarget
    ): Effect.Effect<
        void,
        SafeFaultPortUnavailableError,
        | FaultReplicaPort
        | FaultPgTaskPort
        | FaultWireguardPort
        | FaultApiDoorPort
    > {
        return Effect.gen({ self: this }, function* () {
            switch (faultKind) {
                case 'stop_replica': {
                    const port = yield* FaultReplicaPort
                    return yield* port.stopReplica(target)
                }
                case 'kill_pg_task': {
                    const port = yield* FaultPgTaskPort
                    return yield* port.killPgTask(target)
                }
                case 'drop_wireguard': {
                    const port = yield* FaultWireguardPort
                    return yield* port.dropPeer(target)
                }
                case 'block_api_door': {
                    const port = yield* FaultApiDoorPort
                    return yield* port.blockDoor(target)
                }
                default:
                    return yield* Effect.fail(
                        new SafeFaultPortUnavailableError({
                            dependency: 'fault-kind',
                            manualPath: SAFE_FAULT_RUNBOOK_PATH,
                            reason: `Unknown fault kind '${String(faultKind)}'.`,
                        })
                    )
            }
        })
    }

    private revertFault(
        faultKind: SafeFaultDrillKind,
        target: SafeFaultTarget
    ): Effect.Effect<
        void,
        SafeFaultPortUnavailableError,
        | FaultReplicaPort
        | FaultPgTaskPort
        | FaultWireguardPort
        | FaultApiDoorPort
    > {
        return Effect.gen({ self: this }, function* () {
            switch (faultKind) {
                case 'stop_replica': {
                    const port = yield* FaultReplicaPort
                    return yield* port.restoreReplica(target)
                }
                case 'kill_pg_task': {
                    const port = yield* FaultPgTaskPort
                    return yield* port.verifyPgTaskRecovered(target)
                }
                case 'drop_wireguard': {
                    const port = yield* FaultWireguardPort
                    return yield* port.restorePeer(target)
                }
                case 'block_api_door': {
                    const port = yield* FaultApiDoorPort
                    return yield* port.unblockDoor(target)
                }
                default:
                    return yield* Effect.fail(
                        new SafeFaultPortUnavailableError({
                            dependency: 'fault-kind',
                            manualPath: SAFE_FAULT_RUNBOOK_PATH,
                            reason: `Unknown fault kind '${String(faultKind)}'.`,
                        })
                    )
            }
        })
    }

    private revertInjected(
        drillId: string,
        rows: readonly FleetSafeFaultInjectionRow[]
    ): Effect.Effect<
        RevertOutcome,
        StorageFailure,
        | SafeFaultDrillsRepository
        | FleetDb
        | DatabasePort
        | DrillClockPort
        | FaultReplicaPort
        | FaultPgTaskPort
        | FaultWireguardPort
        | FaultApiDoorPort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* SafeFaultDrillsRepository
            const clock = yield* DrillClockPort
            const reverted: FleetSafeFaultInjectionRow[] = []
            const failures: RevertFailure[] = []
            const ordered = [...rows].sort((a, b) => b.sequence - a.sequence)
            for (const row of ordered) {
                const result = yield* Effect.result(
                    this.revertFault(row.faultKind, row.target)
                )
                const revertedAt = clock.now()
                if (result._tag === 'Success') {
                    const updated = yield* repo.updateInjection({
                        drillId,
                        id: row.id,
                        patch: {
                            status: 'reverted',
                            revertedAt,
                            detail: {
                                ...(row.detail ?? {}),
                                recovered: true,
                            },
                        },
                    })
                    const next = updated ?? row
                    reverted.push(next)
                    yield* this.appendTimelineEvent({
                        drillId,
                        at: revertedAt,
                        kind: 'fault_reverted',
                        faultId: row.id,
                        detail: {
                            kind: row.faultKind,
                            target: row.target,
                        },
                    })
                } else {
                    const refusal = refusalFromUnknown(result.failure, {
                        code: SAFE_FAULT_REFUSAL_CODES.fault_revert_failed,
                        dependency: 'fault-revert',
                        reason: `Revert/verification of fault '${row.faultKind}' failed.`,
                    })
                    const updated = yield* repo.updateInjection({
                        drillId,
                        id: row.id,
                        patch: {
                            status: 'revert_failed',
                            revertedAt: null,
                            detail: {
                                ...(row.detail ?? {}),
                                error: refusal.reason,
                                dependency: refusal.dependency,
                            },
                        },
                    })
                    const next = updated ?? row
                    failures.push({ row: next, error: result.failure })
                    yield* this.appendTimelineEvent({
                        drillId,
                        at: revertedAt,
                        kind: 'fault_revert_failed',
                        faultId: row.id,
                        detail: {
                            kind: row.faultKind,
                            target: row.target,
                            dependency: refusal.dependency,
                            error: refusal.reason,
                        },
                    })
                }
            }
            return { reverted, failures }
        })
    }

    catalogue(): ReturnType<SafeFaultDrillsServiceShape['catalogue']> {
        return Effect.succeed(
            SAFE_FAULT_CATALOGUE.map((entry) => ({
                ...entry,
                requires: [...entry.requires],
            }))
        )
    }

    create(
        input: SafeFaultDrillCreateInput
    ): ReturnType<SafeFaultDrillsServiceShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* SafeFaultDrillsRepository
            const clock = yield* DrillClockPort
            const validation = validateFaultPlan(input.faults)
            if (!validation.ok) {
                return yield* Effect.fail(
                    new FleetInvalid({ reason: validation.reason })
                )
            }
            const now = clock.now()
            const drill = yield* repo.insertDrill({
                organizationId: principal.organizationId,
                scenario: input.scenario,
                status: 'planned',
                blastCap: input.blastCap,
                observationMs: input.observationMs,
                maxBackupAgeMs: input.maxBackupAgeMs,
                faultPlan: validation.plan.map((item) => ({
                    kind: item.kind,
                    target: item.target,
                })),
                preconditions: {},
                abortRequestedAt: null,
                startedAt: null,
                finishedAt: null,
                metrics: null,
                rtoReport: null,
                refusalCode: null,
                refusalDependency: null,
                refusalManualPath: null,
                refusalReason: null,
                failureCode: null,
                failureReason: null,
                rowVersion: 1,
                createdBy: principal.actorId,
                updatedBy: principal.actorId,
                createdAt: now,
                updatedAt: now,
            })
            yield* repo.insertInjections(
                validation.plan.map((item, index) => ({
                    drillId: drill.id,
                    sequence: index,
                    faultKind: item.kind,
                    target: item.target,
                    status: 'planned',
                    injectedAt: null,
                    revertedAt: null,
                    detail: null,
                }))
            )
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'drill.created',
                {
                    drillId: drill.id,
                    scenario: drill.scenario,
                    faultCount: validation.plan.length,
                },
                drill.id
            )
            return yield* this.viewOf(drill)
        })
    }

    start(
        input: SafeFaultDrillActionInput
    ): ReturnType<SafeFaultDrillsServiceShape['start']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* SafeFaultDrillsRepository
            const clock = yield* DrillClockPort
            const drill = yield* repo.findDrill(
                principal.organizationId,
                input.drillId
            )
            if (drill === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That safe-fault game day drill does not exist.',
                    })
                )
            }
            if (drill.status !== 'planned') {
                return yield* Effect.fail(
                    new SafeFaultDrillConflictError({
                        code: 'drill_not_startable',
                        reason: `Drill is '${drill.status}'; only a planned drill can be started.`,
                        existingStatus: drill.status,
                    })
                )
            }
            let current = drill
            const injections = yield* repo.listInjections(current.id)

            const facts = yield* DrillFactsPort
            const nodes = yield* facts.clusterNodes()
            const backup = yield* facts.backupFreshness({
                maxAgeMs: current.maxBackupAgeMs,
            })
            const blast = yield* facts.blastRadius({
                plan: current.faultPlan.map((item) => ({
                    kind: item.kind,
                    target: item.target,
                })),
            })
            let abortFact: SafeFaultAbortAvailabilityFact = { available: true }
            if (facts.abortAvailability !== undefined) {
                abortFact = yield* facts.abortAvailability()
            }
            const preconditions = {
                checkedAt: clock.now().toISOString(),
                nodes,
                backup,
                blast,
                blastCap: current.blastCap,
                maxBackupAgeMs: current.maxBackupAgeMs,
                abortAvailable: abortFact.available,
            }
            const decision = evaluateDrillPreconditions({
                nodes,
                backup,
                blast,
                blastCap: current.blastCap,
                maxBackupAgeMs: current.maxBackupAgeMs,
                abortAvailable: abortFact.available,
            })

            if (!decision.ok) {
                const refusedAt = clock.now()
                const refusal = decision.refusal
                current = yield* this.saveDrill(current, principal.actorId, {
                    status: 'blocked',
                    finishedAt: refusedAt,
                    preconditions,
                    refusalCode: refusal.code,
                    refusalDependency: refusal.dependency,
                    refusalManualPath: refusal.manualPath,
                    refusalReason: refusal.reason,
                    updatedAt: refusedAt,
                })
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: refusedAt,
                    kind: 'precondition_refused',
                    detail: { refusal },
                })
                yield* this.writeAudit(
                    principal.organizationId,
                    principal.actorId,
                    'drill.blocked',
                    { drillId: current.id, refusal },
                    current.id
                )
                return yield* Effect.fail(
                    new SafeFaultDrillRefusedError({
                        code: refusal.code,
                        dependency: refusal.dependency,
                        reason: refusal.reason,
                        manualPath: refusal.manualPath,
                        drillId: current.id,
                    })
                )
            }

            const startedAt = clock.now()
            current = yield* this.saveDrill(current, principal.actorId, {
                status: 'running',
                startedAt,
                preconditions,
                refusalCode: null,
                refusalDependency: null,
                refusalManualPath: null,
                refusalReason: null,
                updatedAt: startedAt,
            })
            yield* this.appendTimelineEvent({
                drillId: current.id,
                at: startedAt,
                kind: 'precondition_passed',
                detail: { preconditions },
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'drill.started',
                {
                    drillId: current.id,
                    scenario: current.scenario,
                    faultCount: injections.length,
                    preconditions,
                },
                current.id
            )

            yield* this.appendTimelineEvent({
                drillId: current.id,
                at: clock.now(),
                kind: 'injection_started',
            })

            let abortRequested = false
            const injectedRows: FleetSafeFaultInjectionRow[] = []
            let injectionFailure: {
                readonly error: unknown
                readonly kind: SafeFaultDrillKind
                readonly row: FleetSafeFaultInjectionRow
            } | null = null

            for (const planned of injections) {
                const fresh = yield* repo.findDrill(
                    principal.organizationId,
                    current.id
                )
                if (fresh === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'That safe-fault game day drill does not exist.',
                        })
                    )
                }
                current = fresh
                if (current.abortRequestedAt !== null) {
                    abortRequested = true
                    break
                }
                const result = yield* Effect.result(
                    this.injectFault(planned.faultKind, planned.target)
                )
                if (result._tag === 'Failure') {
                    const failureRefusal = refusalFromUnknown(result.failure, {
                        code: SAFE_FAULT_REFUSAL_CODES.fault_injection_failed,
                        dependency: 'fault-injection',
                        reason: `Injection of fault '${planned.faultKind}' failed.`,
                    })
                    const failedAt = clock.now()
                    const updated = yield* repo.updateInjection({
                        drillId: current.id,
                        id: planned.id,
                        patch: {
                            status: 'failed',
                            detail: {
                                error: failureRefusal.reason,
                                dependency: failureRefusal.dependency,
                            },
                        },
                    })
                    yield* this.appendTimelineEvent({
                        drillId: current.id,
                        at: failedAt,
                        kind: 'fault_injection_failed',
                        faultId: planned.id,
                        detail: {
                            kind: planned.faultKind,
                            target: planned.target,
                            dependency: failureRefusal.dependency,
                            error: failureRefusal.reason,
                        },
                    })
                    injectionFailure = {
                        error: result.failure,
                        kind: planned.faultKind,
                        row: updated ?? planned,
                    }
                    break
                }
                const injectedAt = clock.now()
                const updated = yield* repo.updateInjection({
                    drillId: current.id,
                    id: planned.id,
                    patch: {
                        status: 'injected',
                        injectedAt,
                        detail: { kind: planned.faultKind },
                    },
                })
                const row = updated ?? planned
                injectedRows.push(row)
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: injectedAt,
                    kind: 'fault_injected',
                    faultId: planned.id,
                    detail: { kind: planned.faultKind, target: planned.target },
                })
            }

            if (injectionFailure !== null) {
                const rollback = yield* this.revertInjected(
                    current.id,
                    injectedRows
                )
                const fresh = yield* repo.findDrill(
                    principal.organizationId,
                    current.id
                )
                if (fresh !== null) current = fresh
                const finishedAt = clock.now()
                const failureRefusal = refusalFromUnknown(
                    injectionFailure.error,
                    {
                        code: SAFE_FAULT_REFUSAL_CODES.fault_injection_failed,
                        dependency: 'fault-injection',
                        reason: `Injection of fault '${injectionFailure.kind}' failed.`,
                    }
                )
                const rollbackFailed = rollback.failures.length > 0
                const rollbackRefusal = rollbackFailed
                    ? refusalFromUnknown(rollback.failures[0]?.error, {
                          code: SAFE_FAULT_REFUSAL_CODES.fault_revert_failed,
                          dependency: 'fault-revert',
                          reason: 'Reverting a previously injected fault failed.',
                      })
                    : null
                const status: 'failed' | 'revert_failed' = rollbackFailed
                    ? 'revert_failed'
                    : 'failed'
                const failureCode = rollbackFailed
                    ? 'fault_revert_failed'
                    : 'fault_injection_failed'
                const failureReason = rollbackFailed
                    ? `Fault '${injectionFailure.kind}' injection failed and ${String(rollback.failures.length)} previously injected fault(s) could not be reverted.`
                    : failureRefusal.reason
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: finishedAt,
                    kind: rollbackFailed ? 'revert_failed' : 'failed',
                    detail: {
                        injectionKind: injectionFailure.kind,
                        code: failureCode,
                        reason: failureReason,
                    },
                })
                current = yield* this.saveDrill(current, principal.actorId, {
                    status,
                    finishedAt,
                    metrics: null,
                    rtoReport: null,
                    failureCode,
                    failureReason,
                    updatedAt: finishedAt,
                })
                yield* this.writeAudit(
                    principal.organizationId,
                    principal.actorId,
                    rollbackFailed ? 'drill.revert_failed' : 'drill.failed',
                    { drillId: current.id, failureCode, failureReason },
                    current.id
                )
                return yield* Effect.fail(
                    new SafeFaultDrillRefusedError({
                        code: rollbackFailed
                            ? SAFE_FAULT_REFUSAL_CODES.fault_revert_failed
                            : SAFE_FAULT_REFUSAL_CODES.fault_injection_failed,
                        dependency:
                            rollbackRefusal?.dependency ??
                            failureRefusal.dependency,
                        reason: failureReason,
                        manualPath:
                            rollbackRefusal?.manualPath ??
                            failureRefusal.manualPath,
                        drillId: current.id,
                    })
                )
            }

            const postInjection = yield* repo.findDrill(
                principal.organizationId,
                current.id
            )
            if (postInjection === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That safe-fault game day drill does not exist.',
                    })
                )
            }
            current = postInjection
            if (current.abortRequestedAt !== null) abortRequested = true

            if (!abortRequested) {
                const observingAt = clock.now()
                current = yield* this.saveDrill(current, principal.actorId, {
                    status: 'observing',
                    updatedAt: observingAt,
                })
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: observingAt,
                    kind: 'observation_started',
                })
                yield* this.writeAudit(
                    principal.organizationId,
                    principal.actorId,
                    'drill.observing',
                    {
                        drillId: current.id,
                        observationMs: current.observationMs,
                    },
                    current.id
                )
                yield* clock.wait(current.observationMs)
                const afterWait = yield* repo.findDrill(
                    principal.organizationId,
                    current.id
                )
                if (afterWait === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'That safe-fault game day drill does not exist.',
                        })
                    )
                }
                current = afterWait
                const observedAt = clock.now()
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: observedAt,
                    kind: 'observation_completed',
                    detail: { observationMs: current.observationMs },
                })
                if (current.abortRequestedAt !== null) abortRequested = true
            }

            const reclaimStartedAt = clock.now()
            yield* this.appendTimelineEvent({
                drillId: current.id,
                at: reclaimStartedAt,
                kind: 'reclaim_started',
            })
            current = yield* this.saveDrill(current, principal.actorId, {
                status: 'reverting',
                updatedAt: reclaimStartedAt,
            })
            const toRevert = (yield* repo.listInjections(current.id))
                .filter((row) => row.status === 'injected')
                .sort((a, b) => b.sequence - a.sequence)
            const rollback = yield* this.revertInjected(current.id, toRevert)
            const fresh = yield* repo.findDrill(
                principal.organizationId,
                current.id
            )
            if (fresh === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That safe-fault game day drill does not exist.',
                    })
                )
            }
            current = fresh
            if (current.abortRequestedAt !== null) abortRequested = true
            const finishedAt = clock.now()

            if (rollback.failures.length > 0) {
                const firstFailure = rollback.failures[0]
                const refusal = refusalFromUnknown(firstFailure?.error, {
                    code: SAFE_FAULT_REFUSAL_CODES.fault_revert_failed,
                    dependency: 'fault-revert',
                    reason: 'Reverting a previously injected fault failed.',
                })
                const failureReason = `${String(rollback.failures.length)} fault revert/verification(s) failed; the drill did not recover cleanly.`
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: finishedAt,
                    kind: 'revert_failed',
                    detail: {
                        failures: rollback.failures.length,
                        dependency: refusal.dependency,
                        reason: refusal.reason,
                    },
                })
                current = yield* this.saveDrill(current, principal.actorId, {
                    status: 'revert_failed',
                    finishedAt,
                    metrics: null,
                    rtoReport: null,
                    failureCode: 'fault_revert_failed',
                    failureReason,
                    updatedAt: finishedAt,
                })
                yield* this.writeAudit(
                    principal.organizationId,
                    principal.actorId,
                    'drill.revert_failed',
                    { drillId: current.id, failureReason },
                    current.id
                )
                return yield* Effect.fail(
                    new SafeFaultDrillRefusedError({
                        code: SAFE_FAULT_REFUSAL_CODES.fault_revert_failed,
                        dependency: refusal.dependency,
                        reason: failureReason,
                        manualPath: refusal.manualPath,
                        drillId: current.id,
                    })
                )
            }

            const outcome: SafeFaultDrillOutcome = abortRequested
                ? 'aborted'
                : 'completed'
            yield* this.appendTimelineEvent({
                drillId: current.id,
                at: finishedAt,
                kind: outcome === 'aborted' ? 'aborted' : 'completed',
                detail: { outcome },
            })
            const timelineRows = yield* repo.listTimeline(current.id)
            const injectionRows = yield* repo.listInjections(current.id)
            const metrics = computeDrillMetrics(timelineRows, injectionRows)
            const report = buildRtoReport({
                drill: { id: current.id, scenario: current.scenario },
                injections: injectionRows,
                timeline: timelineRows,
                outcome,
                generatedAt: finishedAt.toISOString(),
            })
            current = yield* this.saveDrill(current, principal.actorId, {
                status: outcome === 'aborted' ? 'aborted' : 'completed',
                finishedAt,
                metrics: metrics as unknown as Record<string, unknown>,
                rtoReport: report as unknown as Record<string, unknown>,
                failureCode: null,
                failureReason: null,
                updatedAt: finishedAt,
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                outcome === 'aborted' ? 'drill.aborted' : 'drill.completed',
                {
                    drillId: current.id,
                    outcome,
                    rtoMs: metrics.rtoMs,
                    observationMs: metrics.observationMs,
                },
                current.id
            )
            return yield* this.viewOf(current)
        })
    }

    abort(
        input: SafeFaultDrillActionInput
    ): ReturnType<SafeFaultDrillsServiceShape['abort']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* SafeFaultDrillsRepository
            const clock = yield* DrillClockPort
            const drill = yield* repo.findDrill(
                principal.organizationId,
                input.drillId
            )
            if (drill === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That safe-fault game day drill does not exist.',
                    })
                )
            }
            if (TERMINAL_STATUSES.includes(drill.status)) {
                return yield* Effect.fail(
                    new SafeFaultDrillConflictError({
                        code: 'drill_not_abortable',
                        reason: `Drill is already '${drill.status}' and cannot be aborted.`,
                        existingStatus: drill.status,
                    })
                )
            }
            if (drill.abortRequestedAt !== null) {
                return yield* this.viewOf(drill)
            }
            const now = clock.now()
            if (drill.status === 'planned') {
                let current = yield* this.saveDrill(drill, principal.actorId, {
                    status: 'aborted',
                    abortRequestedAt: now,
                    finishedAt: now,
                    updatedAt: now,
                })
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: now,
                    kind: 'abort_requested',
                    detail: { statusBefore: drill.status },
                })
                yield* this.appendTimelineEvent({
                    drillId: current.id,
                    at: now,
                    kind: 'aborted',
                    detail: { outcome: 'aborted', planned: true },
                })
                const timelineRows = yield* repo.listTimeline(current.id)
                const injectionRows = yield* repo.listInjections(current.id)
                const metrics = computeDrillMetrics(timelineRows, injectionRows)
                const report = buildRtoReport({
                    drill: { id: current.id, scenario: current.scenario },
                    injections: injectionRows,
                    timeline: timelineRows,
                    outcome: 'aborted',
                    generatedAt: now.toISOString(),
                })
                current = yield* this.saveDrill(current, principal.actorId, {
                    metrics: metrics as unknown as Record<string, unknown>,
                    rtoReport: report as unknown as Record<string, unknown>,
                    updatedAt: now,
                })
                yield* this.writeAudit(
                    principal.organizationId,
                    principal.actorId,
                    'drill.aborted',
                    { drillId: current.id, outcome: 'aborted', planned: true },
                    current.id
                )
                return yield* this.viewOf(current)
            }
            const current = yield* this.saveDrill(drill, principal.actorId, {
                abortRequestedAt: now,
                updatedAt: now,
            })
            yield* this.appendTimelineEvent({
                drillId: current.id,
                at: now,
                kind: 'abort_requested',
                detail: { statusBefore: drill.status },
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'drill.abort_requested',
                { drillId: current.id, status: drill.status },
                current.id
            )
            return yield* this.viewOf(current)
        })
    }

    get(drillId: string): ReturnType<SafeFaultDrillsServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* SafeFaultDrillsRepository
            const drill = yield* repo.findDrill(
                principal.organizationId,
                drillId
            )
            if (drill === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That safe-fault game day drill does not exist.',
                    })
                )
            }
            return yield* this.viewOf(drill)
        })
    }

    list(
        query: SafeFaultDrillListQuery
    ): ReturnType<SafeFaultDrillsServiceShape['list']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* SafeFaultDrillsRepository
            const rows = yield* repo.listDrills({
                organizationId: principal.organizationId,
                limit: clampLimit(query.limit),
            })
            const views: SafeFaultDrill[] = []
            for (const row of rows) {
                views.push(yield* this.viewOf(row))
            }
            return views
        })
    }

    report(drillId: string): ReturnType<SafeFaultDrillsServiceShape['report']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* SafeFaultDrillsRepository
            const drill = yield* repo.findDrill(
                principal.organizationId,
                drillId
            )
            if (drill === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That safe-fault game day drill does not exist.',
                    })
                )
            }
            if (drill.rtoReport === null) {
                return yield* Effect.fail(
                    new SafeFaultDrillRefusedError({
                        code: SAFE_FAULT_REFUSAL_CODES.report_not_ready,
                        dependency: 'drill-run-not-completed',
                        reason: `No RTO report is persisted for drill '${drill.id}' (status '${drill.status}').`,
                        manualPath: SAFE_FAULT_RUNBOOK_PATH,
                        drillId: drill.id,
                    })
                )
            }
            return drill.rtoReport as unknown as SafeFaultDrillReport
        })
    }
}

export class SafeFaultDrillsService extends Context.Service<
    SafeFaultDrillsService,
    SafeFaultDrillsServiceShape
>()('fleet/SafeFaultDrillsService') {
    static readonly live = SafeFaultDrillsServiceImpl
}
