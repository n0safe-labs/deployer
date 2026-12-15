import { Context, Effect } from 'effect'

import type {
    MetricCatalog,
    MetricSeries,
    MetricSeriesPoint,
    MetricSeriesQuery,
    MetricStoreStatus,
} from '@deployer/bff-contracts/modules/platform-metrics'
import {
    DatabasePort,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    readObservabilityEnv,
    type ObservabilityEnv,
} from '../../observability/observability.env'
import {
    METRIC_RAW_RETENTION_ENV,
    METRIC_ROLLUP_RETENTION_ENV,
    metricRetentionCutoff,
    resolveMetricRetention,
} from '../../observability/metric-retention'
import {
    chooseStep,
    clampRange,
    coverageOf,
    expectedBucketCount,
    toSeriesPoint,
} from '../../observability/observability.model'
import {
    MetricStoreRepository,
    type MetricSampleWrite,
} from '../../repositories/metric-store.repository'

/**
 * The metric history read and the sampler's writer side.
 *
 * ── WHY THE SERVICE, NOT THE REPOSITORY, CHOOSES RAW OR ROLLUP ─────────────
 * The choice is a retention policy, not a query plan: raw samples exist for
 * `rawRetentionHours` and rollups for `rollupRetentionDays`, and a step finer
 * than the rollup bucket cannot be answered by rollups at all. The repository
 * only knows how to aggregate one table.
 *
 * ── WHY NOTHING IS ZERO-FILLED ─────────────────────────────────────────────
 * A bucket with no sample is omitted. `coverage` says how much of the expected
 * window the store actually answered; the caller draws a gap, not a measured 0.
 */

/** How far back the maintained rollup window reaches on every tick. */
export const ROLLUP_REFRESH_WINDOW_MS = 2 * 60 * 60 * 1000

/** Buckets at the tail are skipped until they close; two is the smallest safe lag. */
export const ROLLUP_TAIL_BUCKETS = 2

export type MetricStoreServiceOptions = {
    readonly env?: ObservabilityEnv
    readonly now?: () => Date
}

/** One derived bucket plus the sample count that proves it is real. */
function pointOf(bucket: {
    readonly at: Date
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly samples: number
}): MetricSeriesPoint {
    return toSeriesPoint(bucket)
}

/** An unparseable date is epoch, visibly not now; it must never throw in a read. */
function isoOfDate(date: Date): string {
    return Number.isNaN(date.getTime())
        ? new Date(0).toISOString()
        : date.toISOString()
}

class MetricStoreServiceImpl implements MetricStoreServiceShape {
    constructor(private readonly options: MetricStoreServiceOptions = {}) {}

    private env(): ObservabilityEnv {
        return this.options.env ?? readObservabilityEnv()
    }

    /** Injected test env values are treated as the environment fallback source. */
    private retentionEnv(): Readonly<Record<string, string | undefined>> {
        if (this.options.env === undefined) return process.env
        const env = this.options.env
        return {
            [METRIC_RAW_RETENTION_ENV]: String(env.rawRetentionHours),
            [METRIC_ROLLUP_RETENTION_ENV]: String(env.rollupRetentionDays),
        }
    }

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }

    querySeries(
        input: MetricSeriesQuery
    ): ReturnType<MetricStoreServiceShape['querySeries']> {
        const env = this.env()
        const now = this.now()
        const requestedFrom = new Date(input.from)
        const to = new Date(input.to)
        const rangeSeconds = Math.max(
            0,
            (to.getTime() - requestedFrom.getTime()) / 1_000
        )
        const stepSeconds = input.stepSeconds ?? chooseStep(rangeSeconds)
        const expectedBuckets = expectedBucketCount(
            requestedFrom.getTime(),
            to.getTime(),
            stepSeconds
        )

        if (
            !Number.isFinite(to.getTime()) ||
            !Number.isFinite(requestedFrom.getTime()) ||
            to.getTime() <= requestedFrom.getTime()
        ) {
            return Effect.succeed({
                metric: input.metric,
                serviceId: input.serviceId,
                from: isoOfDate(requestedFrom),
                to: isoOfDate(to),
                stepSeconds,
                aggregation: 'avg',
                source: 'none',
                coverage: 'none',
                expectedBuckets,
                returnedBuckets: 0,
                retentionFrom: null,
                points: [],
            } satisfies MetricSeries)
        }

        return Effect.gen({ self: this }, function* () {
            const repository = yield* MetricStoreRepository
            const policies = yield* repository.readRetentionPolicies()
            const retention = resolveMetricRetention({
                samplePolicy:
                    policies.find((row) => row.scope === 'metric_samples') ??
                    null,
                rollupPolicy:
                    policies.find((row) => row.scope === 'metric_rollups') ??
                    null,
                env: this.retentionEnv(),
            })
            const rawCutoff = metricRetentionCutoff(retention.raw, now)
            const useRaw =
                to.getTime() >= rawCutoff.getTime() &&
                stepSeconds < env.rollupBucketSeconds
            const retentionFrom = useRaw
                ? yield* repository.oldestSampleAt()
                : yield* repository.oldestRollupAt()
            const cutoff = useRaw ? rawCutoff : retentionFrom
            const range = clampRange(requestedFrom, to, cutoff)
            const buckets = useRaw
                ? yield* repository.queryRawSeries({
                      metric: input.metric,
                      serviceId: input.serviceId,
                      from: range.from,
                      to: range.to,
                      stepSeconds,
                  })
                : yield* repository.queryRollupSeries({
                      metric: input.metric,
                      serviceId: input.serviceId,
                      from: range.from,
                      to: range.to,
                      stepSeconds,
                  })
            const points = buckets.map(pointOf)
            return {
                metric: input.metric,
                serviceId: input.serviceId,
                from: range.from.toISOString(),
                to: range.to.toISOString(),
                stepSeconds,
                aggregation: 'avg',
                source: useRaw ? ('raw' as const) : ('rollup' as const),
                coverage:
                    points.length === 0
                        ? ('none' as const)
                        : range.clamped
                          ? ('partial' as const)
                          : coverageOf(points.length, expectedBuckets),
                expectedBuckets,
                returnedBuckets: points.length,
                retentionFrom: retentionFrom?.toISOString() ?? null,
                points,
            } satisfies MetricSeries
        })
    }

    catalog(): ReturnType<MetricStoreServiceShape['catalog']> {
        const generatedAt = this.now().toISOString()
        return Effect.gen(function* () {
            const repository = yield* MetricStoreRepository
            const [metrics, catalogServices] = yield* Effect.all(
                [repository.listCatalog(), repository.listServices()] as const,
                { concurrency: 'unbounded' }
            )
            return {
                metrics: metrics.map((entry) => ({
                    name: entry.name,
                    kind: entry.kind,
                    seriesCount: entry.seriesCount,
                    oldestAt: entry.oldestAt?.toISOString() ?? null,
                    newestAt: entry.newestAt?.toISOString() ?? null,
                })),
                services: [...catalogServices],
                generatedAt,
            } satisfies MetricCatalog
        })
    }

    status(): ReturnType<MetricStoreServiceShape['status']> {
        const now = this.now()
        const env = this.env()
        return Effect.gen({ self: this }, function* () {
            const repository = yield* MetricStoreRepository
            const [state, oldest, newest, policies] = yield* Effect.all(
                [
                    repository.readIngestState(),
                    repository.oldestSampleAt(),
                    repository.newestSampleAt(),
                    repository.readRetentionPolicies(),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const retention = resolveMetricRetention({
                samplePolicy:
                    policies.find((row) => row.scope === 'metric_samples') ??
                    null,
                rollupPolicy:
                    policies.find((row) => row.scope === 'metric_rollups') ??
                    null,
                env: this.retentionEnv(),
            })
            const leaseExpiresAt = state?.leaseExpiresAt ?? null
            return {
                running:
                    leaseExpiresAt !== null &&
                    leaseExpiresAt.getTime() > now.getTime(),
                lastSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
                lastStartedAt: state?.lastStartedAt?.toISOString() ?? null,
                lastFinishedAt: state?.lastFinishedAt?.toISOString() ?? null,
                lastError: state?.lastError ?? null,
                sampledContainers: state?.sampledContainers ?? 0,
                writtenSamples: state?.writtenSamples ?? 0,
                oldestSampleAt: oldest?.toISOString() ?? null,
                newestSampleAt: newest?.toISOString() ?? null,
                rawRetentionHours: retention.raw.value,
                rawRetentionSource: retention.raw.source,
                rollupBucketSeconds: env.rollupBucketSeconds,
                rollupRetentionDays: retention.rollup.value,
                rollupRetentionSource: retention.rollup.source,
                configurationError: retention.configurationError,
                generatedAt: now.toISOString(),
            } satisfies MetricStoreStatus
        })
    }

    /** Write one tick's samples; a replayed tick is a no-op, not a duplicate. */
    recordSamples(
        rows: readonly MetricSampleWrite[]
    ): ReturnType<MetricStoreServiceShape['recordSamples']> {
        return Effect.gen(function* () {
            const repository = yield* MetricStoreRepository
            return yield* repository.insertSamples(rows)
        })
    }

    /**
     * Recompute the recent rollups and sweep both retentions.
     *
     * Runs after every insert, so a bucket is final two buckets after it closes
     * and the raw window is trimmed on the same cadence. The sweep is bounded by
     * the indexes on `observed_at` / `bucket_start`.
     */
    maintain(now: Date): ReturnType<MetricStoreServiceShape['maintain']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* MetricStoreRepository
            const env = this.env()
            const policies = yield* repository.readRetentionPolicies()
            const retention = resolveMetricRetention({
                samplePolicy:
                    policies.find((row) => row.scope === 'metric_samples') ??
                    null,
                rollupPolicy:
                    policies.find((row) => row.scope === 'metric_rollups') ??
                    null,
                env: this.retentionEnv(),
            })
            const tailMs = env.rollupBucketSeconds * 1_000 * ROLLUP_TAIL_BUCKETS
            const from = new Date(now.getTime() - ROLLUP_REFRESH_WINDOW_MS)
            const to = new Date(now.getTime() - tailMs)
            if (to.getTime() > from.getTime()) {
                yield* repository.upsertRollups({
                    bucketSeconds: env.rollupBucketSeconds,
                    from,
                    to,
                })
            }
            if (retention.raw.enabled) {
                yield* repository.pruneSamples(
                    metricRetentionCutoff(retention.raw, now)
                )
            }
            if (retention.rollup.enabled) {
                yield* repository.pruneRollups(
                    metricRetentionCutoff(retention.rollup, now)
                )
            }
        })
    }
}

export type MetricStoreServiceShape = {
    readonly querySeries: (
        input: MetricSeriesQuery
    ) => Effect.Effect<
        MetricSeries,
        StorageFailure,
        MetricStoreRepository | DatabasePort
    >
    readonly catalog: () => Effect.Effect<
        MetricCatalog,
        StorageFailure,
        MetricStoreRepository | DatabasePort
    >
    readonly status: () => Effect.Effect<
        MetricStoreStatus,
        StorageFailure,
        MetricStoreRepository | DatabasePort
    >
    readonly recordSamples: (
        rows: readonly MetricSampleWrite[]
    ) => Effect.Effect<
        number,
        StorageFailure,
        MetricStoreRepository | DatabasePort
    >
    readonly maintain: (
        now: Date
    ) => Effect.Effect<
        void,
        StorageFailure,
        MetricStoreRepository | DatabasePort
    >
}

/**
 * A `Context.Service`, so a procedure `yield*`s the read and the sampler owns
 * the writer. The implementation reads its clock and env through constructor
 * options a spec can state, with production defaults.
 */
export class MetricStoreService extends Context.Service<
    MetricStoreService,
    MetricStoreServiceShape
>()('bff/MetricStoreService') {
    static readonly live = MetricStoreServiceImpl
}
