import { Context } from 'effect'
import {
    and,
    asc,
    desc,
    eq,
    gt,
    gte,
    ilike,
    isNull,
    lte,
    or,
    sql,
} from 'drizzle-orm'

import type {
    RuntimeLogHistoryCursor,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    featureFlags,
    type FeatureFlagRow,
} from '@deployer/schema/global/platform/feature-flag'
import {
    metricRollups,
    metricSamples,
} from '@deployer/schema/global/platform/metric-sample'
import { retentionPolicies } from '@deployer/schema/global/platform/retention'
import { services } from '@deployer/schema/global/project/deployment'
import {
    environments,
    environmentVariables,
} from '@deployer/schema/global/project/environment'
import {
    runtimeCapabilityPolicies,
    type RuntimeCapabilityPolicyRow,
} from '@deployer/schema/global/runtime/capability-policy'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    runtimeLogs,
    type RuntimeLogRow,
} from '@deployer/schema/global/runtime/logs'
import {
    runtimeUsageSamples,
    type RuntimeUsageSampleRow as RuntimeUsageSampleDbRow,
} from '@deployer/schema/global/runtime/metering'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import type { StoredRuntimeLogPolicy } from '../observability/logs.parse'
import {
    RuntimeAppWatchRepositoryLive,
    type RuntimeAppWatchPersistence,
} from './runtime-app.h05-watch.repository'
import {
    mergeMetricCatalogEntries,
    type PreparedRuntimeUsageSample,
    type RuntimeLogEmitRecord,
    type RuntimeLogHistoryFilters,
    type RuntimeMetricCatalogRow,
    type RuntimeMetricKind,
    type RuntimeMetricPointRow,
    type RuntimeUsageSampleRow,
} from './runtime-app.observability'

/** LISTEN/NOTIFY channel created by migration 0268 for runtime-app watch hints. */
export const RUNTIME_APP_CHANGE_CHANNEL = 'deployer_runtime_app_changes'
/** LISTEN/NOTIFY channel created by migration 0273 for runtime log tail hints. */
export const RUNTIME_LOG_CHANGE_CHANNEL = 'deployer_runtime_logs_changes'

export type RuntimeDeploymentRow = {
    readonly id: string
    readonly organizationId: string
    readonly serviceId: string
    readonly environment: string
    readonly environmentId: string | null
    readonly releaseManifest: Record<string, unknown> | null
    readonly containerImage: string | null
    readonly imageDigest: string | null
    readonly deployStartedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeServiceRow = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly replicas: number
}

export type RuntimeDeploymentRecord = {
    readonly deployment: RuntimeDeploymentRow
    readonly service: RuntimeServiceRow
}

export type RuntimeEnvironmentVariableRow = {
    readonly key: string
    readonly value: string
    readonly serviceId: string | null
    readonly updatedAt: Date
}

export type RuntimeLogInsertResult = {
    readonly id: string
    readonly fingerprint: string
}

export type RuntimeLogHistoryQueryParams = {
    readonly cursor?: RuntimeLogHistoryCursor | null
    readonly limit: number
    readonly since?: Date | undefined
    readonly until?: Date | undefined
    readonly filters: RuntimeLogHistoryFilters
    readonly retentionFrom: Date
}

export type RuntimeLogHistoryTailParams = {
    readonly after?: RuntimeLogHistoryCursor | null
    readonly limit: number
    readonly since?: Date | undefined
    readonly until?: Date | undefined
    readonly filters: RuntimeLogHistoryFilters
    readonly retentionFrom: Date
}

export type RuntimeLogHistoryAfterParams = {
    readonly cursor: RuntimeLogHistoryCursor
    readonly limit: number
    readonly since?: Date | undefined
    readonly until?: Date | undefined
    readonly filters: RuntimeLogHistoryFilters
    readonly retentionFrom: Date
}

export type RuntimeLogHistoryRows = {
    readonly rows: RuntimeLogRow[]
    readonly truncated: boolean
}

export type RuntimeScrapeSettings = {
    readonly serviceId: string
    readonly projectId: string
    readonly serviceName: string
    readonly environment: string
    readonly settings: Record<string, unknown>
    readonly source: 'service'
}

export type RuntimeMetricSeriesParams = {
    readonly metric: string
    readonly from: Date
    readonly to: Date
    readonly stepSeconds: number
    readonly labels: Record<string, string>
}

export type RuntimeMetricSeriesData = {
    readonly source: 'raw' | 'rollup' | 'none'
    readonly points: RuntimeMetricPointRow[]
    readonly retentionFrom: Date | null
}

export type RuntimeAppRepositoryShape = RuntimeAppWatchPersistence & {
    readonly deployment: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeDeploymentRecord | null>
    readonly nonSecretEnvironmentValues: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeEnvironmentVariableRow[]>
    readonly flagsForWorkload: (
        claims: WorkloadAssertionClaims
    ) => Promise<FeatureFlagRow[]>
    readonly flagsForKey: (
        claims: WorkloadAssertionClaims,
        key: string
    ) => Promise<FeatureFlagRow[]>
    readonly policiesForWorkload: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeCapabilityPolicyRow[]>
    readonly listenRuntimeAppChanges: (
        onChange: () => void
    ) => Promise<() => Promise<void>>
    readonly emitLogs: (
        claims: WorkloadAssertionClaims,
        records: readonly RuntimeLogEmitRecord[]
    ) => Promise<RuntimeLogInsertResult[]>
    readonly readLogRetentionPolicy: () => Promise<StoredRuntimeLogPolicy | null>
    readonly logHistoryPage: (
        claims: WorkloadAssertionClaims,
        params: RuntimeLogHistoryQueryParams
    ) => Promise<RuntimeLogHistoryRows>
    readonly logHistoryTail: (
        claims: WorkloadAssertionClaims,
        params: RuntimeLogHistoryTailParams
    ) => Promise<RuntimeLogRow[]>
    readonly logHistoryAfter: (
        claims: WorkloadAssertionClaims,
        params: RuntimeLogHistoryAfterParams
    ) => Promise<RuntimeLogRow[]>
    readonly listenLogChanges: (
        onChange: () => void
    ) => Promise<() => Promise<void>>
    readonly scrapeSettings: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeScrapeSettings | null>
    readonly metricCatalog: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeMetricCatalogRow[]>
    readonly metricSeriesData: (
        claims: WorkloadAssertionClaims,
        params: RuntimeMetricSeriesParams
    ) => Promise<RuntimeMetricSeriesData>
    readonly recordUsageSamples: (
        claims: WorkloadAssertionClaims,
        samples: readonly PreparedRuntimeUsageSample[]
    ) => Promise<number>
    readonly usageSeries: (
        claims: WorkloadAssertionClaims,
        from: Date
    ) => Promise<RuntimeUsageSampleRow[]>
}

type PgNotificationMessage = {
    readonly channel?: string
    readonly payload?: string
}

type PgListenClient = {
    on(
        event: 'notification',
        listener: (message: PgNotificationMessage) => void
    ): unknown
    removeListener(
        event: 'notification',
        listener: (message: PgNotificationMessage) => void
    ): unknown
    query(statement: string): Promise<unknown>
    release(): void
}

type PgListenPool = {
    connect(): Promise<PgListenClient>
}

function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&')
}

function dateOrNull(value: unknown): Date | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value
    }
    if (typeof value === 'string' || typeof value === 'number') {
        const parsed = new Date(value)
        return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    return null
}

function numberValue(value: unknown): number {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string'
              ? Number(value)
              : Number.NaN
    return Number.isFinite(parsed) ? parsed : 0
}

function afterKeyset(
    cursor: Pick<RuntimeLogHistoryCursor, 'atMs' | 'id'>
): ReturnType<typeof or> {
    const at = new Date(cursor.atMs)
    return (
        or(
            gt(runtimeLogs.occurredAt, at),
            and(
                eq(runtimeLogs.occurredAt, at),
                sql`${runtimeLogs.id}::text > ${cursor.id}`
            )
        ) ?? sql`false`
    )
}

/**
 * Drizzle read side for the runtime-domain app routes.
 *
 * Every query is tenant-scoped by the workload assertion's organization id;
 * secret environment rows (`is_secret = true`) are never selected.
 */
export class RuntimeAppRepository extends Context.Service<
    RuntimeAppRepository,
    RuntimeAppRepositoryShape
>()('runtime/RuntimeAppRepository') {
    static readonly live = class RuntimeAppRepositoryImpl implements RuntimeAppRepositoryShape {
        private readonly watchPersistence: RuntimeAppWatchRepositoryLive

        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {
            this.watchPersistence = new RuntimeAppWatchRepositoryLive(
                databaseService
            )
        }

        watchHead(scopeKey: string) {
            return this.watchPersistence.watchHead(scopeKey)
        }

        latestWatchEvent(scopeKey: string) {
            return this.watchPersistence.latestWatchEvent(scopeKey)
        }

        latestWatchEventAfter(scopeKey: string, afterSequence: number) {
            return this.watchPersistence.latestWatchEventAfter(
                scopeKey,
                afterSequence
            )
        }

        listWatchEventsAfter(
            scopeKey: string,
            afterSequence: number,
            limit: number
        ) {
            return this.watchPersistence.listWatchEventsAfter(
                scopeKey,
                afterSequence,
                limit
            )
        }

        oldestWatchEventSequence(scopeKey: string) {
            return this.watchPersistence.oldestWatchEventSequence(scopeKey)
        }

        commitWatchSnapshot(
            input: Parameters<
                RuntimeAppWatchPersistence['commitWatchSnapshot']
            >[0]
        ) {
            return this.watchPersistence.commitWatchSnapshot(input)
        }

        createWatchCursor(
            input: Parameters<
                RuntimeAppWatchPersistence['createWatchCursor']
            >[0]
        ) {
            return this.watchPersistence.createWatchCursor(input)
        }

        getWatchCursor(id: string) {
            return this.watchPersistence.getWatchCursor(id)
        }

        pruneWatch(
            now: Date,
            options: Parameters<RuntimeAppWatchPersistence['pruneWatch']>[1]
        ) {
            return this.watchPersistence.pruneWatch(now, options)
        }

        prune(
            now: Date,
            options?: Parameters<RuntimeAppWatchPersistence['prune']>[1]
        ) {
            return this.watchPersistence.prune(now, options)
        }

        async deployment(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeDeploymentRecord | null> {
            const rows = await this.databaseService.db
                .select({
                    id: deployments.id,
                    organizationId: deployments.organizationId,
                    serviceId: deployments.serviceId,
                    environment: deployments.environment,
                    environmentId: deployments.environmentId,
                    releaseManifest: deployments.releaseManifest,
                    containerImage: deployments.containerImage,
                    imageDigest: deployments.imageDigest,
                    deployStartedAt: deployments.deployStartedAt,
                    createdAt: deployments.createdAt,
                    updatedAt: deployments.updatedAt,
                })
                .from(deployments)
                .where(
                    and(
                        eq(deployments.id, claims.deploymentId),
                        eq(deployments.organizationId, claims.organizationId)
                    )
                )
                .limit(1)
            const deployment = rows[0]
            if (deployment === undefined) return null

            const serviceRows = await this.databaseService.db
                .select({
                    id: services.id,
                    organizationId: services.organizationId,
                    projectId: services.projectId,
                    replicas: services.replicas,
                })
                .from(services)
                .where(eq(services.id, deployment.serviceId))
                .limit(1)
            const service = serviceRows[0]
            if (service === undefined) return null

            return {
                deployment: {
                    id: deployment.id,
                    organizationId: deployment.organizationId,
                    serviceId: deployment.serviceId,
                    environment: deployment.environment,
                    environmentId: deployment.environmentId,
                    releaseManifest: deployment.releaseManifest,
                    containerImage: deployment.containerImage,
                    imageDigest: deployment.imageDigest,
                    deployStartedAt: deployment.deployStartedAt,
                    createdAt: deployment.createdAt,
                    updatedAt: deployment.updatedAt,
                },
                service,
            }
        }

        async nonSecretEnvironmentValues(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeEnvironmentVariableRow[]> {
            const rows = await this.databaseService.db
                .select({
                    key: environmentVariables.key,
                    value: environmentVariables.value,
                    serviceId: environmentVariables.serviceId,
                    updatedAt: environmentVariables.updatedAt,
                })
                .from(environmentVariables)
                .where(
                    and(
                        eq(
                            environmentVariables.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            environmentVariables.environmentId,
                            claims.environmentId
                        ),
                        eq(environmentVariables.isSecret, false),
                        eq(environmentVariables.isPreview, false),
                        or(
                            isNull(environmentVariables.serviceId),
                            eq(environmentVariables.serviceId, claims.serviceId)
                        )
                    )
                )
                .orderBy(
                    asc(environmentVariables.key),
                    sql`${environmentVariables.serviceId} NULLS FIRST`
                )
            return rows
        }

        async flagsForWorkload(
            claims: WorkloadAssertionClaims
        ): Promise<FeatureFlagRow[]> {
            return this.databaseService.db
                .select()
                .from(featureFlags)
                .where(
                    and(
                        eq(featureFlags.organizationId, claims.organizationId),
                        or(
                            eq(featureFlags.scopeKind, 'platform'),
                            eq(featureFlags.projectId, claims.projectId),
                            eq(
                                featureFlags.environmentId,
                                claims.environmentId
                            ),
                            eq(featureFlags.serviceId, claims.serviceId)
                        )
                    )
                )
                .orderBy(
                    asc(featureFlags.key),
                    asc(featureFlags.scopeKind),
                    asc(featureFlags.priority)
                )
        }

        async flagsForKey(
            claims: WorkloadAssertionClaims,
            key: string
        ): Promise<FeatureFlagRow[]> {
            return this.databaseService.db
                .select()
                .from(featureFlags)
                .where(
                    and(
                        eq(featureFlags.organizationId, claims.organizationId),
                        eq(featureFlags.key, key)
                    )
                )
                .orderBy(
                    asc(featureFlags.key),
                    asc(featureFlags.scopeKind),
                    asc(featureFlags.priority)
                )
        }

        async policiesForWorkload(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeCapabilityPolicyRow[]> {
            return this.databaseService.db
                .select()
                .from(runtimeCapabilityPolicies)
                .where(
                    and(
                        eq(
                            runtimeCapabilityPolicies.organizationId,
                            claims.organizationId
                        ),
                        or(
                            and(
                                eq(
                                    runtimeCapabilityPolicies.scopeKind,
                                    'organization'
                                ),
                                eq(
                                    runtimeCapabilityPolicies.scopeRef,
                                    claims.organizationId
                                )
                            ),
                            and(
                                eq(
                                    runtimeCapabilityPolicies.scopeKind,
                                    'project'
                                ),
                                eq(
                                    runtimeCapabilityPolicies.projectId,
                                    claims.projectId
                                )
                            ),
                            and(
                                eq(
                                    runtimeCapabilityPolicies.scopeKind,
                                    'deployment'
                                ),
                                eq(
                                    runtimeCapabilityPolicies.deploymentId,
                                    claims.deploymentId
                                )
                            )
                        )
                    )
                )
        }

        async emitLogs(
            claims: WorkloadAssertionClaims,
            records: readonly RuntimeLogEmitRecord[]
        ): Promise<RuntimeLogInsertResult[]> {
            if (records.length === 0) return []
            return this.databaseService.db
                .insert(runtimeLogs)
                .values(
                    records.map((record) => ({
                        fingerprint: record.fingerprint,
                        containerId: record.containerId,
                        containerName: record.containerName,
                        nodeId: record.nodeId,
                        serviceId: record.serviceId,
                        projectId: record.projectId,
                        deploymentId: record.deploymentId,
                        environment: record.environment,
                        stream: record.stream,
                        level: record.level,
                        message: record.message,
                        fields: record.fields,
                        traceparent: record.traceparent,
                        traceId: record.traceId,
                        spanId: record.spanId,
                        organizationId: claims.organizationId,
                        source: record.source,
                        occurredAt: record.occurredAt,
                        receivedAt: record.receivedAt,
                    }))
                )
                .onConflictDoNothing({ target: runtimeLogs.fingerprint })
                .returning({
                    id: runtimeLogs.id,
                    fingerprint: runtimeLogs.fingerprint,
                })
        }

        async readLogRetentionPolicy(): Promise<StoredRuntimeLogPolicy | null> {
            const rows = await this.databaseService.db
                .select({
                    enabled: retentionPolicies.enabled,
                    retentionDays: retentionPolicies.retentionDays,
                    maxRows: retentionPolicies.maxRows,
                })
                .from(retentionPolicies)
                .where(eq(retentionPolicies.scope, 'runtime_logs'))
                .limit(1)
            return rows[0] ?? null
        }

        private logHistoryConditions(
            claims: WorkloadAssertionClaims,
            params: {
                readonly limit?: number
                readonly since?: Date | undefined
                readonly until?: Date | undefined
                readonly filters: RuntimeLogHistoryFilters
                readonly retentionFrom: Date
            }
        ): ReturnType<typeof and>[] {
            const conditions: ReturnType<typeof and>[] = [
                and(
                    eq(runtimeLogs.serviceId, claims.serviceId),
                    eq(runtimeLogs.deploymentId, claims.deploymentId),
                    eq(runtimeLogs.environment, claims.environment),
                    or(
                        isNull(runtimeLogs.organizationId),
                        eq(runtimeLogs.organizationId, claims.organizationId)
                    ) ?? sql`false`,
                    gte(runtimeLogs.occurredAt, params.retentionFrom)
                ),
            ]
            if (params.since !== undefined) {
                conditions.push(and(gte(runtimeLogs.occurredAt, params.since)))
            }
            if (params.until !== undefined) {
                conditions.push(and(lte(runtimeLogs.occurredAt, params.until)))
            }
            if (params.filters.level !== undefined) {
                conditions.push(
                    and(eq(runtimeLogs.level, params.filters.level))
                )
            }
            if (params.filters.stream !== undefined) {
                conditions.push(
                    and(eq(runtimeLogs.stream, params.filters.stream))
                )
            }
            if (params.filters.text !== undefined) {
                conditions.push(
                    and(
                        ilike(
                            runtimeLogs.message,
                            `%${escapeLike(params.filters.text)}%`
                        )
                    )
                )
            }
            if (params.filters.fields !== null) {
                conditions.push(
                    and(
                        sql`${runtimeLogs.fields} @> ${JSON.stringify(params.filters.fields)}::jsonb`
                    )
                )
            }
            return conditions
        }

        async logHistoryPage(
            claims: WorkloadAssertionClaims,
            params: RuntimeLogHistoryQueryParams
        ): Promise<RuntimeLogHistoryRows> {
            const conditions = this.logHistoryConditions(claims, params)
            if (params.cursor !== undefined && params.cursor !== null) {
                conditions.push(and(afterKeyset(params.cursor)))
            }
            const rows = await this.databaseService.db
                .select()
                .from(runtimeLogs)
                .where(and(...conditions))
                .orderBy(asc(runtimeLogs.occurredAt), asc(runtimeLogs.id))
                .limit(params.limit + 1)
            const truncated = rows.length > params.limit
            return {
                rows: truncated ? rows.slice(0, params.limit) : rows,
                truncated,
            }
        }

        async logHistoryTail(
            claims: WorkloadAssertionClaims,
            params: RuntimeLogHistoryTailParams
        ): Promise<RuntimeLogRow[]> {
            const conditions = this.logHistoryConditions(claims, params)
            if (params.after !== undefined && params.after !== null) {
                conditions.push(and(afterKeyset(params.after)))
            }
            const rows = await this.databaseService.db
                .select()
                .from(runtimeLogs)
                .where(and(...conditions))
                .orderBy(desc(runtimeLogs.occurredAt), desc(runtimeLogs.id))
                .limit(params.limit)
            return rows.reverse()
        }

        async logHistoryAfter(
            claims: WorkloadAssertionClaims,
            params: RuntimeLogHistoryAfterParams
        ): Promise<RuntimeLogRow[]> {
            const conditions = this.logHistoryConditions(claims, params)
            conditions.push(and(afterKeyset(params.cursor)))
            return this.databaseService.db
                .select()
                .from(runtimeLogs)
                .where(and(...conditions))
                .orderBy(asc(runtimeLogs.occurredAt), asc(runtimeLogs.id))
                .limit(params.limit)
        }

        async scrapeSettings(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeScrapeSettings | null> {
            const serviceRows = await this.databaseService.db
                .select({
                    id: services.id,
                    projectId: services.projectId,
                })
                .from(services)
                .where(
                    and(
                        eq(services.id, claims.serviceId),
                        eq(services.organizationId, claims.organizationId),
                        eq(services.projectId, claims.projectId)
                    )
                )
                .limit(1)
            if (serviceRows[0] === undefined) return null
            const environmentRows = await this.databaseService.db
                .select({
                    kind: environments.kind,
                    type: environments.type,
                })
                .from(environments)
                .where(
                    and(
                        eq(environments.id, claims.environmentId),
                        eq(environments.organizationId, claims.organizationId)
                    )
                )
                .limit(1)
            const environment = environmentRows[0]
            const overlayKind =
                environment !== undefined && environment.kind !== 'preview'
                    ? environment.type
                    : null
            const seed = await new DeploymentRepository(
                this.databaseService
            ).getRuntimeConfigurationSeed(claims.serviceId, overlayKind)
            if (seed === null) return null
            return {
                serviceId: claims.serviceId,
                projectId: seed.projectId,
                serviceName: seed.service.name,
                environment: claims.environment,
                settings: seed.settings ?? {},
                source: 'service',
            }
        }

        async metricCatalog(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeMetricCatalogRow[]> {
            const rawRows = await this.databaseService.db
                .select({
                    metric: metricSamples.metric,
                    kind: metricSamples.kind,
                    seriesCount: sql<number>`count(distinct ${metricSamples.seriesKey})::int`,
                    oldestAt: sql<
                        Date | string | null
                    >`min(${metricSamples.observedAt})`,
                    newestAt: sql<
                        Date | string | null
                    >`max(${metricSamples.observedAt})`,
                })
                .from(metricSamples)
                .innerJoin(services, eq(services.id, metricSamples.serviceId))
                .where(
                    and(
                        eq(metricSamples.serviceId, claims.serviceId),
                        eq(services.organizationId, claims.organizationId)
                    )
                )
                .groupBy(metricSamples.metric, metricSamples.kind)
            const rollupRows = await this.databaseService.db
                .select({
                    metric: metricRollups.metric,
                    kind: metricRollups.kind,
                    seriesCount: sql<number>`count(distinct ${metricRollups.seriesKey})::int`,
                    oldestAt: sql<
                        Date | string | null
                    >`min(${metricRollups.bucketStart})`,
                    newestAt: sql<
                        Date | string | null
                    >`max(${metricRollups.bucketStart})`,
                })
                .from(metricRollups)
                .innerJoin(services, eq(services.id, metricRollups.serviceId))
                .where(
                    and(
                        eq(metricRollups.serviceId, claims.serviceId),
                        eq(services.organizationId, claims.organizationId)
                    )
                )
                .groupBy(metricRollups.metric, metricRollups.kind)
            return mergeMetricCatalogEntries([
                ...rawRows.map((row) => ({
                    name: row.metric,
                    kind: row.kind as RuntimeMetricKind,
                    seriesCount: numberValue(row.seriesCount),
                    oldestAt: dateOrNull(row.oldestAt),
                    newestAt: dateOrNull(row.newestAt),
                })),
                ...rollupRows.map((row) => ({
                    name: row.metric,
                    kind: row.kind as RuntimeMetricKind,
                    seriesCount: numberValue(row.seriesCount),
                    oldestAt: dateOrNull(row.oldestAt),
                    newestAt: dateOrNull(row.newestAt),
                })),
            ])
        }

        async metricSeriesData(
            claims: WorkloadAssertionClaims,
            params: RuntimeMetricSeriesParams
        ): Promise<RuntimeMetricSeriesData> {
            const labelsJson = JSON.stringify(params.labels)
            const hasLabels = Object.keys(params.labels).length > 0
            const bucket = sql<number>`floor(extract(epoch from ${metricSamples.observedAt}) / ${params.stepSeconds}) * ${params.stepSeconds}`
            const rawConditions = [
                eq(metricSamples.serviceId, claims.serviceId),
                eq(services.organizationId, claims.organizationId),
                eq(metricSamples.metric, params.metric),
                gte(metricSamples.observedAt, params.from),
                lte(metricSamples.observedAt, params.to),
            ]
            if (hasLabels) {
                rawConditions.push(
                    sql`${metricSamples.labels} @> ${labelsJson}::jsonb`
                )
            }
            const rawRows = await this.databaseService.db
                .select({
                    at: sql<Date | string>`to_timestamp(${bucket})`,
                    min: sql<number>`min(${metricSamples.value})::float8`,
                    max: sql<number>`max(${metricSamples.value})::float8`,
                    avg: sql<number>`avg(${metricSamples.value})::float8`,
                    sum: sql<number>`sum(${metricSamples.value})::float8`,
                    samples: sql<number>`count(*)::int`,
                })
                .from(metricSamples)
                .innerJoin(services, eq(services.id, metricSamples.serviceId))
                .where(and(...rawConditions))
                .groupBy(bucket)
                .orderBy(asc(bucket))
            let source: RuntimeMetricSeriesData['source'] = 'none'
            let points: RuntimeMetricPointRow[] = []
            if (rawRows.length > 0) {
                source = 'raw'
                points = rawRows.flatMap((row) => {
                    const at = dateOrNull(row.at)
                    if (at === null) return []
                    return [
                        {
                            at,
                            min: numberValue(row.min),
                            max: numberValue(row.max),
                            avg: numberValue(row.avg),
                            sum: numberValue(row.sum),
                            samples: numberValue(row.samples),
                        },
                    ]
                })
            } else {
                const rollupConditions = [
                    eq(metricRollups.serviceId, claims.serviceId),
                    eq(services.organizationId, claims.organizationId),
                    eq(metricRollups.metric, params.metric),
                    gte(metricRollups.bucketStart, params.from),
                    lte(metricRollups.bucketStart, params.to),
                ]
                if (hasLabels) {
                    rollupConditions.push(
                        sql`${metricRollups.labels} @> ${labelsJson}::jsonb`
                    )
                }
                const rollupBucket = sql<number>`floor(extract(epoch from ${metricRollups.bucketStart}) / ${params.stepSeconds}) * ${params.stepSeconds}`
                const rollupRows = await this.databaseService.db
                    .select({
                        at: sql<Date | string>`to_timestamp(${rollupBucket})`,
                        min: sql<number>`min(${metricRollups.minValue})::float8`,
                        max: sql<number>`max(${metricRollups.maxValue})::float8`,
                        avg: sql<number>`(sum(${metricRollups.avgValue} * ${metricRollups.samples}) / nullif(sum(${metricRollups.samples}), 0))::float8`,
                        sum: sql<number>`sum(${metricRollups.sumValue})::float8`,
                        samples: sql<number>`sum(${metricRollups.samples})::int`,
                    })
                    .from(metricRollups)
                    .innerJoin(
                        services,
                        eq(services.id, metricRollups.serviceId)
                    )
                    .where(and(...rollupConditions))
                    .groupBy(rollupBucket)
                    .orderBy(asc(rollupBucket))
                if (rollupRows.length > 0) {
                    source = 'rollup'
                    points = rollupRows.flatMap((row) => {
                        const at = dateOrNull(row.at)
                        if (at === null) return []
                        return [
                            {
                                at,
                                min: numberValue(row.min),
                                max: numberValue(row.max),
                                avg: numberValue(row.avg),
                                sum: numberValue(row.sum),
                                samples: numberValue(row.samples),
                            },
                        ]
                    })
                }
            }

            const retentionRawConditions = [
                eq(metricSamples.serviceId, claims.serviceId),
                eq(services.organizationId, claims.organizationId),
                eq(metricSamples.metric, params.metric),
            ]
            if (hasLabels) {
                retentionRawConditions.push(
                    sql`${metricSamples.labels} @> ${labelsJson}::jsonb`
                )
            }
            const rawRetention = await this.databaseService.db
                .select({
                    at: sql<
                        Date | string | null
                    >`min(${metricSamples.observedAt})`,
                })
                .from(metricSamples)
                .innerJoin(services, eq(services.id, metricSamples.serviceId))
                .where(and(...retentionRawConditions))
            const retentionRollupConditions = [
                eq(metricRollups.serviceId, claims.serviceId),
                eq(services.organizationId, claims.organizationId),
                eq(metricRollups.metric, params.metric),
            ]
            if (hasLabels) {
                retentionRollupConditions.push(
                    sql`${metricRollups.labels} @> ${labelsJson}::jsonb`
                )
            }
            const rollupRetention = await this.databaseService.db
                .select({
                    at: sql<
                        Date | string | null
                    >`min(${metricRollups.bucketStart})`,
                })
                .from(metricRollups)
                .innerJoin(services, eq(services.id, metricRollups.serviceId))
                .where(and(...retentionRollupConditions))
            const retentionCandidates = [
                dateOrNull(rawRetention[0]?.at),
                dateOrNull(rollupRetention[0]?.at),
            ].filter((date): date is Date => date !== null)
            const retentionFrom =
                retentionCandidates.length === 0
                    ? null
                    : new Date(
                          Math.min(
                              ...retentionCandidates.map((date) =>
                                  date.getTime()
                              )
                          )
                      )
            return { source, points, retentionFrom }
        }

        async recordUsageSamples(
            claims: WorkloadAssertionClaims,
            samples: readonly PreparedRuntimeUsageSample[]
        ): Promise<number> {
            if (samples.length === 0) return 0
            const inserted = await this.databaseService.db
                .insert(runtimeUsageSamples)
                .values(
                    samples.map((sample) => ({
                        sampleKey: sample.sampleKey,
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        environment: claims.environment,
                        nodeId: claims.node,
                        bucketStart: sample.bucketStart,
                        procedure: sample.procedure,
                        requests: sample.requests,
                        mutations: sample.mutations,
                        streamOpens: sample.streamOpens,
                        rateLimitRefusals: sample.rateLimitRefusals,
                        bytesIn: sample.bytesIn,
                        bytesOut: sample.bytesOut,
                        updatedAt: sample.updatedAt,
                    }))
                )
                .onConflictDoUpdate({
                    target: runtimeUsageSamples.sampleKey,
                    set: {
                        nodeId: sql`excluded.node_id`,
                        bucketStart: sql`excluded.bucket_start`,
                        procedure: sql`excluded.procedure`,
                        requests: sql`excluded.requests`,
                        mutations: sql`excluded.mutations`,
                        streamOpens: sql`excluded.stream_opens`,
                        rateLimitRefusals: sql`excluded.rate_limit_refusals`,
                        bytesIn: sql`excluded.bytes_in`,
                        bytesOut: sql`excluded.bytes_out`,
                        updatedAt: sql`excluded.updated_at`,
                    },
                })
                .returning({ id: runtimeUsageSamples.id })
            return inserted.length
        }

        async usageSeries(
            claims: WorkloadAssertionClaims,
            from: Date
        ): Promise<RuntimeUsageSampleRow[]> {
            const rows: RuntimeUsageSampleDbRow[] =
                await this.databaseService.db
                    .select()
                    .from(runtimeUsageSamples)
                    .where(
                        and(
                            eq(
                                runtimeUsageSamples.organizationId,
                                claims.organizationId
                            ),
                            eq(runtimeUsageSamples.serviceId, claims.serviceId),
                            eq(
                                runtimeUsageSamples.deploymentId,
                                claims.deploymentId
                            ),
                            eq(
                                runtimeUsageSamples.environment,
                                claims.environment
                            ),
                            gte(runtimeUsageSamples.bucketStart, from)
                        )
                    )
                    .orderBy(
                        asc(runtimeUsageSamples.bucketStart),
                        asc(runtimeUsageSamples.procedure)
                    )
            return rows.map((row) => ({
                bucketStart: row.bucketStart,
                procedure: row.procedure,
                requests: numberValue(row.requests),
                mutations: numberValue(row.mutations),
                streamOpens: numberValue(row.streamOpens),
                rateLimitRefusals: numberValue(row.rateLimitRefusals),
                bytesIn: numberValue(row.bytesIn),
                bytesOut: numberValue(row.bytesOut),
            }))
        }

        /**
         * Subscribe to a change trigger with one dedicated LISTEN connection.
         * Notifications are only hints: the caller reloads the authoritative
         * rows and ignores duplicates by cursor.
         */
        private async listenChannel(
            channel: string,
            onChange: () => void
        ): Promise<() => Promise<void>> {
            const db = this.databaseService.db as unknown as {
                readonly $client?: PgListenPool
            }
            const pool = db.$client
            if (pool === undefined || typeof pool.connect !== 'function') {
                throw new Error('Global database pool is unavailable')
            }
            const client = await pool.connect()
            const handle = (message: PgNotificationMessage): void => {
                if (
                    message.channel !== undefined &&
                    message.channel !== channel
                ) {
                    return
                }
                onChange()
            }
            client.on('notification', handle)
            try {
                await client.query(`LISTEN ${channel}`)
            } catch (error) {
                client.removeListener('notification', handle)
                try {
                    client.release()
                } catch {
                    // Release is best effort after a failed LISTEN.
                }
                throw error instanceof Error
                    ? error
                    : new Error('Could not LISTEN for runtime changes')
            }

            let closed = false
            return async () => {
                if (closed) return
                closed = true
                client.removeListener('notification', handle)
                try {
                    await client.query(`UNLISTEN ${channel}`)
                } catch {
                    // Best effort: releasing the connection also drops its LISTEN.
                } finally {
                    try {
                        client.release()
                    } catch {
                        // Already released.
                    }
                }
            }
        }

        /**
         * Subscribe to the change trigger with one dedicated LISTEN connection.
         * Notifications are only hints: the caller reloads the authoritative
         * snapshot and ignores duplicates by revision/etag.
         */
        async listenRuntimeAppChanges(
            onChange: () => void
        ): Promise<() => Promise<void>> {
            return this.listenChannel(RUNTIME_APP_CHANGE_CHANNEL, onChange)
        }

        async listenLogChanges(
            onChange: () => void
        ): Promise<() => Promise<void>> {
            return this.listenChannel(RUNTIME_LOG_CHANGE_CHANNEL, onChange)
        }
    }
}
