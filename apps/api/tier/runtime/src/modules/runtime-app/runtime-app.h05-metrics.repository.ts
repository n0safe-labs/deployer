import { and, asc, desc, eq, gt, gte, lte, sql } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppMetricEmitRequests,
    runtimeAppScrapeConfigs,
    type RuntimeAppMetricEmitRequestRow,
    type RuntimeAppScrapeConfigRow,
} from '@deployer/schema/global/runtime/runtime-app-h05-metrics'
import {
    serviceMetricSamples,
    type ServiceMetricSampleRow,
} from '@deployer/schema/global/runtime/metric-sample'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RUNTIME_H05_METRICS_LISTEN_CHANNEL,
    type NormalizedScrapeConfig,
    type PreparedMetricSample,
} from './runtime-app.h05-metrics.rules'

export type RuntimeH05MetricsRepositoryShape = {
    readonly insertMetricSamples: (
        claims: WorkloadAssertionClaims,
        samples: readonly PreparedMetricSample[]
    ) => Promise<{ readonly accepted: number; readonly sampleIds: string[] }>
    readonly findEmitRequest: (
        claims: WorkloadAssertionClaims,
        idempotencyKey: string
    ) => Promise<RuntimeAppMetricEmitRequestRow | null>
    readonly insertEmitRequest: (
        claims: WorkloadAssertionClaims,
        record: {
            readonly idempotencyKey: string
            readonly fingerprint: string
            readonly requestHash: string
            readonly response: Record<string, unknown> | null
            readonly pointCount: number
            readonly createdAt: Date
            readonly expiresAt: Date
        }
    ) => Promise<RuntimeAppMetricEmitRequestRow | null>
    readonly countEmitRequestsSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly sumEmitPointsSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly streamMetricSamples: (
        claims: WorkloadAssertionClaims,
        params: {
            readonly metric?: string
            readonly labels?: Record<string, string>
            readonly after?: { readonly at: Date; readonly id: string } | null
            readonly limit: number
            readonly since?: Date
            readonly until?: Date
            readonly order: 'after' | 'tail'
        }
    ) => Promise<ServiceMetricSampleRow[]>
    readonly listenMetricSamplesChanges: (
        onChange: () => void
    ) => Promise<() => Promise<void>>
    readonly getScrapeConfig: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppScrapeConfigRow | null>
    readonly insertScrapeConfig: (
        claims: WorkloadAssertionClaims,
        config: NormalizedScrapeConfig,
        authSecretRef: string | null,
        now: Date
    ) => Promise<RuntimeAppScrapeConfigRow>
    readonly updateScrapeConfig: (
        claims: WorkloadAssertionClaims,
        id: string,
        expectedVersion: number,
        config: NormalizedScrapeConfig,
        authSecretRef: string | null | undefined,
        now: Date
    ) => Promise<RuntimeAppScrapeConfigRow | null>
    readonly deleteScrapeConfig: (
        claims: WorkloadAssertionClaims
    ) => Promise<boolean>
    readonly recordAudit: (
        claims: WorkloadAssertionClaims,
        action: string,
        resourceType: string,
        resourceId: string | null,
        outcome: 'allowed' | 'denied' | 'failed',
        reason?: string | null,
        metadata?: Record<string, unknown> | null
    ) => Promise<void>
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

function scopeConditions(claims: WorkloadAssertionClaims) {
    return [
        eq(serviceMetricSamples.organizationId, claims.organizationId),
        eq(serviceMetricSamples.serviceId, claims.serviceId),
        eq(serviceMetricSamples.projectId, claims.projectId),
        eq(serviceMetricSamples.environment, claims.environment),
        eq(serviceMetricSamples.source, 'service'),
    ]
}

function scrapeScopeConditions(claims: WorkloadAssertionClaims) {
    return [
        eq(runtimeAppScrapeConfigs.organizationId, claims.organizationId),
        eq(runtimeAppScrapeConfigs.serviceId, claims.serviceId),
        eq(runtimeAppScrapeConfigs.projectId, claims.projectId),
        eq(runtimeAppScrapeConfigs.environment, claims.environment),
    ]
}

function cursorCondition(cursor: { readonly at: Date; readonly id: string }) {
    const numericId = Number(cursor.id)
    if (Number.isSafeInteger(numericId) && String(numericId) === cursor.id) {
        return sql`(${serviceMetricSamples.observedAt} > ${cursor.at} OR (${serviceMetricSamples.observedAt} = ${cursor.at} AND ${serviceMetricSamples.id} > ${numericId}))`
    }
    return sql`(${serviceMetricSamples.observedAt} > ${cursor.at} OR (${serviceMetricSamples.observedAt} = ${cursor.at} AND ${serviceMetricSamples.id}::text > ${cursor.id}))`
}

export class RuntimeH05MetricsRepository extends Context.Service<
    RuntimeH05MetricsRepository,
    RuntimeH05MetricsRepositoryShape
>()('runtime/RuntimeH05MetricsRepository') {
    static readonly live = class RuntimeH05MetricsRepositoryImpl implements RuntimeH05MetricsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async insertMetricSamples(
            claims: WorkloadAssertionClaims,
            samples: readonly PreparedMetricSample[]
        ): Promise<{
            readonly accepted: number
            readonly sampleIds: string[]
        }> {
            if (samples.length === 0) {
                return { accepted: 0, sampleIds: [] }
            }
            const inserted = await this.databaseService.db
                .insert(serviceMetricSamples)
                .values(
                    samples.map((sample) => ({
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        serviceId: claims.serviceId,
                        environment: claims.environment,
                        seriesKey: sample.seriesKey,
                        source: 'service' as const,
                        metric: sample.metric,
                        kind: sample.kind,
                        value: sample.value,
                        labels: sample.labels,
                        observedAt: sample.observedAt,
                        expiresAt: sample.expiresAt,
                    }))
                )
                .onConflictDoNothing({
                    target: [
                        serviceMetricSamples.seriesKey,
                        serviceMetricSamples.observedAt,
                    ],
                })
                .returning({ id: serviceMetricSamples.id })
            const sampleIds = inserted.map((row) => String(row.id))
            return { accepted: sampleIds.length, sampleIds }
        }

        async findEmitRequest(
            claims: WorkloadAssertionClaims,
            idempotencyKey: string
        ): Promise<RuntimeAppMetricEmitRequestRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppMetricEmitRequests)
                .where(
                    and(
                        eq(
                            runtimeAppMetricEmitRequests.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppMetricEmitRequests.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppMetricEmitRequests.idempotencyKey,
                            idempotencyKey
                        )
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async insertEmitRequest(
            claims: WorkloadAssertionClaims,
            record: {
                readonly idempotencyKey: string
                readonly fingerprint: string
                readonly requestHash: string
                readonly response: Record<string, unknown> | null
                readonly pointCount: number
                readonly createdAt: Date
                readonly expiresAt: Date
            }
        ): Promise<RuntimeAppMetricEmitRequestRow | null> {
            const inserted = await this.databaseService.db
                .insert(runtimeAppMetricEmitRequests)
                .values({
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    idempotencyKey: record.idempotencyKey,
                    fingerprint: record.fingerprint,
                    requestHash: record.requestHash,
                    response: record.response,
                    pointCount: record.pointCount,
                    createdAt: record.createdAt,
                    expiresAt: record.expiresAt,
                })
                .onConflictDoNothing()
                .returning()
            return inserted[0] ?? null
        }

        async countEmitRequestsSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.databaseService.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppMetricEmitRequests)
                .where(
                    and(
                        eq(
                            runtimeAppMetricEmitRequests.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppMetricEmitRequests.serviceId,
                            claims.serviceId
                        ),
                        gte(runtimeAppMetricEmitRequests.createdAt, since)
                    )
                )
            const row = rows[0]
            return typeof row?.count === 'number'
                ? row.count
                : Number(row?.count ?? 0)
        }

        async sumEmitPointsSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.databaseService.db
                .select({
                    points: sql<number>`coalesce(sum(${runtimeAppMetricEmitRequests.pointCount}), 0)::int`,
                })
                .from(runtimeAppMetricEmitRequests)
                .where(
                    and(
                        eq(
                            runtimeAppMetricEmitRequests.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppMetricEmitRequests.serviceId,
                            claims.serviceId
                        ),
                        gte(runtimeAppMetricEmitRequests.createdAt, since)
                    )
                )
            const row = rows[0]
            return typeof row?.points === 'number'
                ? row.points
                : Number(row?.points ?? 0)
        }

        async streamMetricSamples(
            claims: WorkloadAssertionClaims,
            params: {
                readonly metric?: string
                readonly labels?: Record<string, string>
                readonly after?: {
                    readonly at: Date
                    readonly id: string
                } | null
                readonly limit: number
                readonly since?: Date
                readonly until?: Date
                readonly order: 'after' | 'tail'
            }
        ): Promise<ServiceMetricSampleRow[]> {
            const conditions = [...scopeConditions(claims)]
            if (params.metric !== undefined) {
                conditions.push(eq(serviceMetricSamples.metric, params.metric))
            }
            if (
                params.labels !== undefined &&
                Object.keys(params.labels).length > 0
            ) {
                conditions.push(
                    sql`${serviceMetricSamples.labels} @> ${JSON.stringify(params.labels)}::jsonb`
                )
            }
            if (params.since !== undefined) {
                conditions.push(
                    gte(serviceMetricSamples.observedAt, params.since)
                )
            }
            if (params.until !== undefined) {
                conditions.push(
                    lte(serviceMetricSamples.observedAt, params.until)
                )
            }
            if (params.after !== undefined && params.after !== null) {
                conditions.push(cursorCondition(params.after))
            }
            const limit = Math.min(Math.max(params.limit, 1), 500)
            if (params.order === 'tail') {
                const rows = await this.databaseService.db
                    .select()
                    .from(serviceMetricSamples)
                    .where(and(...conditions))
                    .orderBy(
                        desc(serviceMetricSamples.observedAt),
                        desc(serviceMetricSamples.id)
                    )
                    .limit(limit)
                return [...rows].reverse()
            }
            return this.databaseService.db
                .select()
                .from(serviceMetricSamples)
                .where(and(...conditions))
                .orderBy(
                    asc(serviceMetricSamples.observedAt),
                    asc(serviceMetricSamples.id)
                )
                .limit(limit)
        }

        async listenMetricSamplesChanges(
            onChange: () => void
        ): Promise<() => Promise<void>> {
            const db = this.databaseService.db as unknown as {
                readonly $client?: PgListenPool
            }
            const pool = db.$client
            if (pool === undefined || typeof pool.connect !== 'function') {
                throw new Error('Global database pool is unavailable')
            }
            const channel = RUNTIME_H05_METRICS_LISTEN_CHANNEL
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
                    : new Error('Could not LISTEN for metric changes')
            }
            let closed = false
            return async () => {
                if (closed) return
                closed = true
                client.removeListener('notification', handle)
                try {
                    await client.query(`UNLISTEN ${channel}`)
                } catch {
                    // Best effort: releasing the connection drops its LISTEN.
                } finally {
                    try {
                        client.release()
                    } catch {
                        // Already released.
                    }
                }
            }
        }

        async getScrapeConfig(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppScrapeConfigRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppScrapeConfigs)
                .where(and(...scrapeScopeConditions(claims)))
                .limit(1)
            return rows[0] ?? null
        }

        async insertScrapeConfig(
            claims: WorkloadAssertionClaims,
            config: NormalizedScrapeConfig,
            authSecretRef: string | null,
            now: Date
        ): Promise<RuntimeAppScrapeConfigRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppScrapeConfigs)
                .values({
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    enabled: config.enabled,
                    path: config.path,
                    port: config.port,
                    scheme: config.scheme,
                    intervalSeconds: config.intervalSeconds,
                    timeoutMs: config.timeoutMs,
                    labels: config.labels,
                    authSecretRef,
                    version: 1,
                    createdAt: now,
                    updatedAt: now,
                })
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('Scrape configuration insert returned no row')
            }
            return row
        }

        async updateScrapeConfig(
            claims: WorkloadAssertionClaims,
            id: string,
            expectedVersion: number,
            config: NormalizedScrapeConfig,
            authSecretRef: string | null | undefined,
            now: Date
        ): Promise<RuntimeAppScrapeConfigRow | null> {
            const rows = await this.databaseService.db
                .update(runtimeAppScrapeConfigs)
                .set({
                    enabled: config.enabled,
                    path: config.path,
                    port: config.port,
                    scheme: config.scheme,
                    intervalSeconds: config.intervalSeconds,
                    timeoutMs: config.timeoutMs,
                    labels: config.labels,
                    ...(authSecretRef === undefined ? {} : { authSecretRef }),
                    version: expectedVersion + 1,
                    updatedAt: now,
                })
                .where(
                    and(
                        ...scrapeScopeConditions(claims),
                        eq(runtimeAppScrapeConfigs.id, id),
                        eq(runtimeAppScrapeConfigs.version, expectedVersion)
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async deleteScrapeConfig(
            claims: WorkloadAssertionClaims
        ): Promise<boolean> {
            const rows = await this.databaseService.db
                .delete(runtimeAppScrapeConfigs)
                .where(and(...scrapeScopeConditions(claims)))
                .returning({ id: runtimeAppScrapeConfigs.id })
            return rows.length > 0
        }

        async recordAudit(
            claims: WorkloadAssertionClaims,
            action: string,
            resourceType: string,
            resourceId: string | null,
            outcome: 'allowed' | 'denied' | 'failed',
            reason?: string | null,
            metadata?: Record<string, unknown> | null
        ): Promise<void> {
            await this.databaseService.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action,
                resourceType,
                resourceId,
                outcome,
                reason: reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: null,
                metadata: metadata ?? null,
                createdAt: new Date(),
            })
        }
    }
}
