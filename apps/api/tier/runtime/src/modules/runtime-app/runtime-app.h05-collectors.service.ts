import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeMetricCollector,
    RuntimeMetricCollectorId,
    RuntimeMetricCollectorRun,
    RuntimeMetricCollectorRunInput,
    RuntimeMetricCollectorRunResult,
    RuntimeMetricCollectors,
} from '@deployer/runtime-app-contracts/modules/collectors/index'

import type { RuntimeCollectorsServiceRequirements } from '../observability/collectors/collectors.service'
import { RuntimeCollectorsService } from '../observability/collectors/collectors.service'
import { MetricHistoryService } from '../observability/metrics-history/metric-history.service'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03Error,
} from './runtime-app.g03.errors'
import {
    RUNTIME_APP_H05_COLLECTOR_DEFINITIONS,
    RuntimeAppH05CollectorExecutionPort,
    isRuntimeAppH05CollectorId,
    validateCollectorRunAt,
    type CollectorExecutionOutcome,
    type CollectorInspection,
} from './runtime-app.h05-collectors.rules'
import {
    RuntimeAppH05CollectorsRepository,
    type CollectorRunView,
    type CollectorStateView,
    type MetricHistoryRunView,
    type MetricHistoryStateView,
} from './runtime-app.h05-collectors.repository'

export type RuntimeAppH05CollectorsServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeAppH05CollectorsServiceRequirements =
    | RuntimeAppH05CollectorsRepository
    | RuntimeAppH05CollectorExecutionPort
    | RuntimeCollectorsServiceRequirements
    | RuntimeCollectorsService
    | MetricHistoryService

export type RuntimeAppH05CollectorsServiceShape = {
    readonly list: () => Effect.Effect<
        RuntimeMetricCollectors,
        RuntimeAppG03Error,
        RuntimeAppH05CollectorsServiceRequirements
    >
    readonly run: (
        claims: WorkloadAssertionClaims,
        collectorId: string,
        input?: RuntimeMetricCollectorRunInput
    ) => Effect.Effect<
        RuntimeMetricCollectorRunResult,
        RuntimeAppG03Error,
        RuntimeAppH05CollectorsServiceRequirements
    >
}

function storeUnavailable(): RuntimeAppG03UnavailableError {
    return new RuntimeAppG03UnavailableError(
        'runtime_store_unavailable',
        'Runtime collector store is unavailable',
        { dependency: 'platform-database' }
    )
}

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03Error> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03UnavailableError
                ? cause
                : storeUnavailable(),
    })
}

function lastRunFromMetricHistory(
    run: MetricHistoryRunView | null
): RuntimeMetricCollector['lastRun'] {
    if (run === null) return null
    return {
        status: run.status,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        counts: {
            samples: run.samples,
            rollups: run.rollups,
            pruned: run.prunedRaw + run.prunedRollups,
        },
        error: run.error,
        refusalReason: run.refusalReason,
        dependency: run.dependency,
    }
}

function lastRunFromCollector(
    run: CollectorRunView | null
): RuntimeMetricCollector['lastRun'] {
    if (run === null) return null
    const counts = run.counts
    const mappedCounts = {
        ...(typeof counts.samples === 'number'
            ? { samples: counts.samples }
            : {}),
        ...(typeof counts.logs === 'number' ? { logs: counts.logs } : {}),
        ...(typeof counts.skipped === 'number'
            ? { skipped: counts.skipped }
            : {}),
        ...(typeof counts.failed === 'number' ? { failed: counts.failed } : {}),
    }
    return {
        status: run.status,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        counts: mappedCounts,
        error: run.error,
        refusalReason: run.refusalReason,
        dependency: run.dependency,
    }
}

function stateOfMetricHistory(
    state: MetricHistoryStateView | null
): NonNullable<RuntimeMetricCollector['state']> {
    return {
        checkpoint: state?.checkpoint ?? null,
        leaseOwner: state?.leaseOwner ?? null,
        leaseExpiresAt: state?.leaseExpiresAt?.toISOString() ?? null,
        lastSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
        lastError: state?.lastError ?? null,
    }
}

function stateOfCollector(
    state: CollectorStateView | undefined
): NonNullable<RuntimeMetricCollector['state']> {
    return {
        cursor: state?.cursor ?? null,
        checkpoint: state?.checkpoint ?? null,
        leaseOwner: state?.leaseOwner ?? null,
        leaseExpiresAt: state?.leaseExpiresAt?.toISOString() ?? null,
        lastSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
        lastError: state?.lastError ?? null,
    }
}

function runViewOfOutcome(
    outcome: CollectorExecutionOutcome
): RuntimeMetricCollectorRun {
    return {
        id: outcome.runId,
        status: outcome.status,
        startedAt: outcome.startedAt,
        finishedAt: outcome.finishedAt,
        counts: outcome.counts,
        error: outcome.error,
        refusalReason: outcome.refusalReason,
        dependency: outcome.dependency,
    }
}

export class RuntimeAppH05CollectorsService extends Context.Service<
    RuntimeAppH05CollectorsService,
    RuntimeAppH05CollectorsServiceShape
>()('runtime/RuntimeAppH05CollectorsService') {
    static readonly live = class RuntimeAppH05CollectorsServiceImpl implements RuntimeAppH05CollectorsServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppH05CollectorsServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private audit(
            claims: WorkloadAssertionClaims,
            collectorId: RuntimeMetricCollectorId,
            outcome: CollectorExecutionOutcome,
            auditOutcome: 'allowed' | 'denied' | 'failed',
            reason: string | null
        ): Effect.Effect<
            void,
            RuntimeAppG03Error,
            RuntimeAppH05CollectorsRepository
        > {
            return Effect.gen(function* () {
                const repo = yield* RuntimeAppH05CollectorsRepository
                yield* attemptStore(() =>
                    repo.insertAudit({
                        claims,
                        action: 'metrics.collector.run',
                        resourceType: 'runtime_metric_collector',
                        resourceId: collectorId,
                        outcome: auditOutcome,
                        reason,
                        metadata: {
                            collectorId,
                            status: outcome.status,
                            counts: outcome.counts,
                            error: outcome.error,
                            refusalReason: outcome.refusalReason,
                            dependency: outcome.dependency,
                            manualPath: outcome.manualPath,
                        },
                    })
                )
            })
        }

        list(): ReturnType<RuntimeAppH05CollectorsServiceShape['list']> {
            const self = this
            return Effect.gen(function* () {
                const repo = yield* RuntimeAppH05CollectorsRepository
                const port = yield* RuntimeAppH05CollectorExecutionPort
                const generatedAt = self.now().toISOString()
                const states = yield* attemptStore(() =>
                    repo.listCollectorStates()
                )
                const runs = yield* attemptStore(() =>
                    repo.listLatestCollectorRuns()
                )
                const metricHistoryState = yield* attemptStore(() =>
                    repo.getMetricHistoryState()
                )
                const metricHistoryRun = yield* attemptStore(() =>
                    repo.getLatestMetricHistoryRun()
                )
                const statesBy = new Map(
                    states.map((state) => [state.collectorId, state] as const)
                )
                const runsBy = new Map<string, CollectorRunView>()
                for (const run of runs) {
                    if (!runsBy.has(run.collectorId)) {
                        runsBy.set(run.collectorId, run)
                    }
                }
                const collectors: RuntimeMetricCollector[] = []
                for (const definition of RUNTIME_APP_H05_COLLECTOR_DEFINITIONS) {
                    const inspectionResult = yield* port
                        .inspect(definition.id)
                        .pipe(Effect.result)
                    const inspection: CollectorInspection =
                        inspectionResult._tag === 'Success'
                            ? inspectionResult.success
                            : { availability: 'unavailable' }
                    const state =
                        definition.id === 'metric-history'
                            ? undefined
                            : statesBy.get(definition.id)
                    const refused =
                        inspection.availability === 'refused' ||
                        (inspection.availability === 'not_checked' &&
                            state?.refusalReason ===
                                'collector_dependency_missing')
                    const dependency = refused
                        ? (inspection.dependency ?? state?.dependency ?? null)
                        : null
                    const manualPath = refused
                        ? (inspection.manualPath ?? state?.manualPath ?? null)
                        : null
                    const refusalReason = refused
                        ? (inspection.refusalReason ??
                          state?.refusalReason ??
                          'collector_dependency_missing')
                        : null
                    const lastRun =
                        definition.id === 'metric-history'
                            ? lastRunFromMetricHistory(metricHistoryRun)
                            : lastRunFromCollector(
                                  runsBy.get(definition.id) ?? null
                              )
                    const stateView =
                        definition.id === 'metric-history'
                            ? stateOfMetricHistory(metricHistoryState)
                            : stateOfCollector(state)
                    collectors.push({
                        id: definition.id,
                        provider: definition.provider,
                        kind: definition.kind,
                        enabled: state?.enabled ?? true,
                        availability: inspection.availability,
                        ...(dependency === null ? {} : { dependency }),
                        ...(manualPath === null ? {} : { manualPath }),
                        ...(refusalReason === null ? {} : { refusalReason }),
                        lastRun,
                        state: stateView,
                    })
                }
                return { collectors, generatedAt }
            })
        }

        run(
            claims: WorkloadAssertionClaims,
            collectorId: string,
            input: RuntimeMetricCollectorRunInput = {}
        ): ReturnType<RuntimeAppH05CollectorsServiceShape['run']> {
            const self = this
            return Effect.gen(function* () {
                if (!isRuntimeAppH05CollectorId(collectorId)) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_collector',
                            `Unknown collector '${collectorId}'`
                        )
                    )
                }
                const checked = validateCollectorRunAt(input.at, self.now())
                if (!checked.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            checked.reason,
                            checked.message
                        )
                    )
                }
                const port = yield* RuntimeAppH05CollectorExecutionPort
                const outcomeEffect: Effect.Effect<
                    CollectorExecutionOutcome,
                    unknown,
                    | MetricHistoryService
                    | RuntimeCollectorsService
                    | RuntimeCollectorsServiceRequirements
                > =
                    collectorId === 'metric-history'
                        ? port.tickMetricHistory(checked.at)
                        : port.tickProvider(collectorId, checked.at)
                const outcomeResult = yield* outcomeEffect.pipe(Effect.result)
                if (outcomeResult._tag === 'Failure') {
                    const failure = outcomeResult.failure
                    const message =
                        failure instanceof Error
                            ? failure.message.slice(0, 500)
                            : String(failure).slice(0, 500)
                    yield* self.audit(
                        claims,
                        collectorId,
                        {
                            status: 'failed',
                            counts: {},
                            startedAt: checked.at.toISOString(),
                            finishedAt: checked.at.toISOString(),
                            error: message,
                            refusalReason: null,
                            dependency: null,
                            manualPath: null,
                            leaseConflict: false,
                            upstreamFailed: false,
                            runId: null,
                        },
                        'failed',
                        'collector_run_failed'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            'collector_run_failed',
                            'Collector run failed',
                            {
                                collectorId,
                                retryable: true,
                                error: message,
                            }
                        )
                    )
                }
                const outcome = outcomeResult.success
                if (outcome.leaseConflict) {
                    yield* self.audit(
                        claims,
                        collectorId,
                        outcome,
                        'failed',
                        'collector_lease_conflict'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'collector_lease_conflict',
                            'Collector lease is held by another runner'
                        )
                    )
                }
                if (
                    outcome.status === 'refused' ||
                    outcome.refusalReason === 'collector_dependency_missing'
                ) {
                    const reason =
                        outcome.refusalReason ?? 'collector_dependency_missing'
                    yield* self.audit(
                        claims,
                        collectorId,
                        outcome,
                        'denied',
                        reason
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            reason,
                            'Collector dependency is missing',
                            {
                                collectorId,
                                dependency: outcome.dependency,
                                manualPath: outcome.manualPath,
                                retryable: false,
                            }
                        )
                    )
                }
                if (outcome.status === 'failed') {
                    const reason = outcome.upstreamFailed
                        ? 'collector_upstream_failed'
                        : 'collector_run_failed'
                    yield* self.audit(
                        claims,
                        collectorId,
                        outcome,
                        'failed',
                        reason
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            reason,
                            'Collector run failed',
                            {
                                collectorId,
                                dependency: outcome.dependency,
                                manualPath: outcome.manualPath,
                                retryable: true,
                            }
                        )
                    )
                }
                yield* self.audit(
                    claims,
                    collectorId,
                    outcome,
                    'allowed',
                    outcome.error
                )
                const listed = yield* self.list()
                const collector = listed.collectors.find(
                    (candidate) => candidate.id === collectorId
                )
                if (collector === undefined) {
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            'collector_view_unavailable',
                            'Collector state is unavailable after the run'
                        )
                    )
                }
                return {
                    run: runViewOfOutcome(outcome),
                    collector,
                }
            })
        }
    }
}
