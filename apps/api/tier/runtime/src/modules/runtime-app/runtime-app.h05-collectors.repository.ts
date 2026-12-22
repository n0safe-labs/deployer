import { desc, eq } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeCollectorRuns,
    runtimeCollectorState,
    runtimeMetricHistoryRuns,
    runtimeMetricHistoryState,
    type RuntimeCollectorId,
    type RuntimeCollectorRunStatus,
    type RuntimeMetricHistoryRunStatus,
} from '@deployer/schema/global/runtime/runtime-app-h05-collectors'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { RuntimeAppAuditOutcome } from './runtime-app.g04.rules'

export type MetricHistoryStateView = {
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly checkpoint: Record<string, unknown> | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
}

export type MetricHistoryRunView = {
    readonly id: string
    readonly startedAt: Date
    readonly finishedAt: Date | null
    readonly status: RuntimeMetricHistoryRunStatus
    readonly samples: number
    readonly rollups: number
    readonly prunedRaw: number
    readonly prunedRollups: number
    readonly error: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
}

export type CollectorStateView = {
    readonly collectorId: RuntimeCollectorId
    readonly enabled: boolean
    readonly cursor: Record<string, unknown> | null
    readonly checkpoint: Record<string, unknown> | null
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
}

export type CollectorRunView = {
    readonly id: string
    readonly collectorId: RuntimeCollectorId
    readonly startedAt: Date
    readonly finishedAt: Date | null
    readonly status: RuntimeCollectorRunStatus
    readonly counts: Record<string, number>
    readonly error: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
}

export type CollectorAuditInput = {
    readonly claims: WorkloadAssertionClaims
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly outcome: RuntimeAppAuditOutcome
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
}

export type RuntimeAppH05CollectorsRepositoryShape = {
    readonly getMetricHistoryState: () => Promise<MetricHistoryStateView | null>
    readonly getLatestMetricHistoryRun: () => Promise<MetricHistoryRunView | null>
    readonly listCollectorStates: () => Promise<CollectorStateView[]>
    readonly listLatestCollectorRuns: () => Promise<CollectorRunView[]>
    readonly insertAudit: (input: CollectorAuditInput) => Promise<void>
}

export class RuntimeAppH05CollectorsRepository extends Context.Service<
    RuntimeAppH05CollectorsRepository,
    RuntimeAppH05CollectorsRepositoryShape
>()('runtime/RuntimeAppH05CollectorsRepository') {
    static readonly live = class RuntimeAppH05CollectorsRepositoryImpl implements RuntimeAppH05CollectorsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async getMetricHistoryState(): Promise<MetricHistoryStateView | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeMetricHistoryState)
                .where(eq(runtimeMetricHistoryState.id, 'metric-history'))
                .limit(1)
            const row = rows[0]
            if (row === undefined) return null
            return {
                leaseOwner: row.leaseOwner,
                leaseExpiresAt: row.leaseExpiresAt,
                checkpoint: row.checkpoint ?? null,
                lastSuccessAt: row.lastSuccessAt,
                lastError: row.lastError,
            }
        }

        async getLatestMetricHistoryRun(): Promise<MetricHistoryRunView | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeMetricHistoryRuns)
                .orderBy(
                    desc(runtimeMetricHistoryRuns.startedAt),
                    desc(runtimeMetricHistoryRuns.id)
                )
                .limit(1)
            const row = rows[0]
            if (row === undefined) return null
            return {
                id: row.id,
                startedAt: row.startedAt,
                finishedAt: row.finishedAt,
                status: row.status,
                samples: row.samples,
                rollups: row.rollups,
                prunedRaw: row.prunedRaw,
                prunedRollups: row.prunedRollups,
                error: row.error,
                refusalReason: row.refusalReason,
                dependency: row.dependency,
            }
        }

        async listCollectorStates(): Promise<CollectorStateView[]> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeCollectorState)
            return rows.map((row) => ({
                collectorId: row.collectorId,
                enabled: row.enabled,
                cursor: row.cursor ?? null,
                checkpoint: row.checkpoint ?? null,
                leaseOwner: row.leaseOwner,
                leaseExpiresAt: row.leaseExpiresAt,
                lastSuccessAt: row.lastSuccessAt,
                lastError: row.lastError,
                refusalReason: row.refusalReason,
                dependency: row.dependency,
                manualPath: row.manualPath,
            }))
        }

        async listLatestCollectorRuns(): Promise<CollectorRunView[]> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeCollectorRuns)
                .orderBy(
                    desc(runtimeCollectorRuns.startedAt),
                    desc(runtimeCollectorRuns.id)
                )
                .limit(200)
            return rows.map((row) => ({
                id: row.id,
                collectorId: row.collectorId,
                startedAt: row.startedAt,
                finishedAt: row.finishedAt,
                status: row.status,
                counts:
                    typeof row.counts === 'object' && row.counts !== null
                        ? (row.counts as Record<string, number>)
                        : {},
                error: row.error,
                refusalReason: row.refusalReason,
                dependency: row.dependency,
                manualPath: row.manualPath,
            }))
        }

        async insertAudit(input: CollectorAuditInput): Promise<void> {
            const { claims } = input
            await this.databaseService.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action: input.action,
                resourceType: input.resourceType,
                resourceId: input.resourceId,
                outcome: input.outcome,
                reason: input.reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: null,
                metadata: input.metadata ?? null,
                createdAt: new Date(),
            })
        }
    }
}
