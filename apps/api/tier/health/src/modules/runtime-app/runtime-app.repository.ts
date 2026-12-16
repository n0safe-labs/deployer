import { and, desc, eq, lt, or } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    healthChecks,
    runtimeHealthReports,
    type RuntimeHealthReportRow,
} from '@deployer/schema/global/health/health'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type {
    HealthReportCursor,
    RuntimeHealthComponent,
    RuntimeHealthDependency,
    RuntimeHealthLiveness,
    RuntimeHealthReadiness,
    RuntimeHealthTransition,
} from './health-report.model'

export type HealthRuntimeAppCheckRow = {
    readonly status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    readonly checkedAt: Date
}

export type RuntimeHealthReportInsert = {
    readonly runner: string
    readonly liveness: RuntimeHealthLiveness
    readonly readiness: RuntimeHealthReadiness
    readonly components: readonly RuntimeHealthComponent[]
    readonly dependencies: readonly RuntimeHealthDependency[]
    readonly details?: Record<string, unknown> | null | undefined
    readonly reportedAt: Date
}

export type HealthRuntimeAppReportListQuery = {
    readonly limit: number
    readonly cursor?: HealthReportCursor | null | undefined
}

export type HealthRuntimeAppRepositoryShape = {
    readonly service: (
        claims: WorkloadAssertionClaims
    ) => Promise<HealthRuntimeAppCheckRow | null>
    readonly latestReport: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeHealthReportRow | null>
    readonly insertReport: (
        claims: WorkloadAssertionClaims,
        report: RuntimeHealthReportInsert,
        transition: RuntimeHealthTransition,
        previousReadiness: RuntimeHealthReadiness | null
    ) => Promise<RuntimeHealthReportRow>
    readonly listReports: (
        claims: WorkloadAssertionClaims,
        query: HealthRuntimeAppReportListQuery
    ) => Promise<RuntimeHealthReportRow[]>
    readonly probe: (
        claims: WorkloadAssertionClaims
    ) => Promise<HealthRuntimeAppCheckRow | null>
}

/** Drizzle reads for the health domain app routes, scoped to service and environment. */
export class HealthRuntimeAppRepository extends Context.Service<
    HealthRuntimeAppRepository,
    HealthRuntimeAppRepositoryShape
>()('health/RuntimeAppRepository') {
    static readonly live = class HealthRuntimeAppRepositoryImpl implements HealthRuntimeAppRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async service(
            claims: WorkloadAssertionClaims
        ): Promise<HealthRuntimeAppCheckRow | null> {
            const rows = await this.databaseService.db
                .select({
                    status: healthChecks.status,
                    checkedAt: healthChecks.checkedAt,
                })
                .from(healthChecks)
                .where(
                    and(
                        eq(healthChecks.serviceId, claims.serviceId),
                        eq(healthChecks.environmentId, claims.environmentId)
                    )
                )
                .orderBy(desc(healthChecks.checkedAt))
                .limit(1)
            return rows[0] ?? null
        }

        async probe(
            claims: WorkloadAssertionClaims
        ): Promise<HealthRuntimeAppCheckRow | null> {
            return this.service(claims)
        }

        async latestReport(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeHealthReportRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeHealthReports)
                .where(
                    and(
                        eq(
                            runtimeHealthReports.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeHealthReports.serviceId, claims.serviceId),
                        eq(
                            runtimeHealthReports.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeHealthReports.environmentId,
                            claims.environmentId
                        ),
                        eq(runtimeHealthReports.environment, claims.environment)
                    )
                )
                .orderBy(
                    desc(runtimeHealthReports.receivedAt),
                    desc(runtimeHealthReports.id)
                )
                .limit(1)
            return rows[0] ?? null
        }

        async insertReport(
            claims: WorkloadAssertionClaims,
            report: RuntimeHealthReportInsert,
            transition: RuntimeHealthTransition,
            previousReadiness: RuntimeHealthReadiness | null
        ): Promise<RuntimeHealthReportRow> {
            const rows = await this.databaseService.db
                .insert(runtimeHealthReports)
                .values({
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    nodeId: claims.node,
                    runner: report.runner,
                    liveness: report.liveness,
                    readiness: report.readiness,
                    previousReadiness,
                    transition,
                    components: [...report.components],
                    dependencies: [...report.dependencies],
                    details: report.details ?? null,
                    reportedAt: report.reportedAt,
                })
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('runtime health report insert returned no row')
            }
            return row
        }

        async listReports(
            claims: WorkloadAssertionClaims,
            query: HealthRuntimeAppReportListQuery
        ): Promise<RuntimeHealthReportRow[]> {
            const filters = [
                eq(runtimeHealthReports.organizationId, claims.organizationId),
                eq(runtimeHealthReports.serviceId, claims.serviceId),
                eq(runtimeHealthReports.deploymentId, claims.deploymentId),
                eq(runtimeHealthReports.environmentId, claims.environmentId),
                eq(runtimeHealthReports.environment, claims.environment),
            ]
            const cursor = query.cursor ?? null
            if (cursor !== null) {
                const keyset = or(
                    lt(runtimeHealthReports.receivedAt, cursor.receivedAt),
                    and(
                        eq(runtimeHealthReports.receivedAt, cursor.receivedAt),
                        lt(runtimeHealthReports.id, cursor.id)
                    )
                )
                if (keyset !== undefined) filters.push(keyset)
            }
            return this.databaseService.db
                .select()
                .from(runtimeHealthReports)
                .where(and(...filters))
                .orderBy(
                    desc(runtimeHealthReports.receivedAt),
                    desc(runtimeHealthReports.id)
                )
                .limit(query.limit + 1)
        }
    }
}
