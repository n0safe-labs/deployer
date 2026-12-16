import { Context, Effect } from 'effect'

import type {
    ServiceMetricHistory,
    ServiceMetricHistoryQuery,
} from '@deployer/runtime-contracts/modules/observability/metrics-history'

import { MetricHistoryRepository } from './metric-history.repository'
import {
    SERVICE_METRIC_BUCKET_SECONDS,
    SERVICE_METRIC_RAW_RETENTION_HOURS,
    SERVICE_METRIC_ROLLUP_RETENTION_DAYS,
    metricHistoryStatusOf,
    metricHistoryWindow,
    type MetricHistorySource,
} from './metric-history.model'

export type MetricHistoryCollectResult = {
    readonly samples: number
    readonly rollups: number
    readonly prunedRaw: number
    readonly prunedRollups: number
    readonly at: string
}

export type MetricHistoryServiceOptions = {
    readonly now?: () => Date
    readonly rawRetentionHours?: number
    readonly rollupRetentionDays?: number
    readonly bucketSeconds?: number
}

export type MetricHistoryServiceShape = {
    readonly collectOnce: (
        at?: Date
    ) => Effect.Effect<MetricHistoryCollectResult, unknown>
    readonly recomputeRollups: (at?: Date) => Effect.Effect<number, unknown>
    readonly prune: (
        at?: Date
    ) => Effect.Effect<
        { readonly raw: number; readonly rollups: number },
        unknown
    >
    readonly query: (
        query: ServiceMetricHistoryQuery
    ) => Effect.Effect<ServiceMetricHistory, unknown>
}

export class MetricHistoryService extends Context.Service<
    MetricHistoryService,
    MetricHistoryServiceShape
>()('runtime/MetricHistoryService') {
    static readonly live = class MetricHistoryServiceImpl implements MetricHistoryServiceShape {
        constructor(
            private readonly repository: MetricHistoryRepository,
            private readonly options: MetricHistoryServiceOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private window(at: Date) {
            return metricHistoryWindow(at, {
                rawRetentionHours:
                    this.options.rawRetentionHours ??
                    SERVICE_METRIC_RAW_RETENTION_HOURS,
                rollupRetentionDays:
                    this.options.rollupRetentionDays ??
                    SERVICE_METRIC_ROLLUP_RETENTION_DAYS,
            })
        }

        private bucketSeconds(): number {
            return Math.max(
                1,
                Math.trunc(
                    this.options.bucketSeconds ?? SERVICE_METRIC_BUCKET_SECONDS
                )
            )
        }

        /**
         * One real collection tick: copy measured service samples, recompute
         * rollups idempotently, then prune rows past the retention window.
         */
        collectOnce(
            at: Date = this.now()
        ): ReturnType<MetricHistoryServiceShape['collectOnce']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const window = this.window(at)
                    const samples = await this.repository.collectSamples({
                        at,
                        since: window.rawCutoff,
                        expiresAt: window.rawExpiresAt,
                    })
                    signal.throwIfAborted()
                    const rollups = await this.repository.recomputeRollups({
                        at,
                        from: window.rawCutoff,
                        bucketSeconds: this.bucketSeconds(),
                        expiresAt: window.rollupExpiresAt,
                    })
                    signal.throwIfAborted()
                    const pruned = await this.repository.prune({
                        at,
                        rawCutoff: window.rawCutoff,
                        rollupCutoff: window.rollupCutoff,
                    })
                    signal.throwIfAborted()
                    return {
                        samples,
                        rollups,
                        prunedRaw: pruned.raw,
                        prunedRollups: pruned.rollups,
                        at: at.toISOString(),
                    }
                },
                catch: (cause) => cause,
            })
        }

        recomputeRollups(
            at: Date = this.now()
        ): ReturnType<MetricHistoryServiceShape['recomputeRollups']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const window = this.window(at)
                    const rollups = await this.repository.recomputeRollups({
                        at,
                        from: window.rawCutoff,
                        bucketSeconds: this.bucketSeconds(),
                        expiresAt: window.rollupExpiresAt,
                    })
                    signal.throwIfAborted()
                    return rollups
                },
                catch: (cause) => cause,
            })
        }

        prune(
            at: Date = this.now()
        ): ReturnType<MetricHistoryServiceShape['prune']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const window = this.window(at)
                    const pruned = await this.repository.prune({
                        at,
                        rawCutoff: window.rawCutoff,
                        rollupCutoff: window.rollupCutoff,
                    })
                    signal.throwIfAborted()
                    return pruned
                },
                catch: (cause) => cause,
            })
        }

        /**
         * Tenant-scoped history read. Rollups are preferred; raw samples are a
         * bounded fallback before the first rollup tick. No rows is `no_data`.
         */
        query(
            query: ServiceMetricHistoryQuery
        ): ReturnType<MetricHistoryServiceShape['query']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const at = this.now()
                    const window = this.window(at)
                    const input = {
                        organizationId: query.organizationId,
                        serviceId: query.serviceId,
                        projectId: query.projectId,
                        environment: query.environment,
                        metric: query.metric,
                        from: query.from,
                        to: query.to,
                        stepSeconds: query.stepSeconds,
                        limit: query.limit,
                    }
                    let source: MetricHistorySource = 'none'
                    let buckets =
                        query.to.getTime() <= query.from.getTime()
                            ? []
                            : await this.repository.readRollupBuckets(input)
                    signal.throwIfAborted()
                    if (buckets.length > 0) {
                        source = 'rollup'
                    } else if (query.to.getTime() > query.from.getTime()) {
                        buckets = await this.repository.readRawBuckets(input)
                        signal.throwIfAborted()
                        if (buckets.length > 0) source = 'raw'
                    }
                    const status = metricHistoryStatusOf(source, buckets.length)
                    return {
                        organizationId: query.organizationId,
                        serviceId: query.serviceId,
                        projectId: query.projectId ?? null,
                        environment: query.environment ?? null,
                        metric: query.metric ?? null,
                        source: status === 'no_data' ? 'none' : source,
                        status,
                        buckets: buckets.map((bucket) => ({
                            at: bucket.at.toISOString(),
                            min: bucket.min,
                            max: bucket.max,
                            avg: bucket.avg,
                            sum: bucket.sum,
                            samples: bucket.samples,
                        })),
                        from: query.from.toISOString(),
                        to: query.to.toISOString(),
                        stepSeconds: query.stepSeconds,
                        retentionFrom: window.rollupCutoff.toISOString(),
                        generatedAt: at.toISOString(),
                    } satisfies ServiceMetricHistory
                },
                catch: (cause) => cause,
            })
        }
    }
}
