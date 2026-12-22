import { and, desc, eq, isNull, lte, or } from 'drizzle-orm'
import { Context } from 'effect'

import {
    runtimeLogs,
    type NewRuntimeLogRow,
} from '@deployer/schema/global/runtime/logs'
import {
    serviceMetricSamples,
    type NewServiceMetricSampleRow,
} from '@deployer/schema/global/runtime/metric-sample'
import {
    runtimeCollectorRuns,
    runtimeCollectorState,
    type RuntimeCollectorId,
    type RuntimeCollectorKind,
    type RuntimeCollectorProvider,
    type RuntimeCollectorRunRow,
    type RuntimeCollectorRunStatus,
    type RuntimeCollectorStateRow,
} from '@deployer/schema/global/runtime/runtime-app-h05-collectors'
import { services } from '@deployer/schema/global/project/deployment'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    collectorDefinition,
    type CollectorServiceTenantRow,
} from './collectors.rules'

export type CollectorStateRecord = {
    readonly collectorId: RuntimeCollectorId
    readonly provider: RuntimeCollectorProvider
    readonly kind: RuntimeCollectorKind
    readonly enabled: boolean
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly cursor: Record<string, unknown> | null
    readonly checkpoint: Record<string, unknown> | null
    readonly lastStartedAt: Date | null
    readonly lastFinishedAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly updatedAt: Date
}

export type CollectorRunCounts = {
    readonly samples?: number
    readonly logs?: number
    readonly skipped?: number
    readonly failed?: number
}

export type CollectorRunRecord = {
    readonly id: string
    readonly collectorId: RuntimeCollectorId
    readonly provider: RuntimeCollectorProvider
    readonly kind: RuntimeCollectorKind
    readonly startedAt: Date
    readonly finishedAt: Date | null
    readonly status: RuntimeCollectorRunStatus
    readonly counts: CollectorRunCounts
    readonly error: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly leaseOwner: string | null
    readonly createdAt: Date
}

export type CollectorRunFinish = {
    readonly collectorId: RuntimeCollectorId
    readonly provider: RuntimeCollectorProvider
    readonly kind: RuntimeCollectorKind
    readonly owner: string
    readonly startedAt: Date
    readonly finishedAt: Date
    readonly status: RuntimeCollectorRunStatus
    readonly counts: CollectorRunCounts
    readonly error?: string | null
    readonly refusalReason?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
}

export type CollectorRepositoryShape = {
    readonly listStates: () => Promise<CollectorStateRecord[]>
    readonly getState: (
        collectorId: RuntimeCollectorId
    ) => Promise<CollectorStateRecord>
    readonly latestRun: (
        collectorId: RuntimeCollectorId
    ) => Promise<CollectorRunRecord | null>
    readonly listLatestRuns: () => Promise<CollectorRunRecord[]>
    readonly claimLease: (input: {
        readonly collectorId: RuntimeCollectorId
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }) => Promise<boolean>
    readonly releaseLease: (input: {
        readonly collectorId: RuntimeCollectorId
        readonly owner: string
        readonly now: Date
    }) => Promise<boolean>
    readonly beginRun: (input: {
        readonly collectorId: RuntimeCollectorId
        readonly owner: string
        readonly startedAt: Date
    }) => Promise<boolean>
    readonly saveCursor: (input: {
        readonly collectorId: RuntimeCollectorId
        readonly owner: string
        readonly cursor: Record<string, unknown>
        readonly now: Date
    }) => Promise<boolean>
    readonly finishRun: (
        input: CollectorRunFinish
    ) => Promise<CollectorRunRecord>
    readonly resolveServiceTenant: (
        serviceId: string
    ) => Promise<CollectorServiceTenantRow | null>
    readonly insertLogs: (rows: readonly NewRuntimeLogRow[]) => Promise<number>
    readonly insertMetricSamples: (
        rows: readonly NewServiceMetricSampleRow[]
    ) => Promise<number>
}

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function mapStateRow(row: RuntimeCollectorStateRow): CollectorStateRecord {
    return {
        collectorId: row.collectorId,
        provider: row.provider,
        kind: row.kind,
        enabled: row.enabled,
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt,
        cursor: row.cursor ?? null,
        checkpoint: row.checkpoint ?? null,
        lastStartedAt: row.lastStartedAt,
        lastFinishedAt: row.lastFinishedAt,
        lastSuccessAt: row.lastSuccessAt,
        lastError: row.lastError,
        refusalReason: row.refusalReason,
        dependency: row.dependency,
        manualPath: row.manualPath,
        updatedAt: row.updatedAt,
    }
}

function mapRunRow(row: RuntimeCollectorRunRow): CollectorRunRecord {
    const counts =
        typeof row.counts === 'object' && row.counts !== null
            ? (row.counts as CollectorRunCounts)
            : {}
    return {
        id: row.id,
        collectorId: row.collectorId,
        provider: row.provider,
        kind: row.kind,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        status: row.status,
        counts,
        error: row.error,
        refusalReason: row.refusalReason,
        dependency: row.dependency,
        manualPath: row.manualPath,
        leaseOwner: row.leaseOwner,
        createdAt: row.createdAt,
    }
}

export class CollectorRepository extends Context.Service<
    CollectorRepository,
    CollectorRepositoryShape
>()('runtime/CollectorRepository') {
    static readonly live = class CollectorRepositoryImpl implements CollectorRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        private async ensureState(
            collectorId: RuntimeCollectorId
        ): Promise<void> {
            const definition = collectorDefinition(collectorId)
            await this.db
                .insert(runtimeCollectorState)
                .values({
                    collectorId,
                    provider: definition.provider,
                    kind: definition.kind,
                })
                .onConflictDoNothing()
        }

        async listStates(): Promise<CollectorStateRecord[]> {
            const rows = await this.db.select().from(runtimeCollectorState)
            return rows.map(mapStateRow)
        }

        async getState(
            collectorId: RuntimeCollectorId
        ): Promise<CollectorStateRecord> {
            await this.ensureState(collectorId)
            const rows = await this.db
                .select()
                .from(runtimeCollectorState)
                .where(eq(runtimeCollectorState.collectorId, collectorId))
                .limit(1)
            const row = rows[0]
            if (row === undefined) {
                const definition = collectorDefinition(collectorId)
                return {
                    collectorId,
                    provider: definition.provider,
                    kind: definition.kind,
                    enabled: true,
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    cursor: null,
                    checkpoint: null,
                    lastStartedAt: null,
                    lastFinishedAt: null,
                    lastSuccessAt: null,
                    lastError: null,
                    refusalReason: null,
                    dependency: null,
                    manualPath: null,
                    updatedAt: new Date(0),
                }
            }
            return mapStateRow(row)
        }

        async latestRun(
            collectorId: RuntimeCollectorId
        ): Promise<CollectorRunRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeCollectorRuns)
                .where(eq(runtimeCollectorRuns.collectorId, collectorId))
                .orderBy(
                    desc(runtimeCollectorRuns.startedAt),
                    desc(runtimeCollectorRuns.id)
                )
                .limit(1)
            return rows[0] === undefined ? null : mapRunRow(rows[0])
        }

        async listLatestRuns(): Promise<CollectorRunRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeCollectorRuns)
                .orderBy(
                    desc(runtimeCollectorRuns.startedAt),
                    desc(runtimeCollectorRuns.id)
                )
                .limit(200)
            return rows.map(mapRunRow)
        }

        async claimLease(input: {
            readonly collectorId: RuntimeCollectorId
            readonly owner: string
            readonly now: Date
            readonly leaseMs: number
        }): Promise<boolean> {
            await this.ensureState(input.collectorId)
            const expiresAt = new Date(input.now.getTime() + input.leaseMs)
            const rows = await this.db
                .update(runtimeCollectorState)
                .set({
                    leaseOwner: input.owner,
                    leaseExpiresAt: expiresAt,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(
                            runtimeCollectorState.collectorId,
                            input.collectorId
                        ),
                        or(
                            isNull(runtimeCollectorState.leaseOwner),
                            isNull(runtimeCollectorState.leaseExpiresAt),
                            lte(runtimeCollectorState.leaseExpiresAt, input.now)
                        )
                    )
                )
                .returning({ collectorId: runtimeCollectorState.collectorId })
            return rows.length > 0
        }

        async releaseLease(input: {
            readonly collectorId: RuntimeCollectorId
            readonly owner: string
            readonly now: Date
        }): Promise<boolean> {
            const rows = await this.db
                .update(runtimeCollectorState)
                .set({
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(
                            runtimeCollectorState.collectorId,
                            input.collectorId
                        ),
                        eq(runtimeCollectorState.leaseOwner, input.owner)
                    )
                )
                .returning({ collectorId: runtimeCollectorState.collectorId })
            return rows.length > 0
        }

        async beginRun(input: {
            readonly collectorId: RuntimeCollectorId
            readonly owner: string
            readonly startedAt: Date
        }): Promise<boolean> {
            const rows = await this.db
                .update(runtimeCollectorState)
                .set({
                    lastStartedAt: input.startedAt,
                    updatedAt: input.startedAt,
                })
                .where(
                    and(
                        eq(
                            runtimeCollectorState.collectorId,
                            input.collectorId
                        ),
                        eq(runtimeCollectorState.leaseOwner, input.owner)
                    )
                )
                .returning({ collectorId: runtimeCollectorState.collectorId })
            return rows.length > 0
        }

        async saveCursor(input: {
            readonly collectorId: RuntimeCollectorId
            readonly owner: string
            readonly cursor: Record<string, unknown>
            readonly now: Date
        }): Promise<boolean> {
            const rows = await this.db
                .update(runtimeCollectorState)
                .set({
                    cursor: input.cursor,
                    checkpoint: input.cursor,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(
                            runtimeCollectorState.collectorId,
                            input.collectorId
                        ),
                        eq(runtimeCollectorState.leaseOwner, input.owner)
                    )
                )
                .returning({ collectorId: runtimeCollectorState.collectorId })
            return rows.length > 0
        }

        async finishRun(
            input: CollectorRunFinish
        ): Promise<CollectorRunRecord> {
            const counts = {
                ...(input.counts.samples === undefined
                    ? {}
                    : { samples: input.counts.samples }),
                ...(input.counts.logs === undefined
                    ? {}
                    : { logs: input.counts.logs }),
                ...(input.counts.skipped === undefined
                    ? {}
                    : { skipped: input.counts.skipped }),
                ...(input.counts.failed === undefined
                    ? {}
                    : { failed: input.counts.failed }),
            }
            const rows = await this.db
                .insert(runtimeCollectorRuns)
                .values({
                    collectorId: input.collectorId,
                    provider: input.provider,
                    kind: input.kind,
                    startedAt: input.startedAt,
                    finishedAt: input.finishedAt,
                    status: input.status,
                    counts,
                    error: input.error ?? null,
                    refusalReason: input.refusalReason ?? null,
                    dependency: input.dependency ?? null,
                    manualPath: input.manualPath ?? null,
                    leaseOwner: input.owner,
                })
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('collector run insert returned no row')
            }
            const succeeded = input.status === 'succeeded'
            const refused = input.status === 'refused'
            const error = succeeded
                ? null
                : (input.error ?? input.refusalReason ?? input.status)
            await this.db
                .update(runtimeCollectorState)
                .set({
                    lastFinishedAt: input.finishedAt,
                    ...(succeeded
                        ? { lastSuccessAt: input.finishedAt, lastError: null }
                        : { lastError: error }),
                    refusalReason: refused
                        ? (input.refusalReason ??
                          'collector_dependency_missing')
                        : null,
                    dependency: refused ? (input.dependency ?? null) : null,
                    manualPath: refused ? (input.manualPath ?? null) : null,
                    updatedAt: input.finishedAt,
                })
                .where(eq(runtimeCollectorState.collectorId, input.collectorId))
            return mapRunRow(row)
        }

        async resolveServiceTenant(
            serviceId: string
        ): Promise<CollectorServiceTenantRow | null> {
            if (!UUID_SHAPE.test(serviceId)) return null
            const rows = await this.db
                .select({
                    id: services.id,
                    organizationId: services.organizationId,
                    projectId: services.projectId,
                    name: services.name,
                })
                .from(services)
                .where(eq(services.id, serviceId))
                .limit(1)
            return rows[0] ?? null
        }

        async insertLogs(rows: readonly NewRuntimeLogRow[]): Promise<number> {
            if (rows.length === 0) return 0
            const inserted = await this.db
                .insert(runtimeLogs)
                .values([...rows])
                .onConflictDoNothing({ target: runtimeLogs.fingerprint })
                .returning({ id: runtimeLogs.id })
            return inserted.length
        }

        async insertMetricSamples(
            rows: readonly NewServiceMetricSampleRow[]
        ): Promise<number> {
            if (rows.length === 0) return 0
            const inserted = await this.db
                .insert(serviceMetricSamples)
                .values([...rows])
                .onConflictDoNothing({
                    target: [
                        serviceMetricSamples.seriesKey,
                        serviceMetricSamples.observedAt,
                    ],
                })
                .returning({ id: serviceMetricSamples.id })
            return inserted.length
        }
    }
}
