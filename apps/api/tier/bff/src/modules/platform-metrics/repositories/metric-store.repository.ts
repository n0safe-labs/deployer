import { Context, Effect } from 'effect'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

import { projectInternalContract } from '@deployer/project-contracts'
import { projectInternalToken } from '@deployer/shared/core/authz/project-internal-token'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

export type MetricSource = 'docker' | 'system' | 'service'
export type MetricKind = 'gauge' | 'counter'
export type DashboardPanelKind = 'line' | 'stat' | 'table'
export type DashboardPanelAggregation = 'avg' | 'min' | 'max' | 'sum'

/** The scalar columns a sample insert carries. */
export type MetricSampleWrite = {
    readonly seriesKey: string
    readonly source: MetricSource
    readonly serviceId: string | null
    readonly metric: string
    readonly kind: MetricKind
    readonly value: number
    readonly labels: Record<string, string>
    readonly observedAt: Date
}

/** One aggregated bucket, already on the requested step grid. */
export type MetricSeriesBucket = {
    readonly at: Date
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly samples: number
}

export type SeriesQuery = {
    readonly metric: string
    readonly serviceId: string | null
    readonly from: Date
    readonly to: Date
    readonly stepSeconds: number
}

export type RollupWindow = {
    readonly bucketSeconds: number
    readonly from: Date
    readonly to: Date
}

export type RawMetricCatalogEntry = {
    readonly name: string
    readonly kind: MetricKind
    readonly seriesCount: number
    readonly oldestAt: Date | null
    readonly newestAt: Date | null
}

export type RawMetricService = {
    readonly id: string
    readonly name: string
}

/** The sampler's heartbeat row, normalized out of Drizzle's wide row type. */
export type RawIngestState = {
    readonly lastStartedAt: Date | null
    readonly lastFinishedAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly sampledContainers: number
    readonly writtenSamples: number
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
}

export type FinishIngestInput = {
    readonly owner: string
    readonly startedAt: Date
    readonly finishedAt: Date
    /**
     * Whether the tick produced any sample at all. The container leg may fail
     * while the DB baseline succeeded: `success` stays true and `error` still
     * names the partial failure, so `lastSuccessAt` and `lastError` can both be
     * current.
     */
    readonly success: boolean
    /** The tick's failure, verbatim; null means every source succeeded. */
    readonly error: string | null
    readonly sampledContainers: number
    readonly writtenSamples: number
}

export type EvaluatorReadInput = {
    readonly metrics: readonly string[]
    readonly serviceId: string | null
    readonly at: Date
    readonly maxAgeMs: number
}

export type EvaluatorReading = {
    readonly metric: string
    readonly value: number
    readonly observedAt: Date
}

export type RawDashboardPanelRow = {
    readonly id: string
    readonly title: string
    readonly kind: DashboardPanelKind
    readonly metric: string
    readonly serviceId: string | null
    readonly aggregation: DashboardPanelAggregation
    readonly stepSeconds: number | null
    readonly position: number
    readonly options: Record<string, unknown>
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RawDashboardRow = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly timeRangeSeconds: number
    readonly stepSeconds: number
    readonly isDefault: boolean
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
    readonly panels: RawDashboardPanelRow[]
}

export type DashboardContentInput = {
    readonly name: string
    readonly description: string | null
    readonly timeRangeSeconds: number
    readonly stepSeconds: number
    readonly isDefault: boolean
    readonly createdBy: string | null
}

/** A partial dashboard edit; absent fields are left untouched. */
export type DashboardPatch = {
    readonly name?: string
    readonly description?: string | null
    readonly timeRangeSeconds?: number
    readonly stepSeconds?: number
    readonly isDefault?: boolean
}

export type DashboardPanelWrite = {
    readonly title: string
    readonly kind: DashboardPanelKind
    readonly metric: string
    readonly serviceId: string | null
    readonly aggregation: DashboardPanelAggregation
    readonly stepSeconds: number | null
    readonly position: number
    readonly options: Record<string, unknown>
}

const sampleWriteInput = (row: MetricSampleWrite) => ({
    seriesKey: row.seriesKey,
    source: row.source,
    serviceId: row.serviceId,
    metric: row.metric,
    kind: row.kind,
    value: row.value,
    labels: { ...row.labels },
    observedAt: row.observedAt,
})

const seriesQueryInput = (input: SeriesQuery) => ({
    metric: input.metric,
    serviceId: input.serviceId,
    from: input.from,
    to: input.to,
    stepSeconds: input.stepSeconds,
})

const rollupWindowInput = (input: RollupWindow) => ({
    bucketSeconds: input.bucketSeconds,
    from: input.from,
    to: input.to,
})

const dashboardContentInput = (input: DashboardContentInput) => ({
    name: input.name,
    description: input.description,
    timeRangeSeconds: input.timeRangeSeconds,
    stepSeconds: input.stepSeconds,
    isDefault: input.isDefault,
    createdBy: input.createdBy,
})

const dashboardPatchInput = (input: DashboardPatch) => ({
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.description === undefined
        ? {}
        : { description: input.description }),
    ...(input.timeRangeSeconds === undefined
        ? {}
        : { timeRangeSeconds: input.timeRangeSeconds }),
    ...(input.stepSeconds === undefined
        ? {}
        : { stepSeconds: input.stepSeconds }),
    ...(input.isDefault === undefined ? {} : { isDefault: input.isDefault }),
})

const dashboardPanelInput = (panel: DashboardPanelWrite) => ({
    title: panel.title,
    kind: panel.kind,
    metric: panel.metric,
    serviceId: panel.serviceId,
    aggregation: panel.aggregation,
    stepSeconds: panel.stepSeconds,
    position: panel.position,
    options: { ...panel.options },
})

export type MetricStoreRepositoryShape = {
    readonly insertSamples: (
        rows: readonly MetricSampleWrite[]
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    readonly queryRawSeries: (
        input: SeriesQuery
    ) => Effect.Effect<
        readonly MetricSeriesBucket[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly queryRollupSeries: (
        input: SeriesQuery
    ) => Effect.Effect<
        readonly MetricSeriesBucket[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly oldestSampleAt: () => Effect.Effect<
        Date | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly newestSampleAt: () => Effect.Effect<
        Date | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly oldestRollupAt: () => Effect.Effect<
        Date | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listCatalog: () => Effect.Effect<
        readonly RawMetricCatalogEntry[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listServices: () => Effect.Effect<
        readonly RawMetricService[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly upsertRollups: (
        input: RollupWindow
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly pruneSamples: (
        before: Date
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly pruneRollups: (
        before: Date
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly readIngestState: () => Effect.Effect<
        RawIngestState | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly claimIngestLease: (
        owner: string,
        ttlMs: number
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
    readonly finishIngest: (
        input: FinishIngestInput
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly readsForEvaluator: (
        input: EvaluatorReadInput
    ) => Effect.Effect<
        readonly EvaluatorReading[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listDashboards: () => Effect.Effect<
        readonly RawDashboardRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly createDashboard: (
        input: DashboardContentInput,
        panels: readonly DashboardPanelWrite[]
    ) => Effect.Effect<
        RawDashboardRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateDashboard: (
        id: string,
        input: DashboardPatch,
        panels?: readonly DashboardPanelWrite[]
    ) => Effect.Effect<
        RawDashboardRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly deleteDashboard: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
}

/**
 * Platform telemetry and dashboard store adapter over identity's peer-only
 * internal contract. Identity owns the metric sample/rollup/ingest and
 * observability dashboard tables.
 */
export class MetricStoreRepository extends Context.Service<
    MetricStoreRepository,
    MetricStoreRepositoryShape
>()('bff/MetricStoreRepository') {
    static readonly live = class MetricStoreRepositoryImpl implements MetricStoreRepositoryShape {
        insertSamples(
            rows: readonly MetricSampleWrite[]
        ): ReturnType<MetricStoreRepositoryShape['insertSamples']> {
            return callIdentityInternal((client) =>
                client
                    .insertMetricSamples({
                        samples: rows.map(sampleWriteInput),
                    })
                    .pipe(Effect.map((result) => result.inserted))
            )
        }

        queryRawSeries(
            input: SeriesQuery
        ): ReturnType<MetricStoreRepositoryShape['queryRawSeries']> {
            return callIdentityInternal((client) =>
                client
                    .queryRawMetricSeries(seriesQueryInput(input))
                    .pipe(Effect.map((result) => result.buckets))
            )
        }

        queryRollupSeries(
            input: SeriesQuery
        ): ReturnType<MetricStoreRepositoryShape['queryRollupSeries']> {
            return callIdentityInternal((client) =>
                client
                    .queryRollupMetricSeries(seriesQueryInput(input))
                    .pipe(Effect.map((result) => result.buckets))
            )
        }

        oldestSampleAt(): ReturnType<
            MetricStoreRepositoryShape['oldestSampleAt']
        > {
            return callIdentityInternal((client) =>
                client
                    .oldestMetricSampleAt({})
                    .pipe(Effect.map((result) => result.at))
            )
        }

        newestSampleAt(): ReturnType<
            MetricStoreRepositoryShape['newestSampleAt']
        > {
            return callIdentityInternal((client) =>
                client
                    .newestMetricSampleAt({})
                    .pipe(Effect.map((result) => result.at))
            )
        }

        oldestRollupAt(): ReturnType<
            MetricStoreRepositoryShape['oldestRollupAt']
        > {
            return callIdentityInternal((client) =>
                client
                    .oldestMetricRollupAt({})
                    .pipe(Effect.map((result) => result.at))
            )
        }

        listCatalog(): ReturnType<MetricStoreRepositoryShape['listCatalog']> {
            return callIdentityInternal((client) =>
                client
                    .listMetricCatalog({})
                    .pipe(Effect.map((result) => result.entries))
            )
        }

        listServices(): ReturnType<MetricStoreRepositoryShape['listServices']> {
            return Effect.gen(function* () {
                const token = yield* projectInternalToken({
                    source: 'svc-bff',
                })
                const clients = yield* ServiceClients
                const { services } = yield* clients
                    .systemActorEffectFor(
                        'project',
                        projectInternalContract,
                        token
                    )
                    .serviceLabels({ limit: 500 })
                return services.map((row): RawMetricService => ({
                    id: row.id,
                    name: row.name,
                }))
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        upsertRollups(
            input: RollupWindow
        ): ReturnType<MetricStoreRepositoryShape['upsertRollups']> {
            return callIdentityInternal((client) =>
                client
                    .upsertMetricRollups(rollupWindowInput(input))
                    .pipe(Effect.asVoid)
            )
        }

        pruneSamples(
            before: Date
        ): ReturnType<MetricStoreRepositoryShape['pruneSamples']> {
            return callIdentityInternal((client) =>
                client.pruneMetricSamples({ before }).pipe(Effect.asVoid)
            )
        }

        pruneRollups(
            before: Date
        ): ReturnType<MetricStoreRepositoryShape['pruneRollups']> {
            return callIdentityInternal((client) =>
                client.pruneMetricRollups({ before }).pipe(Effect.asVoid)
            )
        }

        readIngestState(): ReturnType<
            MetricStoreRepositoryShape['readIngestState']
        > {
            return callIdentityInternal((client) =>
                client
                    .readMetricIngestState({})
                    .pipe(Effect.map((result) => result.state))
            )
        }

        claimIngestLease(
            owner: string,
            ttlMs: number
        ): ReturnType<MetricStoreRepositoryShape['claimIngestLease']> {
            return callIdentityInternal((client) =>
                client
                    .claimMetricIngestLease({ owner, ttlMs })
                    .pipe(Effect.map((result) => result.claimed))
            )
        }

        finishIngest(
            input: FinishIngestInput
        ): ReturnType<MetricStoreRepositoryShape['finishIngest']> {
            return callIdentityInternal((client) =>
                client.finishMetricIngest({ ...input }).pipe(Effect.asVoid)
            )
        }

        readsForEvaluator(
            input: EvaluatorReadInput
        ): ReturnType<MetricStoreRepositoryShape['readsForEvaluator']> {
            return callIdentityInternal((client) =>
                client
                    .readEvaluatorMetrics({
                        metrics: [...input.metrics],
                        serviceId: input.serviceId,
                        at: input.at,
                        maxAgeMs: input.maxAgeMs,
                    })
                    .pipe(Effect.map((result) => result.readings))
            )
        }

        listDashboards(): ReturnType<
            MetricStoreRepositoryShape['listDashboards']
        > {
            return callIdentityInternal((client) =>
                client
                    .listMetricDashboards({})
                    .pipe(Effect.map((result) => result.dashboards))
            )
        }

        createDashboard(
            input: DashboardContentInput,
            panels: readonly DashboardPanelWrite[]
        ): ReturnType<MetricStoreRepositoryShape['createDashboard']> {
            return callIdentityInternal((client) =>
                client.createMetricDashboard({
                    input: dashboardContentInput(input),
                    panels: panels.map(dashboardPanelInput),
                })
            )
        }

        updateDashboard(
            id: string,
            input: DashboardPatch,
            panels?: readonly DashboardPanelWrite[]
        ): ReturnType<MetricStoreRepositoryShape['updateDashboard']> {
            return callIdentityInternal((client) =>
                client.updateMetricDashboard({
                    id,
                    input: dashboardPatchInput(input),
                    panels:
                        panels === undefined
                            ? null
                            : panels.map(dashboardPanelInput),
                })
            )
        }

        deleteDashboard(
            id: string
        ): ReturnType<MetricStoreRepositoryShape['deleteDashboard']> {
            return callIdentityInternal((client) =>
                client
                    .deleteMetricDashboard({ id })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }
    }
}
