import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

import { Context, Effect } from 'effect'

import type {
    ServiceMetricHistory,
    ServiceMetricHistoryQuery,
} from '@deployer/runtime-contracts/modules/observability/metrics-history'

import { MetricHistoryRepository } from './metric-history.repository'
import {
    METRIC_HISTORY_LEASE_HELD_REASON,
    SERVICE_METRIC_BUCKET_SECONDS,
    SERVICE_METRIC_RAW_RETENTION_HOURS,
    SERVICE_METRIC_ROLLUP_RETENTION_DAYS,
    metricHistoryCheckpointOf,
    metricHistoryStatusOf,
    metricHistoryWindow,
    parseMetricHistoryCheckpoint,
    resolveMetricHistoryConfig,
    type MetricHistorySource,
} from './metric-history.model'

export type MetricHistoryCollectResult = {
    readonly samples: number
    readonly rollups: number
    readonly prunedRaw: number
    readonly prunedRollups: number
    readonly at: string
}

export type MetricHistoryCollectSkipped = {
    readonly skipped: true
    readonly status: 'skipped'
    readonly reason: string
    readonly at: string
}

export type MetricHistoryRunStatus =
    'succeeded' | 'partial' | 'failed' | 'skipped' | 'refused'

export type MetricHistoryTickResult = {
    readonly status: MetricHistoryRunStatus
    readonly skipped: boolean
    readonly reason: string | null
    readonly runId: string | null
    readonly samples: number
    readonly rollups: number
    readonly prunedRaw: number
    readonly prunedRollups: number
    readonly error: string | null
    readonly at: string
}

export type MetricHistoryServiceOptions = {
    readonly now?: () => Date
    readonly workerId?: string
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly rawRetentionHours?: number
    readonly rollupRetentionDays?: number
    readonly bucketSeconds?: number
    readonly batchSize?: number
    readonly leaseMs?: number
}

export type MetricHistoryServiceShape = {
    readonly collectOnce: (
        at?: Date
    ) => Effect.Effect<
        MetricHistoryCollectResult | MetricHistoryCollectSkipped,
        unknown
    >
    readonly tick: (
        at?: Date
    ) => Effect.Effect<MetricHistoryTickResult, unknown>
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

function errorText(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

export class MetricHistoryService extends Context.Service<
    MetricHistoryService,
    MetricHistoryServiceShape
>()('runtime/MetricHistoryService') {
    static readonly live = class MetricHistoryServiceImpl implements MetricHistoryServiceShape {
        private readonly rawRetentionHours: number
        private readonly rollupRetentionDays: number
        private readonly bucketSecondsValue: number
        private readonly batchSizeValue: number
        private readonly leaseMsValue: number
        private readonly workerId: string

        constructor(
            private readonly repository: MetricHistoryRepository,
            private readonly options: MetricHistoryServiceOptions = {}
        ) {
            const config = resolveMetricHistoryConfig(
                options.env ?? process.env
            )
            this.rawRetentionHours =
                options.rawRetentionHours ?? config.rawRetentionHours
            this.rollupRetentionDays =
                options.rollupRetentionDays ?? config.rollupRetentionDays
            this.bucketSecondsValue = Math.max(
                1,
                Math.trunc(
                    options.bucketSeconds ??
                        config.bucketSeconds ??
                        SERVICE_METRIC_BUCKET_SECONDS
                )
            )
            this.batchSizeValue = Math.max(
                1,
                Math.trunc(options.batchSize ?? config.batchSize)
            )
            this.leaseMsValue = Math.max(
                1,
                Math.trunc(options.leaseMs ?? config.leaseMs)
            )
            this.workerId =
                options.workerId ??
                `metric-history:${hostname()}:${String(process.pid)}`
        }

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private window(at: Date) {
            return metricHistoryWindow(at, {
                rawRetentionHours: this.rawRetentionHours,
                rollupRetentionDays: this.rollupRetentionDays,
            })
        }

        private bucketSeconds(): number {
            return this.bucketSecondsValue
        }

        /**
         * Legacy/simple collection entrypoint. Success keeps the original
         * result shape; a held lease answers an honest skipped result without
         * mutating the run ledger.
         */
        collectOnce(
            at: Date = this.now()
        ): ReturnType<MetricHistoryServiceShape['collectOnce']> {
            return this.tick(at).pipe(
                Effect.map((result) =>
                    result.status === 'skipped'
                        ? {
                              skipped: true as const,
                              status: 'skipped' as const,
                              reason:
                                  result.reason ??
                                  METRIC_HISTORY_LEASE_HELD_REASON,
                              at: result.at,
                          }
                        : {
                              samples: result.samples,
                              rollups: result.rollups,
                              prunedRaw: result.prunedRaw,
                              prunedRollups: result.prunedRollups,
                              at: result.at,
                          }
                )
            )
        }

        /**
         * One scheduled tick guarded by the state CAS lease and recorded in the
         * run ledger. Steps run in order (collect -> rollup -> prune); a failure
         * stops later steps and records `partial`/`failed` with the real counts
         * and error, never a fake success. Checkpoint advances only on success.
         */
        tick(
            at: Date = this.now()
        ): ReturnType<MetricHistoryServiceShape['tick']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const repo = this
                        .repository as Partial<MetricHistoryRepository>
                    const owner = this.workerId
                    const claimed =
                        typeof repo.claimLease === 'function'
                            ? await repo.claimLease({
                                  owner,
                                  now: at,
                                  leaseMs: this.leaseMsValue,
                              })
                            : true
                    signal.throwIfAborted()
                    if (!claimed) {
                        return {
                            status: 'skipped',
                            skipped: true,
                            reason: METRIC_HISTORY_LEASE_HELD_REASON,
                            runId: null,
                            samples: 0,
                            rollups: 0,
                            prunedRaw: 0,
                            prunedRollups: 0,
                            error: null,
                            at: at.toISOString(),
                        } satisfies MetricHistoryTickResult
                    }
                    let samples = 0
                    let rollups = 0
                    let prunedRaw = 0
                    let prunedRollups = 0
                    let error: string | null = null
                    let status: MetricHistoryRunStatus = 'succeeded'
                    let runId: string | null = null
                    try {
                        if (typeof repo.beginRun === 'function') {
                            await repo.beginRun({ owner, startedAt: at })
                        }
                        signal.throwIfAborted()
                        const state =
                            typeof repo.getState === 'function'
                                ? await repo.getState()
                                : null
                        const checkpoint = parseMetricHistoryCheckpoint(
                            state?.checkpoint ?? null
                        )
                        const window = this.window(at)
                        const collectSince =
                            checkpoint.lastObservedAt !== undefined &&
                            checkpoint.lastObservedAt.getTime() >
                                window.rawCutoff.getTime()
                                ? checkpoint.lastObservedAt
                                : window.rawCutoff
                        const recomputeFrom =
                            checkpoint.lastBucketStart !== undefined &&
                            checkpoint.lastBucketStart.getTime() >
                                window.rawCutoff.getTime()
                                ? checkpoint.lastBucketStart
                                : window.rawCutoff

                        let completedSteps = 0
                        const runStep = async (step: () => Promise<void>) => {
                            try {
                                await step()
                                completedSteps += 1
                            } catch (cause) {
                                error = errorText(cause)
                            }
                        }

                        await runStep(async () => {
                            samples = await this.repository.collectSamples({
                                at,
                                since: collectSince,
                                expiresAt: window.rawExpiresAt,
                                batchSize: this.batchSizeValue,
                            })
                        })
                        signal.throwIfAborted()
                        if (error === null) {
                            await runStep(async () => {
                                rollups =
                                    await this.repository.recomputeRollups({
                                        at,
                                        from: recomputeFrom,
                                        bucketSeconds: this.bucketSeconds(),
                                        expiresAt: window.rollupExpiresAt,
                                        batchSize: this.batchSizeValue,
                                    })
                            })
                        }
                        signal.throwIfAborted()
                        if (error === null) {
                            await runStep(async () => {
                                const pruned = await this.repository.prune({
                                    at,
                                    rawCutoff: window.rawCutoff,
                                    rollupCutoff: window.rollupCutoff,
                                    batchSize: this.batchSizeValue,
                                })
                                prunedRaw = pruned.raw
                                prunedRollups = pruned.rollups
                            })
                        }
                        if (error === null) {
                            status = 'succeeded'
                        } else {
                            status = completedSteps > 0 ? 'partial' : 'failed'
                        }
                        if (
                            status === 'succeeded' &&
                            typeof repo.saveCheckpoint === 'function'
                        ) {
                            await repo.saveCheckpoint({
                                owner,
                                checkpoint: metricHistoryCheckpointOf(
                                    at,
                                    this.bucketSeconds()
                                ),
                                now: at,
                            })
                        }
                        if (typeof repo.finishRun === 'function') {
                            const run = await repo.finishRun({
                                owner,
                                startedAt: at,
                                finishedAt: at,
                                status,
                                samples,
                                rollups,
                                prunedRaw,
                                prunedRollups,
                                error,
                                refusalReason: null,
                                dependency: null,
                            })
                            runId = run.id
                        } else {
                            runId = randomUUID()
                        }
                        signal.throwIfAborted()
                    } finally {
                        if (typeof repo.releaseLease === 'function') {
                            await repo
                                .releaseLease({ owner, now: at })
                                .catch(() => false)
                        }
                    }
                    return {
                        status,
                        skipped: false,
                        reason: null,
                        runId,
                        samples,
                        rollups,
                        prunedRaw,
                        prunedRollups,
                        error,
                        at: at.toISOString(),
                    } satisfies MetricHistoryTickResult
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
                        batchSize: this.batchSizeValue,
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
                        batchSize: this.batchSizeValue,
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
