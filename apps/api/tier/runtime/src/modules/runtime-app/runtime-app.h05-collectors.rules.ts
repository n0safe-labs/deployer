import { Context, Effect } from 'effect'

import type {
    RuntimeMetricCollector,
    RuntimeMetricCollectorId,
    RuntimeMetricCollectorRun,
} from '@deployer/runtime-app-contracts/modules/collectors/index'

import {
    RuntimeCollectorsService,
    type CollectorTickOutcome,
    type RuntimeCollectorsServiceRequirements,
} from '../observability/collectors/collectors.service'
import {
    MetricHistoryService,
    type MetricHistoryTickResult,
} from '../observability/metrics-history/metric-history.service'

export const H05_COLLECTOR_DELEGATED_REASON =
    'the node agent signs the short-lived workload delegation assertion; this domain verifies its signature, audience, expiry, request/trace binding and required metrics scope, then lists platform-wide collector runtime state or triggers one bounded collector tick and audits it against the caller tenant'

export const RUNTIME_APP_H05_COLLECTOR_IDS: readonly RuntimeMetricCollectorId[] =
    [
        'metric-history',
        'kubernetes-logs',
        'kubernetes-metrics',
        'nomad-logs',
        'nomad-metrics',
    ]

export type RuntimeAppH05CollectorDefinition = {
    readonly id: RuntimeMetricCollectorId
    readonly provider: 'runtime' | 'kubernetes' | 'nomad'
    readonly kind: 'history' | 'logs' | 'metrics'
}

export const RUNTIME_APP_H05_COLLECTOR_DEFINITIONS: readonly RuntimeAppH05CollectorDefinition[] =
    [
        { id: 'metric-history', provider: 'runtime', kind: 'history' },
        { id: 'kubernetes-logs', provider: 'kubernetes', kind: 'logs' },
        {
            id: 'kubernetes-metrics',
            provider: 'kubernetes',
            kind: 'metrics',
        },
        { id: 'nomad-logs', provider: 'nomad', kind: 'logs' },
        { id: 'nomad-metrics', provider: 'nomad', kind: 'metrics' },
    ]

export function isRuntimeAppH05CollectorId(
    value: string
): value is RuntimeMetricCollectorId {
    return RUNTIME_APP_H05_COLLECTOR_IDS.includes(
        value as RuntimeMetricCollectorId
    )
}

export const COLLECTOR_RUN_MAX_TIME_SKEW_MS = 5 * 60_000

export function validateCollectorRunAt(
    raw: string | undefined,
    now: Date
):
    | { readonly ok: true; readonly at: Date }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (raw === undefined) return { ok: true, at: now }
    const parsed = new Date(raw)
    if (Number.isNaN(parsed.getTime())) {
        return {
            ok: false,
            reason: 'invalid_collector_run_time',
            message: 'Collector run time must be an ISO timestamp',
        }
    }
    if (
        Math.abs(parsed.getTime() - now.getTime()) >
        COLLECTOR_RUN_MAX_TIME_SKEW_MS
    ) {
        return {
            ok: false,
            reason: 'collector_run_time_skew',
            message: `Collector run time must be within ${String(COLLECTOR_RUN_MAX_TIME_SKEW_MS / 60_000)} minutes of the server clock`,
        }
    }
    return { ok: true, at: parsed }
}

export type CollectorInspection = {
    readonly availability:
        'available' | 'unavailable' | 'refused' | 'not_checked'
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly refusalReason?: string | null
}

export type CollectorExecutionOutcome = {
    readonly status: RuntimeMetricCollectorRun['status']
    readonly counts: NonNullable<RuntimeMetricCollectorRun['counts']>
    readonly startedAt: string
    readonly finishedAt: string
    readonly error: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly leaseConflict: boolean
    readonly upstreamFailed: boolean
    readonly runId: string | null
}

export type RuntimeAppH05CollectorExecutionPortShape = {
    readonly inspect: (
        collectorId: RuntimeMetricCollectorId
    ) => Effect.Effect<
        CollectorInspection,
        never,
        RuntimeCollectorsServiceRequirements | RuntimeCollectorsService
    >
    readonly tickMetricHistory: (
        at: Date
    ) => Effect.Effect<CollectorExecutionOutcome, unknown, MetricHistoryService>
    readonly tickProvider: (
        collectorId: Exclude<RuntimeMetricCollectorId, 'metric-history'>,
        at: Date
    ) => Effect.Effect<
        CollectorExecutionOutcome,
        unknown,
        RuntimeCollectorsService | RuntimeCollectorsServiceRequirements
    >
}

export function outcomeFromMetricHistoryTick(
    result: MetricHistoryTickResult
): CollectorExecutionOutcome {
    return {
        status: result.status,
        counts: {
            samples: result.samples,
            rollups: result.rollups,
            pruned: result.prunedRaw + result.prunedRollups,
        },
        startedAt: result.at,
        finishedAt: result.at,
        error: result.error,
        refusalReason: null,
        dependency: null,
        manualPath: null,
        leaseConflict: result.status === 'skipped' && result.skipped,
        upstreamFailed: false,
        runId: result.runId,
    }
}

export function outcomeFromCollectorTick(
    result: CollectorTickOutcome
): CollectorExecutionOutcome {
    return {
        status: result.status,
        counts: {
            logs: result.counts.logs,
            samples: result.counts.samples,
            skipped: result.counts.skipped,
            failed: result.counts.failed,
        },
        startedAt: result.startedAt,
        finishedAt: result.finishedAt,
        error: result.error,
        refusalReason: result.refusalReason,
        dependency: result.dependency,
        manualPath: result.manualPath,
        leaseConflict: result.leaseConflict,
        upstreamFailed: result.upstreamFailed,
        runId: result.runId,
    }
}

export class RuntimeAppH05CollectorExecutionPort extends Context.Service<
    RuntimeAppH05CollectorExecutionPort,
    RuntimeAppH05CollectorExecutionPortShape
>()('runtime/RuntimeAppH05CollectorExecutionPort') {
    static readonly live = class RuntimeAppH05CollectorExecutionPortImpl implements RuntimeAppH05CollectorExecutionPortShape {
        inspect(
            collectorId: RuntimeMetricCollectorId
        ): ReturnType<RuntimeAppH05CollectorExecutionPortShape['inspect']> {
            if (collectorId === 'metric-history') {
                return Effect.succeed({ availability: 'available' as const })
            }
            return Effect.gen(function* () {
                const collectors = yield* RuntimeCollectorsService
                return yield* collectors.availability(collectorId)
            })
        }

        tickMetricHistory(
            at: Date
        ): ReturnType<
            RuntimeAppH05CollectorExecutionPortShape['tickMetricHistory']
        > {
            return Effect.gen(function* () {
                const history = yield* MetricHistoryService
                const result = yield* history.tick(at)
                return outcomeFromMetricHistoryTick(result)
            })
        }

        tickProvider(
            collectorId: Exclude<RuntimeMetricCollectorId, 'metric-history'>,
            at: Date
        ): ReturnType<
            RuntimeAppH05CollectorExecutionPortShape['tickProvider']
        > {
            return Effect.gen(function* () {
                const collectors = yield* RuntimeCollectorsService
                const result = yield* collectors.tick(collectorId, { at })
                return outcomeFromCollectorTick(result)
            })
        }
    }
}

export type RuntimeMetricCollectorView = RuntimeMetricCollector
