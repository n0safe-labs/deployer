import { Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import { DockerEngine } from '@deployer/docker'
import type {
    CreateFailoverDrillInput,
    CreateFailoverExecutionInput,
    FailoverDrill,
    FailoverDrillListQuery,
    FailoverDrillStatus,
    FailoverExecution,
    FailoverExecutionActionInput,
    FailoverExecutionListQuery,
    FailoverExecutionMode,
    FailoverExecutionStatus,
    FailoverPreflight,
    FailoverStep,
    FailoverStepStatus,
    RunFailoverDrillInput,
} from '@deployer/fleet-contracts/modules/failover-execution/schemas'
import type {
    FailoverOperation,
    FleetFailoverExecutionRow,
    FleetFailoverExecutionStepRow,
    FleetFailoverIdempotencyRow,
    FleetGameDayDrillRow,
    NewFleetFailoverExecutionStepRow,
} from '@deployer/schema/global/fleet/failover-execution'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetDb } from '../../core/database/fleet-db'
import { FleetInvalid, FleetNotFound } from '../../core/fleet.errors'

import {
    FailoverExecutionConflictError,
    FailoverPreflightRefusedError,
} from './failover-execution.errors'
import {
    FailoverFactsPort,
    FailoverSwitchPort,
} from './failover-execution.ports'
import { FailoverExecutionRepository } from './failover-execution.repository'
import {
    DEFAULT_DRILL_CHECKLIST,
    DEFAULT_MAX_REPLICATION_LAG_SECONDS,
    FAILOVER_EXECUTION_STEP_PLAN,
    FAILOVER_RUNBOOK,
    evaluatePreflight,
    refusalFromError,
    requestHashOf,
    scopeKeyOf,
    type FailoverRefusal,
    type FailoverSwitchAvailability,
} from './failover-execution.rules'

import type {
    FailoverTrafficTransportEnv,
    FailoverTrafficRoute,
} from './failover-execution.traffic'

type ServiceEnv =
    | FailoverExecutionRepository
    | FailoverFactsPort
    | FailoverSwitchPort
    | FailoverTrafficTransportEnv
    | DockerEngine
    | FleetDb
    | DatabasePort
    | CurrentActor

export type FailoverExecutionServiceShape = {
    readonly create: (
        input: CreateFailoverExecutionInput
    ) => Effect.Effect<
        FailoverExecution,
        | StorageFailure
        | FailoverPreflightRefusedError
        | FailoverExecutionConflictError
        | FleetInvalid
        | FleetNotFound,
        ServiceEnv
    >
    readonly start: (
        input: FailoverExecutionActionInput
    ) => Effect.Effect<
        FailoverExecution,
        | StorageFailure
        | FailoverPreflightRefusedError
        | FailoverExecutionConflictError
        | FleetNotFound,
        ServiceEnv
    >
    readonly resume: (
        input: FailoverExecutionActionInput
    ) => Effect.Effect<
        FailoverExecution,
        | StorageFailure
        | FailoverPreflightRefusedError
        | FailoverExecutionConflictError
        | FleetNotFound,
        ServiceEnv
    >
    readonly rollback: (
        input: FailoverExecutionActionInput
    ) => Effect.Effect<
        FailoverExecution,
        StorageFailure | FailoverExecutionConflictError | FleetNotFound,
        ServiceEnv
    >
    readonly list: (
        query: FailoverExecutionListQuery
    ) => Effect.Effect<FailoverExecution[], StorageFailure, ServiceEnv>
    readonly get: (
        executionId: string
    ) => Effect.Effect<
        FailoverExecution,
        StorageFailure | FleetNotFound,
        ServiceEnv
    >
    readonly createDrill: (
        input: CreateFailoverDrillInput
    ) => Effect.Effect<
        FailoverDrill,
        | StorageFailure
        | FailoverExecutionConflictError
        | FleetInvalid
        | FleetNotFound,
        ServiceEnv
    >
    readonly runDrill: (
        input: RunFailoverDrillInput
    ) => Effect.Effect<
        FailoverDrill,
        | StorageFailure
        | FailoverExecutionConflictError
        | FleetNotFound
        | FleetInvalid,
        ServiceEnv
    >
    readonly listDrills: (
        query: FailoverDrillListQuery
    ) => Effect.Effect<FailoverDrill[], StorageFailure, ServiceEnv>
    readonly getDrill: (
        drillId: string
    ) => Effect.Effect<
        FailoverDrill,
        StorageFailure | FleetNotFound,
        ServiceEnv
    >
}

function iso(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function refusalOfRow(row: {
    readonly refusalCode: string | null
    readonly refusalDependency: string | null
    readonly refusalManualPath: string | null
    readonly refusalReason: string | null
}): FailoverRefusal | null {
    if (row.refusalCode === null) return null
    return {
        code: row.refusalCode,
        dependency: row.refusalDependency ?? 'failover-execution',
        reason: row.refusalReason ?? 'The failover operation was refused.',
        manualPath: row.refusalManualPath ?? FAILOVER_RUNBOOK,
    }
}

function preflightOf(row: FleetFailoverExecutionRow): FailoverPreflight | null {
    const value = row.preflight
    if (typeof value !== 'object') return null
    const record = value
    if (
        (record.status !== 'passed' && record.status !== 'refused') ||
        !Array.isArray(record.steps) ||
        typeof record.checkedAt !== 'string'
    ) {
        return null
    }
    return value as unknown as FailoverPreflight
}

function toStepView(row: FleetFailoverExecutionStepRow): FailoverStep {
    return {
        id: row.id,
        executionId: row.executionId,
        stepKey: row.stepKey,
        kind: row.kind,
        sequence: row.sequence,
        status: row.status,
        dependency: row.dependency,
        idempotencyKey: row.idempotencyKey,
        attempts: row.attempts,
        simulation: row.simulation,
        detail: row.detail,
        output: row.output,
        refusal: refusalOfRow(row),
        startedAt: iso(row.startedAt),
        finishedAt: iso(row.finishedAt),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toExecutionView(
    row: FleetFailoverExecutionRow,
    steps: readonly FleetFailoverExecutionStepRow[]
): FailoverExecution {
    return {
        id: row.id,
        organizationId: row.organizationId,
        environmentId: row.environmentId,
        projectId: row.projectId,
        fromRegion: row.fromRegion,
        toRegion: row.toRegion,
        mode: row.mode,
        status: row.status,
        simulation: row.simulation,
        idempotencyKey: row.idempotencyKey,
        plan: row.plan,
        preflight: preflightOf(row),
        preflightStatus: row.preflightStatus,
        refusal: refusalOfRow(row),
        checkpoint: row.checkpoint,
        rowVersion: row.rowVersion,
        createdBy: row.createdBy,
        startedAt: iso(row.startedAt),
        finishedAt: iso(row.finishedAt),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        steps: steps.map(toStepView),
    }
}

function toDrillView(row: FleetGameDayDrillRow): FailoverDrill {
    return {
        id: row.id,
        organizationId: row.organizationId,
        environmentId: row.environmentId,
        projectId: row.projectId,
        scenario: row.scenario,
        simulation: true,
        fromRegion: row.fromRegion,
        toRegion: row.toRegion,
        status: row.status,
        checklist: row.checklist,
        notes: row.notes,
        results: row.results,
        executionId: row.executionId,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

type StepOutcome =
    | {
          readonly ok: true
          readonly detail: string
          readonly output: Record<string, unknown>
      }
    | { readonly ok: false; readonly refusal: FailoverRefusal }

type CompensateFailure = {
    readonly stepKey: string
    readonly code: string
    readonly reason: string
}

function switchInput(execution: FleetFailoverExecutionRow): {
    readonly organizationId: string
    readonly executionId: string
    readonly environmentId: string | null
    readonly projectId: string | null
    readonly fromRegion: string
    readonly toRegion: string
    readonly mode: 'live'
} {
    return {
        organizationId: execution.organizationId,
        executionId: execution.id,
        environmentId: execution.environmentId,
        projectId: execution.projectId,
        fromRegion: execution.fromRegion,
        toRegion: execution.toRegion,
        mode: 'live',
    }
}

/**
 * Read the pre-switch route snapshot persisted in the switch step output so the
 * rollback/relinquish can converge back to the exact original routing (not a
 * guess), including weighted weights.
 */
function restoreRoutesOfOutput(
    output: Record<string, unknown>
): readonly FailoverTrafficRoute[] | undefined {
    const traffic = output.traffic
    if (typeof traffic !== 'object' || traffic === null) return undefined
    const previous = (traffic as Record<string, unknown>).previous
    if (!Array.isArray(previous)) return undefined
    const routes: FailoverTrafficRoute[] = []
    for (const entry of previous) {
        if (typeof entry !== 'object' || entry === null) continue
        const record = entry as Record<string, unknown>
        if (
            typeof record.id !== 'string' ||
            (record.kind !== 'dns' && record.kind !== 'edge') ||
            typeof record.provider !== 'string' ||
            (record.accountId !== null &&
                typeof record.accountId !== 'string') ||
            (record.zoneId !== null && typeof record.zoneId !== 'string') ||
            typeof record.name !== 'string' ||
            typeof record.type !== 'string' ||
            typeof record.value !== 'string' ||
            (record.weight !== null && typeof record.weight !== 'number')
        ) {
            continue
        }
        routes.push(record as unknown as FailoverTrafficRoute)
    }
    return routes.length > 0 ? routes : undefined
}

class FailoverExecutionServiceImpl implements FailoverExecutionServiceShape {
    constructor(private readonly now: () => Date = () => new Date()) {}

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

    private loadExecutionView(
        organizationId: string,
        id: string
    ): Effect.Effect<
        FailoverExecution,
        StorageFailure | FleetNotFound,
        FailoverExecutionRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* FailoverExecutionRepository
            const row = yield* repo.findExecution(organizationId, id)
            if (row === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That failover execution does not exist.',
                    })
                )
            }
            const steps = yield* repo.listSteps(row.id)
            return toExecutionView(row, steps)
        })
    }

    private loadDrillView(
        organizationId: string,
        id: string
    ): Effect.Effect<
        FailoverDrill,
        StorageFailure | FleetNotFound,
        FailoverExecutionRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* FailoverExecutionRepository
            const row = yield* repo.findDrill(organizationId, id)
            if (row === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That game-day drill does not exist.',
                    })
                )
            }
            return toDrillView(row)
        })
    }

    private saveExecution(
        execution: FleetFailoverExecutionRow,
        actorId: string,
        patch: Partial<FleetFailoverExecutionRow>
    ): Effect.Effect<
        FleetFailoverExecutionRow,
        StorageFailure | FailoverExecutionConflictError,
        FailoverExecutionRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* FailoverExecutionRepository
            const now = this.now()
            return yield* repo.updateExecution({
                organizationId: execution.organizationId,
                id: execution.id,
                expectedRowVersion: execution.rowVersion,
                patch: {
                    ...patch,
                    updatedBy: actorId,
                    updatedAt: now,
                },
            })
        })
    }

    private writeAudit(
        organizationId: string,
        actorId: string,
        action: string,
        detail: Record<string, unknown>,
        refs: {
            readonly executionId?: string | null
            readonly drillId?: string | null
        }
    ): Effect.Effect<
        void,
        StorageFailure,
        FailoverExecutionRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* FailoverExecutionRepository
            yield* repo.appendAudit({
                organizationId,
                executionId: refs.executionId ?? null,
                drillId: refs.drillId ?? null,
                actorId,
                action,
                detail,
                createdAt: this.now(),
            })
        })
    }

    private checkIdempotency(
        organizationId: string,
        operation: FailoverOperation,
        idempotencyKey: string,
        requestHash: string
    ): Effect.Effect<
        FleetFailoverIdempotencyRow | null,
        StorageFailure | FailoverExecutionConflictError,
        FailoverExecutionRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* FailoverExecutionRepository
            const existing = yield* repo.findIdempotency(
                organizationId,
                operation,
                idempotencyKey
            )
            if (existing === null) return null
            if (existing.requestHash !== requestHash) {
                return yield* Effect.fail(
                    new FailoverExecutionConflictError({
                        code: 'idempotency_conflict',
                        reason: `Idempotency key '${idempotencyKey}' was already used for operation '${operation}' with a different payload.`,
                        existingExecutionId: existing.executionId,
                        existingDrillId: existing.drillId,
                    })
                )
            }
            return existing
        })
    }

    private runStepHandler(input: {
        readonly step: FleetFailoverExecutionStepRow
        readonly execution: FleetFailoverExecutionRow
    }): Effect.Effect<
        StepOutcome,
        never,
        | FailoverFactsPort
        | FailoverSwitchPort
        | FailoverTrafficTransportEnv
        | DockerEngine
    > {
        const { step, execution } = input
        const drill = execution.mode === 'drill'
        switch (step.stepKey) {
            case 'verify-target-region':
                return Effect.gen(function* () {
                    const factsPort = yield* FailoverFactsPort
                    const facts = yield* factsPort.readFacts({
                        organizationId: execution.organizationId,
                        environmentId: execution.environmentId,
                        projectId: execution.projectId,
                        fromRegion: execution.fromRegion,
                        toRegion: execution.toRegion,
                    })
                    const target = facts.targetRegion
                    if (!target.available) {
                        return {
                            ok: false,
                            refusal: {
                                code: 'target_region_facts_unavailable',
                                dependency: target.dependency,
                                reason: target.reason,
                                manualPath: FAILOVER_RUNBOOK,
                            },
                        } satisfies StepOutcome
                    }
                    if (!target.value.available) {
                        return {
                            ok: false,
                            refusal: {
                                code: 'target_region_unavailable',
                                dependency: `region:${execution.toRegion}`,
                                reason:
                                    target.value.detail ??
                                    `Target region '${execution.toRegion}' has no available nodes.`,
                                manualPath: FAILOVER_RUNBOOK,
                            },
                        } satisfies StepOutcome
                    }
                    if (!target.value.ready) {
                        return {
                            ok: false,
                            refusal: {
                                code: 'target_region_not_ready',
                                dependency: `region:${execution.toRegion}`,
                                reason:
                                    target.value.detail ??
                                    `Target region '${execution.toRegion}' is not ready.`,
                                manualPath: FAILOVER_RUNBOOK,
                            },
                        } satisfies StepOutcome
                    }
                    return {
                        ok: true,
                        detail: drill
                            ? `Simulation: target region '${execution.toRegion}' is available and ready (source: ${target.source}).`
                            : `Target region '${execution.toRegion}' is available and ready (source: ${target.source}).`,
                        output: {
                            simulation: drill,
                            region: execution.toRegion,
                            source: target.source,
                        },
                    } satisfies StepOutcome
                })

            case 'switch-traffic':
                if (drill) {
                    return Effect.succeed({
                        ok: true,
                        detail: 'Simulation: game-day drill did not call the live global DNS/entry traffic switch.',
                        output: {
                            simulation: true,
                            liveSwitchCalled: false,
                            fromRegion: execution.fromRegion,
                            toRegion: execution.toRegion,
                        },
                    } satisfies StepOutcome)
                }
                return Effect.gen(function* () {
                    const switchPort = yield* FailoverSwitchPort
                    return yield* switchPort
                        .switchTraffic(switchInput(execution))
                        .pipe(
                            Effect.match({
                                onFailure: (error) =>
                                    ({
                                        ok: false,
                                        refusal: refusalFromError(error, {
                                            code: 'switch_traffic_failed',
                                            dependency: 'global-dns-switch',
                                            reason: 'The global traffic switch failed.',
                                        }),
                                    }) satisfies StepOutcome,
                                onSuccess: (result) =>
                                    ({
                                        ok: true,
                                        detail: result.detail,
                                        output: {
                                            simulation: false,
                                            liveSwitchCalled: true,
                                            fromRegion: execution.fromRegion,
                                            toRegion: execution.toRegion,
                                            ...(result.output ?? {}),
                                        },
                                    }) satisfies StepOutcome,
                            })
                        )
                })

            case 'verify-traffic':
                if (drill) {
                    return Effect.succeed({
                        ok: true,
                        detail: 'Simulation: traffic verification resolved in dry-run; no live traffic mutation occurred.',
                        output: {
                            simulation: true,
                            liveSwitchCalled: false,
                            verified: false,
                        },
                    } satisfies StepOutcome)
                }
                return Effect.gen(function* () {
                    const switchPort = yield* FailoverSwitchPort
                    return yield* switchPort
                        .verifyTraffic(switchInput(execution))
                        .pipe(
                            Effect.match({
                                onFailure: (error) =>
                                    ({
                                        ok: false,
                                        refusal: refusalFromError(error, {
                                            code: 'verify_traffic_failed',
                                            dependency: 'global-dns-switch',
                                            reason: 'Traffic verification failed after the switch.',
                                        }),
                                    }) satisfies StepOutcome,
                                onSuccess: (result) =>
                                    ({
                                        ok: true,
                                        detail: result.detail,
                                        output: {
                                            simulation: false,
                                            liveSwitchCalled: true,
                                            verified: true,
                                            ...(result.output ?? {}),
                                        },
                                    }) satisfies StepOutcome,
                            })
                        )
                })

            default:
                return Effect.succeed({
                    ok: false,
                    refusal: {
                        code: 'unknown_step',
                        dependency: 'failover-plan',
                        reason: `Unknown failover step '${step.stepKey}'.`,
                        manualPath: FAILOVER_RUNBOOK,
                    },
                })
        }
    }

    private compensate(
        execution: FleetFailoverExecutionRow,
        actorId: string,
        failedStatus: 'partial' | 'rollback_failed'
    ): Effect.Effect<
        FleetFailoverExecutionRow,
        StorageFailure | FailoverExecutionConflictError,
        ServiceEnv
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* FailoverExecutionRepository
            const switchPort = yield* FailoverSwitchPort
            const allSteps = yield* repo.listSteps(execution.id)
            const completed = allSteps
                .filter(
                    (step) =>
                        step.kind === 'execution' &&
                        (step.status === 'succeeded' ||
                            step.status === 'simulated')
                )
                .sort((a, b) => b.sequence - a.sequence)
            const existingCompensations = new Map(
                allSteps
                    .filter((step) => step.kind === 'compensation')
                    .map((step) => [step.stepKey, step] as const)
            )
            const switchStep = allSteps.find(
                (step) =>
                    step.kind === 'execution' &&
                    step.stepKey === 'switch-traffic'
            )
            const restore = switchStep
                ? restoreRoutesOfOutput(switchStep.output)
                : undefined
            const failures: CompensateFailure[] = []
            let current = execution
            const drill = execution.mode === 'drill'

            for (const original of completed) {
                const compensationKey = `compensate:${original.stepKey}`
                const existing = existingCompensations.get(compensationKey)
                if (
                    existing !== undefined &&
                    (existing.status === 'compensated' ||
                        existing.status === 'succeeded' ||
                        existing.status === 'simulated')
                ) {
                    continue
                }
                const started = this.now()
                if (existing !== undefined) {
                    const updated = yield* repo.updateStep({
                        executionId: execution.id,
                        stepKey: compensationKey,
                        patch: {
                            status: 'running',
                            attempts: existing.attempts + 1,
                            startedAt: started,
                            updatedAt: started,
                            detail: 'compensating',
                        },
                    })
                    if (updated === null) {
                        return yield* Effect.fail(
                            new FailoverExecutionConflictError({
                                code: 'step_state_conflict',
                                reason: `Compensation step '${compensationKey}' changed concurrently.`,
                                existingExecutionId: execution.id,
                            })
                        )
                    }
                } else {
                    yield* repo.insertSteps([
                        {
                            executionId: execution.id,
                            stepKey: compensationKey,
                            kind: 'compensation',
                            sequence: 100 + original.sequence,
                            status: 'running',
                            dependency: original.stepKey,
                            idempotencyKey: `${execution.id}:${compensationKey}`,
                            attempts: 1,
                            simulation: drill,
                            detail: 'compensating',
                            output: {},
                            startedAt: started,
                            updatedAt: started,
                            createdAt: started,
                        },
                    ])
                }

                let outcome: StepOutcome
                if (drill) {
                    outcome = {
                        ok: true,
                        detail: 'Simulation: no live radio/traffic mutation to compensate; the traffic switch was never called.',
                        output: {
                            simulation: true,
                            liveSwitchCalled: false,
                        },
                    }
                } else if (original.stepKey === 'switch-traffic') {
                    outcome = yield* switchPort
                        .rollbackTraffic({
                            ...switchInput(execution),
                            ...(restore === undefined ? {} : { restore }),
                        })
                        .pipe(
                            Effect.match({
                                onFailure: (error) => ({
                                    ok: false as const,
                                    refusal: refusalFromError(error, {
                                        code: 'rollback_failed',
                                        dependency: 'global-dns-switch',
                                        reason: 'The global traffic switch rollback failed.',
                                    }),
                                }),
                                onSuccess: (result) => ({
                                    ok: true as const,
                                    detail: result.detail,
                                    output: {
                                        simulation: false,
                                        rolledBackTraffic: true,
                                        ...(result.output ?? {}),
                                    },
                                }),
                            })
                        )
                } else {
                    outcome = {
                        ok: true,
                        detail: `No external mutation to compensate for step '${original.stepKey}'.`,
                        output: { noop: true },
                    }
                }

                const finished = this.now()
                if (outcome.ok) {
                    const status: FailoverStepStatus = drill
                        ? 'simulated'
                        : 'compensated'
                    yield* repo.updateStep({
                        executionId: execution.id,
                        stepKey: compensationKey,
                        patch: {
                            status,
                            detail: outcome.detail,
                            output: outcome.output,
                            finishedAt: finished,
                            updatedAt: finished,
                        },
                    })
                    yield* this.writeAudit(
                        execution.organizationId,
                        actorId,
                        'failover.execution.compensated',
                        {
                            executionId: execution.id,
                            originalStepKey: original.stepKey,
                            compensationStatus: status,
                        },
                        { executionId: execution.id }
                    )
                } else {
                    failures.push({
                        stepKey: original.stepKey,
                        code: outcome.refusal.code,
                        reason: outcome.refusal.reason,
                    })
                    yield* repo.updateStep({
                        executionId: execution.id,
                        stepKey: compensationKey,
                        patch: {
                            status: 'compensation_failed',
                            detail: outcome.refusal.reason,
                            output: { refusal: outcome.refusal },
                            refusalCode: outcome.refusal.code,
                            refusalDependency: outcome.refusal.dependency,
                            refusalManualPath: outcome.refusal.manualPath,
                            refusalReason: outcome.refusal.reason,
                            finishedAt: finished,
                            updatedAt: finished,
                        },
                    })
                    yield* this.writeAudit(
                        execution.organizationId,
                        actorId,
                        'failover.execution.compensation_failed',
                        {
                            executionId: execution.id,
                            originalStepKey: original.stepKey,
                            ...outcome.refusal,
                        },
                        { executionId: execution.id }
                    )
                }
            }

            const finished = this.now()
            const status: FailoverExecutionStatus =
                failures.length === 0 ? 'rolled_back' : failedStatus
            current = yield* this.saveExecution(current, actorId, {
                status,
                finishedAt: finished,
                checkpoint: {
                    compensation: failures.length === 0 ? 'complete' : 'failed',
                    failures,
                    at: finished.toISOString(),
                },
            })
            yield* this.writeAudit(
                execution.organizationId,
                actorId,
                failures.length === 0
                    ? 'failover.execution.rolled_back'
                    : 'failover.execution.rollback_failed',
                {
                    executionId: execution.id,
                    status,
                    failures,
                },
                { executionId: execution.id }
            )
            return current
        })
    }

    private executeSteps(
        execution: FleetFailoverExecutionRow,
        actorId: string
    ): Effect.Effect<
        FleetFailoverExecutionRow,
        StorageFailure | FailoverExecutionConflictError,
        ServiceEnv
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* FailoverExecutionRepository
            let current = execution
            const initialSteps = yield* repo.listSteps(current.id)
            const executionSteps = initialSteps
                .filter((step) => step.kind === 'execution')
                .sort((a, b) => a.sequence - b.sequence)

            for (const step of executionSteps) {
                if (
                    step.status === 'succeeded' ||
                    step.status === 'simulated' ||
                    step.status === 'skipped' ||
                    step.status === 'compensated'
                ) {
                    continue
                }
                const started = this.now()
                const runningStep = yield* repo.updateStep({
                    executionId: current.id,
                    stepKey: step.stepKey,
                    expectedStatus: step.status,
                    patch: {
                        status: 'running',
                        attempts: step.attempts + 1,
                        startedAt: started,
                        updatedAt: started,
                        detail: 'running',
                    },
                })
                if (runningStep === null) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'step_state_conflict',
                            reason: `Step '${step.stepKey}' changed concurrently.`,
                            existingExecutionId: current.id,
                        })
                    )
                }
                current = yield* this.saveExecution(current, actorId, {
                    status: 'running',
                    checkpoint: {
                        stepKey: step.stepKey,
                        status: 'running',
                        at: started.toISOString(),
                    },
                })
                const outcome = yield* this.runStepHandler({
                    step,
                    execution: current,
                })
                const finished = this.now()
                if (outcome.ok) {
                    const finalStatus: FailoverStepStatus =
                        current.mode === 'drill' ? 'simulated' : 'succeeded'
                    yield* repo.updateStep({
                        executionId: current.id,
                        stepKey: step.stepKey,
                        patch: {
                            status: finalStatus,
                            detail: outcome.detail,
                            output: outcome.output,
                            finishedAt: finished,
                            updatedAt: finished,
                        },
                    })
                    yield* this.writeAudit(
                        current.organizationId,
                        actorId,
                        `failover.execution.step_${finalStatus}`,
                        {
                            executionId: current.id,
                            stepKey: step.stepKey,
                            simulation: current.mode === 'drill',
                        },
                        { executionId: current.id }
                    )
                    current = yield* this.saveExecution(current, actorId, {
                        checkpoint: {
                            stepKey: step.stepKey,
                            status: finalStatus,
                            at: finished.toISOString(),
                        },
                    })
                } else {
                    yield* repo.updateStep({
                        executionId: current.id,
                        stepKey: step.stepKey,
                        patch: {
                            status: 'failed',
                            detail: outcome.refusal.reason,
                            output: { refusal: outcome.refusal },
                            refusalCode: outcome.refusal.code,
                            refusalDependency: outcome.refusal.dependency,
                            refusalManualPath: outcome.refusal.manualPath,
                            refusalReason: outcome.refusal.reason,
                            finishedAt: finished,
                            updatedAt: finished,
                        },
                    })
                    yield* this.writeAudit(
                        current.organizationId,
                        actorId,
                        'failover.execution.step_failed',
                        {
                            executionId: current.id,
                            stepKey: step.stepKey,
                            ...outcome.refusal,
                        },
                        { executionId: current.id }
                    )
                    current = yield* this.saveExecution(current, actorId, {
                        checkpoint: {
                            stepKey: step.stepKey,
                            status: 'failed',
                            refusal: outcome.refusal,
                            at: finished.toISOString(),
                        },
                    })
                    return yield* this.compensate(current, actorId, 'partial')
                }
            }

            const finished = this.now()
            current = yield* this.saveExecution(current, actorId, {
                status: 'succeeded',
                finishedAt: finished,
                checkpoint: {
                    completed: true,
                    simulation: current.mode === 'drill',
                    at: finished.toISOString(),
                },
            })
            yield* this.writeAudit(
                current.organizationId,
                actorId,
                'failover.execution.succeeded',
                {
                    executionId: current.id,
                    mode: current.mode,
                    simulation: current.mode === 'drill',
                },
                { executionId: current.id }
            )
            return current
        })
    }

    create(
        input: CreateFailoverExecutionInput
    ): ReturnType<FailoverExecutionServiceShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const mode: FailoverExecutionMode = input.mode ?? 'live'
            const maxReplicationLagSeconds =
                input.maxReplicationLagSeconds ??
                DEFAULT_MAX_REPLICATION_LAG_SECONDS
            const normalized = {
                environmentId: input.environmentId ?? null,
                projectId: input.projectId ?? null,
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
                mode,
                maxReplicationLagSeconds,
            }
            const requestHash = requestHashOf({
                ...normalized,
                idempotencyKey: input.idempotencyKey,
            })
            const existing = yield* this.checkIdempotency(
                principal.organizationId,
                'create',
                input.idempotencyKey,
                requestHash
            )
            if (existing !== null) {
                if (existing.executionId === null) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'idempotency_conflict',
                            reason: 'That idempotency key is not bound to a failover execution.',
                            existingExecutionId: null,
                        })
                    )
                }
                return yield* this.loadExecutionView(
                    principal.organizationId,
                    existing.executionId
                )
            }
            if (input.fromRegion === input.toRegion) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'The source and target regions must differ.',
                    })
                )
            }
            const scopeKey = scopeKeyOf(
                principal.organizationId,
                normalized.environmentId
            )
            const active = yield* repo.findActiveExecution(
                principal.organizationId,
                scopeKey
            )
            if (active !== null) {
                return yield* Effect.fail(
                    new FailoverExecutionConflictError({
                        code: 'execution_in_progress',
                        reason: `An active failover execution (${active.id}, status ${active.status}) already exists for this tenant/environment.`,
                        existingExecutionId: active.id,
                    })
                )
            }

            const factsPort = yield* FailoverFactsPort
            const facts = yield* factsPort.readFacts({
                organizationId: principal.organizationId,
                environmentId: normalized.environmentId,
                projectId: normalized.projectId,
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
            })
            let switchAvailability: FailoverSwitchAvailability | null = null
            if (mode === 'live') {
                const switchPort = yield* FailoverSwitchPort
                switchAvailability = yield* switchPort
                    .availability({
                        organizationId: principal.organizationId,
                        environmentId: normalized.environmentId,
                        projectId: normalized.projectId,
                        fromRegion: input.fromRegion,
                        toRegion: input.toRegion,
                        facts,
                        maxReplicationLagSeconds,
                    })
                    .pipe(
                        Effect.catch((error) => {
                            const refusal = refusalFromError(error, {
                                code: 'dns_switch_unavailable',
                                dependency: 'global-dns-switch',
                                reason: 'No real global DNS/entry traffic switch capability is configured for live failover.',
                            })
                            return Effect.succeed({
                                available: false,
                                code: refusal.code,
                                dependency: refusal.dependency,
                                reason: refusal.reason,
                                manualPath: refusal.manualPath,
                            } satisfies FailoverSwitchAvailability)
                        })
                    )
            }
            const checkedAt = this.now().toISOString()
            const preflight = evaluatePreflight({
                mode,
                facts,
                switchAvailability,
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
                maxReplicationLagSeconds,
                checkedAt,
            })
            const refused = preflight.status === 'refused'
            const now = this.now()
            const executionRow = yield* repo.insertExecution({
                organizationId: principal.organizationId,
                scopeKey,
                environmentId: normalized.environmentId,
                projectId: normalized.projectId,
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
                mode,
                status: refused ? 'refused' : 'pending',
                simulation: mode === 'drill',
                idempotencyKey: input.idempotencyKey,
                plan: normalized,
                preflight: preflight,
                preflightStatus: preflight.status,
                refusalCode: preflight.refusal?.code ?? null,
                refusalDependency: preflight.refusal?.dependency ?? null,
                refusalManualPath: preflight.refusal?.manualPath ?? null,
                refusalReason: preflight.refusal?.reason ?? null,
                checkpoint: {},
                rowVersion: 1,
                createdBy: principal.actorId,
                updatedBy: principal.actorId,
                startedAt: null,
                finishedAt: refused ? now : null,
                createdAt: now,
                updatedAt: now,
            })

            yield* repo.insertSteps(
                preflight.steps.map((step, index) => ({
                    executionId: executionRow.id,
                    stepKey: `preflight:${step.key}`,
                    kind: 'preflight',
                    sequence: index,
                    status: step.status,
                    dependency: step.dependency,
                    idempotencyKey: `${executionRow.id}:preflight:${step.key}`,
                    attempts: 1,
                    simulation: mode === 'drill',
                    detail: step.detail,
                    output:
                        step.refusal === null ? {} : { refusal: step.refusal },
                    refusalCode: step.refusal?.code ?? null,
                    refusalDependency: step.refusal?.dependency ?? null,
                    refusalManualPath: step.refusal?.manualPath ?? null,
                    refusalReason: step.refusal?.reason ?? null,
                    startedAt: now,
                    finishedAt: now,
                    createdAt: now,
                    updatedAt: now,
                }))
            )
            if (!refused) {
                yield* repo.insertSteps(
                    FAILOVER_EXECUTION_STEP_PLAN.map(
                        (step): NewFleetFailoverExecutionStepRow => ({
                            executionId: executionRow.id,
                            stepKey: step.key,
                            kind: 'execution',
                            sequence: step.sequence,
                            status: 'pending',
                            dependency: step.dependency,
                            idempotencyKey: `${executionRow.id}:${step.key}`,
                            attempts: 0,
                            simulation: mode === 'drill',
                            detail: '',
                            output: {},
                            startedAt: null,
                            finishedAt: null,
                            createdAt: now,
                            updatedAt: now,
                        })
                    )
                )
            }
            yield* repo.insertIdempotency({
                organizationId: principal.organizationId,
                operation: 'create',
                idempotencyKey: input.idempotencyKey,
                requestHash,
                executionId: executionRow.id,
                drillId: null,
                createdAt: now,
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                refused
                    ? 'failover.execution.refused'
                    : 'failover.execution.created',
                {
                    executionId: executionRow.id,
                    mode,
                    simulation: mode === 'drill',
                    status: executionRow.status,
                    refusalCode: preflight.refusal?.code ?? null,
                    dependency: preflight.refusal?.dependency ?? null,
                },
                { executionId: executionRow.id }
            )
            if (refused && preflight.refusal !== null) {
                return yield* Effect.fail(
                    new FailoverPreflightRefusedError({
                        code: preflight.refusal.code,
                        dependency: preflight.refusal.dependency,
                        reason: preflight.refusal.reason,
                        manualPath: preflight.refusal.manualPath,
                        executionId: executionRow.id,
                    })
                )
            }
            const steps = yield* repo.listSteps(executionRow.id)
            return toExecutionView(executionRow, steps)
        })
    }

    start(
        input: FailoverExecutionActionInput
    ): ReturnType<FailoverExecutionServiceShape['start']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const requestHash = requestHashOf({
                executionId: input.executionId,
                idempotencyKey: input.idempotencyKey,
            })
            const existing = yield* this.checkIdempotency(
                principal.organizationId,
                'start',
                input.idempotencyKey,
                requestHash
            )
            if (existing !== null) {
                if (existing.executionId !== input.executionId) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'idempotency_conflict',
                            reason: 'That start idempotency key is bound to a different failover execution.',
                            existingExecutionId: existing.executionId,
                        })
                    )
                }
                return yield* this.loadExecutionView(
                    principal.organizationId,
                    input.executionId
                )
            }
            const row = yield* repo.findExecution(
                principal.organizationId,
                input.executionId
            )
            if (row === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That failover execution does not exist.',
                    })
                )
            }
            if (row.status === 'refused') {
                const refusal = refusalOfRow(row)
                return yield* Effect.fail(
                    new FailoverPreflightRefusedError({
                        code: refusal?.code ?? 'failover_refused',
                        dependency: refusal?.dependency ?? 'failover-preflight',
                        reason:
                            refusal?.reason ??
                            'The failover preflight refused this execution.',
                        manualPath: refusal?.manualPath ?? FAILOVER_RUNBOOK,
                        executionId: row.id,
                    })
                )
            }
            if (row.status !== 'pending') {
                return yield* Effect.fail(
                    new FailoverExecutionConflictError({
                        code: 'invalid_state',
                        reason: `Execution is ${row.status}; start requires pending.`,
                        existingExecutionId: row.id,
                    })
                )
            }
            const now = this.now()
            yield* repo.insertIdempotency({
                organizationId: principal.organizationId,
                operation: 'start',
                idempotencyKey: input.idempotencyKey,
                requestHash,
                executionId: row.id,
                drillId: null,
                createdAt: now,
            })
            const running = yield* this.saveExecution(row, principal.actorId, {
                status: 'running',
                startedAt: now,
                checkpoint: {
                    phase: 'running',
                    simulation: row.mode === 'drill',
                    at: now.toISOString(),
                },
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'failover.execution.started',
                {
                    executionId: row.id,
                    mode: row.mode,
                    simulation: row.mode === 'drill',
                },
                { executionId: row.id }
            )
            const finalRow = yield* this.executeSteps(
                running,
                principal.actorId
            )
            return yield* this.loadExecutionView(
                principal.organizationId,
                finalRow.id
            )
        })
    }

    resume(
        input: FailoverExecutionActionInput
    ): ReturnType<FailoverExecutionServiceShape['resume']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const requestHash = requestHashOf({
                executionId: input.executionId,
                idempotencyKey: input.idempotencyKey,
            })
            const existing = yield* this.checkIdempotency(
                principal.organizationId,
                'resume',
                input.idempotencyKey,
                requestHash
            )
            if (existing !== null) {
                if (existing.executionId !== input.executionId) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'idempotency_conflict',
                            reason: 'That resume idempotency key is bound to a different failover execution.',
                            existingExecutionId: existing.executionId,
                        })
                    )
                }
                return yield* this.loadExecutionView(
                    principal.organizationId,
                    input.executionId
                )
            }
            const row = yield* repo.findExecution(
                principal.organizationId,
                input.executionId
            )
            if (row === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That failover execution does not exist.',
                    })
                )
            }
            if (row.status === 'refused') {
                const refusal = refusalOfRow(row)
                return yield* Effect.fail(
                    new FailoverPreflightRefusedError({
                        code: refusal?.code ?? 'failover_refused',
                        dependency: refusal?.dependency ?? 'failover-preflight',
                        reason:
                            refusal?.reason ??
                            'The failover preflight refused this execution.',
                        manualPath: refusal?.manualPath ?? FAILOVER_RUNBOOK,
                        executionId: row.id,
                    })
                )
            }
            if (row.status !== 'pending' && row.status !== 'running') {
                return yield* Effect.fail(
                    new FailoverExecutionConflictError({
                        code: 'invalid_state',
                        reason: `Execution is ${row.status}; only pending or running executions can be resumed.`,
                        existingExecutionId: row.id,
                    })
                )
            }
            const now = this.now()
            yield* repo.insertIdempotency({
                organizationId: principal.organizationId,
                operation: 'resume',
                idempotencyKey: input.idempotencyKey,
                requestHash,
                executionId: row.id,
                drillId: null,
                createdAt: now,
            })
            let current = row
            if (row.status === 'pending') {
                current = yield* this.saveExecution(row, principal.actorId, {
                    status: 'running',
                    startedAt: now,
                    checkpoint: {
                        phase: 'running',
                        resumed: true,
                        at: now.toISOString(),
                    },
                })
            }
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'failover.execution.resumed',
                {
                    executionId: row.id,
                    fromStatus: row.status,
                    simulation: row.mode === 'drill',
                },
                { executionId: row.id }
            )
            const finalRow = yield* this.executeSteps(
                current,
                principal.actorId
            )
            return yield* this.loadExecutionView(
                principal.organizationId,
                finalRow.id
            )
        })
    }

    rollback(
        input: FailoverExecutionActionInput
    ): ReturnType<FailoverExecutionServiceShape['rollback']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const requestHash = requestHashOf({
                executionId: input.executionId,
                idempotencyKey: input.idempotencyKey,
            })
            const existing = yield* this.checkIdempotency(
                principal.organizationId,
                'rollback',
                input.idempotencyKey,
                requestHash
            )
            if (existing !== null) {
                if (existing.executionId !== input.executionId) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'idempotency_conflict',
                            reason: 'That rollback idempotency key is bound to a different failover execution.',
                            existingExecutionId: existing.executionId,
                        })
                    )
                }
                return yield* this.loadExecutionView(
                    principal.organizationId,
                    input.executionId
                )
            }
            const row = yield* repo.findExecution(
                principal.organizationId,
                input.executionId
            )
            if (row === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That failover execution does not exist.',
                    })
                )
            }
            const rollbackable: readonly FailoverExecutionStatus[] = [
                'succeeded',
                'partial',
                'failed',
                'rollback_failed',
                'rolled_back',
            ]
            if (!rollbackable.includes(row.status)) {
                return yield* Effect.fail(
                    new FailoverExecutionConflictError({
                        code: 'invalid_state',
                        reason: `Execution is ${row.status}; rollback requires a completed or partially failed execution.`,
                        existingExecutionId: row.id,
                    })
                )
            }
            const now = this.now()
            yield* repo.insertIdempotency({
                organizationId: principal.organizationId,
                operation: 'rollback',
                idempotencyKey: input.idempotencyKey,
                requestHash,
                executionId: row.id,
                drillId: null,
                createdAt: now,
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'failover.execution.rollback_requested',
                {
                    executionId: row.id,
                    fromStatus: row.status,
                    simulation: row.mode === 'drill',
                },
                { executionId: row.id }
            )
            if (row.status === 'rolled_back') {
                return yield* this.loadExecutionView(
                    principal.organizationId,
                    row.id
                )
            }
            const finalRow = yield* this.compensate(
                row,
                principal.actorId,
                'rollback_failed'
            )
            return yield* this.loadExecutionView(
                principal.organizationId,
                finalRow.id
            )
        })
    }

    list(
        query: FailoverExecutionListQuery
    ): ReturnType<FailoverExecutionServiceShape['list']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const limit = Math.min(200, Math.max(1, query.limit ?? 50))
            const rows = yield* repo.listExecutions({
                organizationId: principal.organizationId,
                environmentId: query.environmentId,
                mode: query.mode,
                status: query.status,
                limit,
            })
            const items: FailoverExecution[] = []
            for (const row of rows) {
                const steps = yield* repo.listSteps(row.id)
                items.push(toExecutionView(row, steps))
            }
            return items
        })
    }

    get(executionId: string): ReturnType<FailoverExecutionServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            return yield* this.loadExecutionView(
                principal.organizationId,
                executionId
            )
        })
    }

    createDrill(
        input: CreateFailoverDrillInput
    ): ReturnType<FailoverExecutionServiceShape['createDrill']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const requestHash = requestHashOf({
                environmentId: input.environmentId ?? null,
                projectId: input.projectId ?? null,
                scenario: input.scenario,
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
                checklist: input.checklist ?? null,
                notes: input.notes ?? '',
                idempotencyKey: input.idempotencyKey,
            })
            const existing = yield* this.checkIdempotency(
                principal.organizationId,
                'drill_create',
                input.idempotencyKey,
                requestHash
            )
            if (existing !== null) {
                if (existing.drillId === null) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'idempotency_conflict',
                            reason: 'That idempotency key is not bound to a game-day drill.',
                            existingExecutionId: null,
                        })
                    )
                }
                return yield* this.loadDrillView(
                    principal.organizationId,
                    existing.drillId
                )
            }
            if (input.fromRegion === input.toRegion) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'The source and target regions must differ.',
                    })
                )
            }
            const now = this.now()
            const drill = yield* repo.insertDrill({
                organizationId: principal.organizationId,
                environmentId: input.environmentId ?? null,
                projectId: input.projectId ?? null,
                scenario: input.scenario,
                simulation: true,
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
                status: 'planned',
                checklist: [...(input.checklist ?? DEFAULT_DRILL_CHECKLIST)],
                notes: input.notes ?? '',
                results: {},
                idempotencyKey: input.idempotencyKey,
                createdBy: principal.actorId,
                executionId: null,
                createdAt: now,
                updatedAt: now,
            })
            yield* repo.insertIdempotency({
                organizationId: principal.organizationId,
                operation: 'drill_create',
                idempotencyKey: input.idempotencyKey,
                requestHash,
                executionId: null,
                drillId: drill.id,
                createdAt: now,
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'failover.drill.created',
                {
                    drillId: drill.id,
                    simulation: true,
                    scenario: drill.scenario,
                },
                { drillId: drill.id }
            )
            return toDrillView(drill)
        })
    }

    runDrill(
        input: RunFailoverDrillInput
    ): ReturnType<FailoverExecutionServiceShape['runDrill']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const requestHash = requestHashOf({
                drillId: input.drillId,
                idempotencyKey: input.idempotencyKey,
            })
            const existing = yield* this.checkIdempotency(
                principal.organizationId,
                'drill_run',
                input.idempotencyKey,
                requestHash
            )
            if (existing !== null) {
                if (existing.drillId !== input.drillId) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'idempotency_conflict',
                            reason: 'That drill-run idempotency key is bound to a different game-day drill.',
                            existingDrillId: existing.drillId,
                            existingExecutionId: existing.executionId,
                        })
                    )
                }
                return yield* this.loadDrillView(
                    principal.organizationId,
                    input.drillId
                )
            }
            const drill = yield* repo.findDrill(
                principal.organizationId,
                input.drillId
            )
            if (drill === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That game-day drill does not exist.',
                    })
                )
            }
            if (drill.status !== 'planned') {
                return yield* Effect.fail(
                    new FailoverExecutionConflictError({
                        code: 'invalid_state',
                        reason: `Game-day drill is ${drill.status}; only planned drills can run.`,
                        existingExecutionId: drill.executionId,
                        existingDrillId: drill.id,
                    })
                )
            }
            const started = this.now()
            yield* repo.updateDrill({
                organizationId: principal.organizationId,
                id: drill.id,
                patch: { status: 'running', updatedAt: started },
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                'failover.drill.started',
                { drillId: drill.id, simulation: true },
                { drillId: drill.id }
            )

            let executionId: string | null
            let executionStatus: FailoverExecutionStatus
            let executionSteps: FailoverStep[] = []
            let refusal: FailoverRefusal | null
            const internalKey = `drill:${drill.id}`
            const created = yield* this.create({
                environmentId: drill.environmentId,
                projectId: drill.projectId,
                fromRegion: drill.fromRegion,
                toRegion: drill.toRegion,
                mode: 'drill',
                idempotencyKey: internalKey.slice(0, 200),
            }).pipe(
                Effect.match({
                    onFailure: (error) => ({
                        ok: false as const,
                        error,
                    }),
                    onSuccess: (value) => ({
                        ok: true as const,
                        value,
                    }),
                })
            )
            if (!created.ok) {
                const error = created.error
                if (error instanceof FailoverPreflightRefusedError) {
                    executionId = error.executionId
                    executionStatus = 'refused'
                    refusal = {
                        code: error.code,
                        dependency: error.dependency,
                        reason: error.reason,
                        manualPath: error.manualPath,
                    }
                    if (executionId !== null) {
                        const execution = yield* this.loadExecutionView(
                            principal.organizationId,
                            executionId
                        )
                        executionSteps = execution.steps
                    }
                } else {
                    return yield* Effect.fail(error)
                }
            } else {
                const execution = created.value
                executionId = execution.id
                const row = yield* repo.findExecution(
                    principal.organizationId,
                    execution.id
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'The drill execution row disappeared.',
                        })
                    )
                }
                const now = this.now()
                const running = yield* this.saveExecution(
                    row,
                    principal.actorId,
                    {
                        status: 'running',
                        startedAt: now,
                        checkpoint: {
                            phase: 'drill',
                            simulation: true,
                            at: now.toISOString(),
                        },
                    }
                )
                yield* this.writeAudit(
                    principal.organizationId,
                    principal.actorId,
                    'failover.drill.execution_started',
                    {
                        drillId: drill.id,
                        executionId: row.id,
                        simulation: true,
                    },
                    { drillId: drill.id, executionId: row.id }
                )
                const finalRow = yield* this.executeSteps(
                    running,
                    principal.actorId
                )
                executionStatus = finalRow.status
                const finalView = yield* this.loadExecutionView(
                    principal.organizationId,
                    finalRow.id
                )
                executionSteps = finalView.steps
                refusal = finalView.refusal
            }

            const drillStatus: FailoverDrillStatus =
                executionStatus === 'succeeded'
                    ? 'completed'
                    : executionStatus === 'refused'
                      ? 'blocked'
                      : 'failed'
            const finished = this.now()
            const results: Record<string, unknown> = {
                simulation: true,
                executionId,
                executionStatus,
                refusal,
                steps: executionSteps.map((step) => ({
                    stepKey: step.stepKey,
                    kind: step.kind,
                    status: step.status,
                    simulation: step.simulation,
                    detail: step.detail,
                    refusal: step.refusal,
                })),
            }
            const updated = yield* repo.updateDrill({
                organizationId: principal.organizationId,
                id: drill.id,
                patch: {
                    status: drillStatus,
                    executionId,
                    results,
                    updatedAt: finished,
                },
            })
            yield* repo.insertIdempotency({
                organizationId: principal.organizationId,
                operation: 'drill_run',
                idempotencyKey: input.idempotencyKey,
                requestHash,
                executionId,
                drillId: drill.id,
                createdAt: finished,
            })
            yield* this.writeAudit(
                principal.organizationId,
                principal.actorId,
                drillStatus === 'completed'
                    ? 'failover.drill.completed'
                    : drillStatus === 'blocked'
                      ? 'failover.drill.blocked'
                      : 'failover.drill.failed',
                {
                    drillId: drill.id,
                    executionId,
                    executionStatus,
                    simulation: true,
                    refusalCode: refusal?.code ?? null,
                },
                { drillId: drill.id, executionId }
            )
            if (updated === null) {
                return yield* Effect.fail(
                    new FailoverExecutionConflictError({
                        code: 'drill_update_conflict',
                        reason: 'The game-day drill row disappeared while running.',
                        existingExecutionId: executionId,
                        existingDrillId: drill.id,
                    })
                )
            }
            return toDrillView(updated)
        })
    }

    listDrills(
        query: FailoverDrillListQuery
    ): ReturnType<FailoverExecutionServiceShape['listDrills']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            const repo = yield* FailoverExecutionRepository
            const limit = Math.min(200, Math.max(1, query.limit ?? 50))
            const rows = yield* repo.listDrills({
                organizationId: principal.organizationId,
                environmentId: query.environmentId,
                status: query.status,
                limit,
            })
            return rows.map(toDrillView)
        })
    }

    getDrill(
        drillId: string
    ): ReturnType<FailoverExecutionServiceShape['getDrill']> {
        return Effect.gen({ self: this }, function* () {
            const principal = yield* this.principal()
            return yield* this.loadDrillView(principal.organizationId, drillId)
        })
    }
}

export class FailoverExecutionService extends Context.Service<
    FailoverExecutionService,
    FailoverExecutionServiceShape
>()('fleet/FailoverExecutionService') {
    static readonly live = FailoverExecutionServiceImpl
}
