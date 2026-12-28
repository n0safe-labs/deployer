import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    isNotNull,
    lte,
    notInArray,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    RuntimeContainerServiceMapOutput,
    RuntimeDeploymentAccessRouteFactsOutput,
    RuntimeDeploymentEventContextOutput,
    RuntimeDeploymentRouteFactsOutput,
    RuntimeDeploymentStatsByServiceOutput,
    RuntimeDeploymentsByIdsOutput,
    RuntimeDeploymentsInRangeOutput,
    RuntimeEncryptedColumnKeyCountsOutput,
    RuntimeEnvironmentDeploymentStatusesOutput,
    RuntimeLatestDeploymentsByServiceOutput,
    RuntimeLatestSuccessfulDeploymentAtOutput,
    RuntimeLatestSuccessfulEnvironmentByServiceOutput,
    RuntimeRollbacksInRangeOutput,
    RuntimeSchedulesByServiceIdsOutput,
} from '@deployer/runtime-contracts'
import {
    deploymentRollbacks,
    deployments,
} from '@deployer/schema/global/runtime/deployment'
import { serviceSchedules } from '@deployer/schema/global/runtime/schedule'
import * as runtimeSchema from '@deployer/schema/service/runtime'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { storedSecretsReportForSchema } from '@deployer/shared/core/modules/secrets/stored-secrets'

function numberOrZero(value: unknown): number {
    if (value === null || value === undefined) return 0
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

const LIVE_EXCLUDED_STATUSES = ['success', 'failed', 'cancelled'] as const

const deploymentSummaryColumns = {
    id: deployments.id,
    serviceId: deployments.serviceId,
    status: deployments.status,
    createdAt: deployments.createdAt,
    deployCompletedAt: deployments.deployCompletedAt,
    errorMessage: deployments.errorMessage,
} as const

const deploymentRouteFactColumns = {
    id: deployments.id,
    serviceId: deployments.serviceId,
    status: deployments.status,
    environment: deployments.environment,
    containerName: deployments.containerName,
    metadata: deployments.metadata,
    createdAt: deployments.createdAt,
} as const

export type InternalReadsRepositoryShape = {
    readonly deploymentsByIds: (
        ids: readonly string[]
    ) => Effect.Effect<
        RuntimeDeploymentsByIdsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly latestDeploymentsByService: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        RuntimeLatestDeploymentsByServiceOutput,
        StorageFailure,
        DatabasePort
    >
    readonly deploymentsInRange: (
        start: Date,
        end: Date,
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        RuntimeDeploymentsInRangeOutput,
        StorageFailure,
        DatabasePort
    >
    readonly rollbacksInRange: (
        start: Date,
        end: Date
    ) => Effect.Effect<
        RuntimeRollbacksInRangeOutput,
        StorageFailure,
        DatabasePort
    >
    readonly deploymentStatsByService: (
        serviceIds: readonly string[],
        monthStart: Date
    ) => Effect.Effect<
        RuntimeDeploymentStatsByServiceOutput,
        StorageFailure,
        DatabasePort
    >
    readonly latestSuccessfulDeploymentAt: (
        environmentId: string,
        serviceId?: string,
        organizationId?: string
    ) => Effect.Effect<
        RuntimeLatestSuccessfulDeploymentAtOutput,
        StorageFailure,
        DatabasePort
    >
    readonly environmentDeploymentStatuses: (
        environmentId: string,
        serviceIds: readonly string[]
    ) => Effect.Effect<
        RuntimeEnvironmentDeploymentStatusesOutput,
        StorageFailure,
        DatabasePort
    >
    readonly latestSuccessfulEnvironmentByService: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        RuntimeLatestSuccessfulEnvironmentByServiceOutput,
        StorageFailure,
        DatabasePort
    >
    readonly containerServiceMap: () => Effect.Effect<
        RuntimeContainerServiceMapOutput,
        StorageFailure,
        DatabasePort
    >
    readonly deploymentRouteFacts: () => Effect.Effect<
        RuntimeDeploymentRouteFactsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly deploymentAccessRouteFacts: () => Effect.Effect<
        RuntimeDeploymentAccessRouteFactsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly deploymentEventContext: (
        deploymentId: string
    ) => Effect.Effect<
        RuntimeDeploymentEventContextOutput,
        StorageFailure,
        DatabasePort
    >
    readonly schedulesByServiceIds: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        RuntimeSchedulesByServiceIdsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly encryptedColumnKeyCounts: () => Effect.Effect<
        RuntimeEncryptedColumnKeyCountsOutput,
        StorageFailure,
        DatabasePort
    >
}

export class InternalReadsRepositoryImpl
    implements InternalReadsRepositoryShape
{
    deploymentsByIds(
        ids: readonly string[]
    ): ReturnType<InternalReadsRepositoryShape['deploymentsByIds']> {
        return Effect.gen(function* () {
            if (ids.length === 0) return { rows: [] }
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: deployments.id,
                            serviceId: deployments.serviceId,
                            status: deployments.status,
                            environment: deployments.environment,
                            environmentId: deployments.environmentId,
                            containerName: deployments.containerName,
                            containerImage: deployments.containerImage,
                            createdAt: deployments.createdAt,
                            deployCompletedAt: deployments.deployCompletedAt,
                            errorMessage: deployments.errorMessage,
                        })
                        .from(deployments)
                        .where(inArray(deployments.id, [...ids]))
                    return { rows }
                })
            )
        })
    }

    latestDeploymentsByService(
        serviceIds: readonly string[]
    ): ReturnType<
        InternalReadsRepositoryShape['latestDeploymentsByService']
    > {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return { rows: [] }
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .selectDistinctOn(
                            [deployments.serviceId],
                            deploymentSummaryColumns
                        )
                        .from(deployments)
                        .where(
                            inArray(deployments.serviceId, [...serviceIds])
                        )
                        .orderBy(
                            deployments.serviceId,
                            desc(deployments.createdAt)
                        )
                    return { rows }
                })
            )
        })
    }

    deploymentsInRange(
        start: Date,
        end: Date,
        serviceIds?: readonly string[]
    ): ReturnType<InternalReadsRepositoryShape['deploymentsInRange']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const conditions: SQL[] = [
                        gte(deployments.createdAt, start),
                        lte(deployments.createdAt, end),
                    ]
                    if (serviceIds !== undefined && serviceIds.length > 0) {
                        conditions.push(
                            inArray(deployments.serviceId, [...serviceIds])
                        )
                    }
                    const rows = yield* db
                        .select(deploymentSummaryColumns)
                        .from(deployments)
                        .where(and(...conditions))
                        .orderBy(asc(deployments.createdAt))
                    return { rows }
                })
            )
        })
    }

    rollbacksInRange(
        start: Date,
        end: Date
    ): ReturnType<InternalReadsRepositoryShape['rollbacksInRange']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            fromDeploymentId:
                                deploymentRollbacks.fromDeploymentId,
                            status: deploymentRollbacks.status,
                            startedAt: deploymentRollbacks.startedAt,
                            completedAt: deploymentRollbacks.completedAt,
                        })
                        .from(deploymentRollbacks)
                        .where(
                            and(
                                gte(deploymentRollbacks.startedAt, start),
                                lte(deploymentRollbacks.startedAt, end)
                            )
                        )
                    return { rows }
                })
            )
        })
    }

    deploymentStatsByService(
        serviceIds: readonly string[],
        monthStart: Date
    ): ReturnType<
        InternalReadsRepositoryShape['deploymentStatsByService']
    > {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return { stats: [] }
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const latestRows = yield* db
                        .selectDistinctOn([deployments.serviceId], {
                            serviceId: deployments.serviceId,
                            id: deployments.id,
                            status: deployments.status,
                            createdAt: deployments.createdAt,
                        })
                        .from(deployments)
                        .where(
                            inArray(deployments.serviceId, [...serviceIds])
                        )
                        .orderBy(
                            deployments.serviceId,
                            desc(deployments.createdAt)
                        )
                    const monthRows = yield* db
                        .select({
                            serviceId: deployments.serviceId,
                            value: count(),
                        })
                        .from(deployments)
                        .where(
                            and(
                                inArray(deployments.serviceId, [...serviceIds]),
                                gte(deployments.createdAt, monthStart)
                            )
                        )
                        .groupBy(deployments.serviceId)
                    const liveRows = yield* db
                        .select({
                            serviceId: deployments.serviceId,
                            value: count(),
                        })
                        .from(deployments)
                        .where(
                            and(
                                inArray(deployments.serviceId, [...serviceIds]),
                                notInArray(deployments.status, [
                                    ...LIVE_EXCLUDED_STATUSES,
                                ])
                            )
                        )
                        .groupBy(deployments.serviceId)

                    const latestByService = new Map(
                        latestRows.map((row) => [
                            row.serviceId,
                            {
                                id: row.id,
                                status: row.status,
                                createdAt: row.createdAt,
                            },
                        ])
                    )
                    const monthlyByService = new Map(
                        monthRows.map((row) => [
                            row.serviceId,
                            numberOrZero(row.value),
                        ])
                    )
                    const liveByService = new Map(
                        liveRows.map((row) => [
                            row.serviceId,
                            numberOrZero(row.value),
                        ])
                    )
                    return {
                        stats: serviceIds.map((serviceId) => ({
                            serviceId,
                            latest: latestByService.get(serviceId) ?? null,
                            thisMonth: monthlyByService.get(serviceId) ?? 0,
                            live: liveByService.get(serviceId) ?? 0,
                        })),
                    }
                })
            )
        })
    }

    latestSuccessfulDeploymentAt(
        environmentId: string,
        serviceId?: string,
        organizationId?: string
    ): ReturnType<
        InternalReadsRepositoryShape['latestSuccessfulDeploymentAt']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const conditions: SQL[] = [
                        eq(deployments.environmentId, environmentId),
                        eq(deployments.status, 'success'),
                    ]
                    if (serviceId !== undefined) {
                        conditions.push(eq(deployments.serviceId, serviceId))
                    }
                    if (organizationId !== undefined) {
                        conditions.push(
                            eq(deployments.organizationId, organizationId)
                        )
                    }
                    const [row] = yield* db
                        .select({
                            id: deployments.id,
                            status: deployments.status,
                            createdAt: deployments.createdAt,
                            deployCompletedAt: deployments.deployCompletedAt,
                        })
                        .from(deployments)
                        .where(and(...conditions))
                        .orderBy(desc(deployments.createdAt))
                        .limit(1)
                    return {
                        deployment:
                            row === undefined
                                ? null
                                : {
                                      id: row.id,
                                      status: row.status,
                                      createdAt: row.createdAt,
                                      deployCompletedAt: row.deployCompletedAt,
                                  },
                    }
                })
            )
        })
    }

    environmentDeploymentStatuses(
        environmentId: string,
        serviceIds: readonly string[]
    ): ReturnType<
        InternalReadsRepositoryShape['environmentDeploymentStatuses']
    > {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return { rows: [] }
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .selectDistinctOn([deployments.serviceId], {
                            serviceId: deployments.serviceId,
                            status: deployments.status,
                            environmentId: deployments.environmentId,
                            createdAt: deployments.createdAt,
                        })
                        .from(deployments)
                        .where(
                            and(
                                inArray(deployments.serviceId, [...serviceIds]),
                                eq(deployments.environmentId, environmentId)
                            )
                        )
                        .orderBy(
                            deployments.serviceId,
                            desc(deployments.createdAt)
                        )
                    return {
                        rows: rows.map((row) => ({
                            serviceId: row.serviceId,
                            status: row.status,
                            environmentId: row.environmentId ?? environmentId,
                            createdAt: row.createdAt,
                        })),
                    }
                })
            )
        })
    }

    latestSuccessfulEnvironmentByService(
        serviceIds: readonly string[]
    ): ReturnType<
        InternalReadsRepositoryShape['latestSuccessfulEnvironmentByService']
    > {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return { rows: [] }
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .selectDistinctOn([deployments.serviceId], {
                            serviceId: deployments.serviceId,
                            environmentId: deployments.environmentId,
                            environment: deployments.environment,
                            status: deployments.status,
                            createdAt: deployments.createdAt,
                        })
                        .from(deployments)
                        .where(
                            and(
                                inArray(deployments.serviceId, [...serviceIds]),
                                eq(deployments.status, 'success')
                            )
                        )
                        .orderBy(
                            deployments.serviceId,
                            desc(deployments.createdAt)
                        )
                    return { rows }
                })
            )
        })
    }

    containerServiceMap(): ReturnType<
        InternalReadsRepositoryShape['containerServiceMap']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .selectDistinctOn([deployments.containerName], {
                            containerName: deployments.containerName,
                            serviceId: deployments.serviceId,
                        })
                        .from(deployments)
                        .where(
                            and(
                                eq(deployments.status, 'success'),
                                isNotNull(deployments.containerName)
                            )
                        )
                        .orderBy(
                            deployments.containerName,
                            desc(deployments.createdAt)
                        )
                    return {
                        rows: rows.flatMap((row) =>
                            row.containerName === null
                                ? []
                                : [
                                      {
                                          containerName: row.containerName,
                                          serviceId: row.serviceId,
                                      },
                                  ]
                        ),
                    }
                })
            )
        })
    }

    deploymentRouteFacts(): ReturnType<
        InternalReadsRepositoryShape['deploymentRouteFacts']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select(deploymentRouteFactColumns)
                        .from(deployments)
                        .where(
                            inArray(deployments.status, [
                                'success',
                                'deploying',
                            ])
                        )
                        .orderBy(desc(deployments.createdAt))
                        .limit(2_000)
                    return { rows }
                })
            )
        })
    }

    deploymentAccessRouteFacts(): ReturnType<
        InternalReadsRepositoryShape['deploymentAccessRouteFacts']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select(deploymentRouteFactColumns)
                        .from(deployments)
                        .where(eq(deployments.status, 'success'))
                        .orderBy(desc(deployments.createdAt))
                        .limit(100)
                    return { rows }
                })
            )
        })
    }

    deploymentEventContext(
        deploymentId: string
    ): ReturnType<InternalReadsRepositoryShape['deploymentEventContext']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            serviceId: deployments.serviceId,
                            environment: deployments.environment,
                            environmentId: deployments.environmentId,
                        })
                        .from(deployments)
                        .where(eq(deployments.id, deploymentId))
                        .limit(1)
                    return { row: row ?? null }
                })
            )
        })
    }

    schedulesByServiceIds(
        serviceIds: readonly string[]
    ): ReturnType<InternalReadsRepositoryShape['schedulesByServiceIds']> {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return { rows: [] }
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: serviceSchedules.id,
                            serviceId: serviceSchedules.serviceId,
                            name: serviceSchedules.name,
                            enabled: serviceSchedules.enabled,
                            scheduleKind: serviceSchedules.scheduleKind,
                            expression: serviceSchedules.expression,
                            timezone: serviceSchedules.timezone,
                            overlap: serviceSchedules.overlap,
                            command: serviceSchedules.command,
                            steps: serviceSchedules.steps,
                            retries: serviceSchedules.retries,
                            timeoutSeconds: serviceSchedules.timeoutSeconds,
                            ttlSeconds: serviceSchedules.ttlSeconds,
                        })
                        .from(serviceSchedules)
                        .where(
                            inArray(serviceSchedules.serviceId, [
                                ...serviceIds,
                            ])
                        )
                        .orderBy(
                            asc(serviceSchedules.name),
                            asc(serviceSchedules.serviceId)
                        )
                    return {
                        rows: rows.map((row) => ({
                            ...row,
                            steps: row.steps ?? null,
                        })),
                    }
                })
            )
        })
    }

    encryptedColumnKeyCounts(): ReturnType<
        InternalReadsRepositoryShape['encryptedColumnKeyCounts']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const report = yield* storedSecretsReportForSchema(
                database,
                runtimeSchema
            )
            return {
                columns: report.columns.map((column) => ({
                    table: column.table,
                    column: column.column,
                    byKey: { ...column.byKey },
                })),
                totals: { ...report.totals },
            }
        })
    }
}

export class InternalReadsRepository extends Context.Service<
    InternalReadsRepository,
    InternalReadsRepositoryShape
>()('runtime/InternalReadsRepository') {
    static readonly live = InternalReadsRepositoryImpl
}
