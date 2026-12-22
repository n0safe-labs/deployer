import { and, desc, eq, isNull, lte, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    fleetDriftActions,
    fleetDriftPolicies,
    fleetDriftReports,
    type DriftActionOutcome,
    type DriftPolicyMode,
    type DriftReportStatus,
    type FleetDriftActionRow,
    type FleetDriftPolicyRow,
    type FleetDriftReportRow,
    type NewFleetDriftActionRow,
    type NewFleetDriftPolicyRow,
    type NewFleetDriftReportRow,
} from '@deployer/schema/global/fleet/drift-reconciliation'
import { services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { FleetDatabasePort } from '../../repositories/fleet.repository'

import { DriftReconciliationConflictError } from './drift-reconciliation.errors'
import { expectedImageRefOf } from './drift-reconciliation.rules'

export type DriftPolicyPatch = {
    readonly mode?: DriftPolicyMode
    readonly cooldownSeconds?: number
    readonly environmentId?: string | null
    readonly pausedUntil?: Date | null
    readonly pauseLeaseOwner?: string | null
    readonly pauseReason?: string | null
    readonly cooldownUntil?: Date | null
    readonly updatedBy: string
    readonly updatedAt: Date
}

export type DriftPolicyUpdateInput = {
    readonly organizationId: string
    readonly environment: string
    readonly expectedRowVersion: number
    readonly patch: DriftPolicyPatch
}

export type DriftReconcileClaimInput = {
    readonly organizationId: string
    readonly environment: string
    readonly expectedRowVersion: number
    readonly cooldownUntil: Date
    readonly actorId: string
    readonly now: Date
}

export type DriftPolicyListFilter = {
    readonly organizationId: string
    readonly limit: number
}

export type DriftDesiredDeploymentRow = {
    readonly deploymentId: string
    readonly organizationId: string
    readonly serviceId: string
    readonly environment: string
    readonly environmentId: string | null
    readonly projectId: string | null
    readonly serviceName: string
    readonly expectedImageRef: string
    readonly deploymentCreatedAt: Date
}

export type DriftDesiredScope = {
    readonly organizationId: string
    readonly environment: string
}

export type DriftReportUpdateInput = {
    readonly organizationId: string
    readonly id: string
    readonly patch: Partial<NewFleetDriftReportRow>
}

export type DriftReportListFilter = {
    readonly organizationId: string
    readonly environment?: string | undefined
    readonly status?: DriftReportStatus | undefined
    readonly limit: number
}

export type DriftActionListFilter = {
    readonly organizationId: string
    readonly reportId?: string | undefined
    readonly environment?: string | undefined
    readonly serviceId?: string | undefined
    readonly outcome?: DriftActionOutcome | undefined
    readonly limit: number
}

export type DriftReconciliationRepositoryShape = {
    readonly findPolicy: (
        organizationId: string,
        environment: string
    ) => Effect.Effect<
        FleetDriftPolicyRow | null,
        StorageFailure,
        FleetDatabasePort
    >
    readonly listPolicies: (
        filter: DriftPolicyListFilter
    ) => Effect.Effect<FleetDriftPolicyRow[], StorageFailure, FleetDatabasePort>
    readonly insertPolicy: (
        values: NewFleetDriftPolicyRow
    ) => Effect.Effect<
        FleetDriftPolicyRow,
        StorageFailure | DriftReconciliationConflictError,
        FleetDatabasePort
    >
    readonly updatePolicy: (
        input: DriftPolicyUpdateInput
    ) => Effect.Effect<
        FleetDriftPolicyRow | null,
        StorageFailure,
        FleetDatabasePort
    >
    readonly claimReconcile: (
        input: DriftReconcileClaimInput
    ) => Effect.Effect<
        FleetDriftPolicyRow | null,
        StorageFailure,
        FleetDatabasePort
    >
    readonly listDesiredDeployments: (input: {
        readonly organizationId: string
        readonly environment: string
        readonly projectId?: string | null | undefined
    }) => Effect.Effect<
        DriftDesiredDeploymentRow[],
        StorageFailure,
        FleetDatabasePort
    >
    readonly listDesiredScopes: () => Effect.Effect<
        DriftDesiredScope[],
        StorageFailure,
        FleetDatabasePort
    >
    readonly insertReport: (
        values: NewFleetDriftReportRow
    ) => Effect.Effect<FleetDriftReportRow, StorageFailure, FleetDatabasePort>
    readonly updateReport: (
        input: DriftReportUpdateInput
    ) => Effect.Effect<
        FleetDriftReportRow | null,
        StorageFailure,
        FleetDatabasePort
    >
    readonly findReport: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        FleetDriftReportRow | null,
        StorageFailure,
        FleetDatabasePort
    >
    readonly listReports: (
        filter: DriftReportListFilter
    ) => Effect.Effect<FleetDriftReportRow[], StorageFailure, FleetDatabasePort>
    readonly insertActions: (
        values: readonly NewFleetDriftActionRow[]
    ) => Effect.Effect<FleetDriftActionRow[], StorageFailure, FleetDatabasePort>
    readonly listActions: (
        filter: DriftActionListFilter
    ) => Effect.Effect<FleetDriftActionRow[], StorageFailure, FleetDatabasePort>
}

function isUniqueViolation(error: unknown): boolean {
    let current: unknown = error
    for (let depth = 0; depth < 5; depth += 1) {
        if (current === null || typeof current !== 'object') return false
        const record = current as Record<string, unknown>
        if (record.code === '23505') return true
        const message = typeof record.message === 'string' ? record.message : ''
        if (
            message.includes('duplicate key value violates unique constraint')
        ) {
            return true
        }
        current = record.cause
    }
    return false
}

/**
 * Drizzle data access for drift policies, reports and actions, plus the
 * desired-state read over the shared `deployments`/`services` tables. Every
 * tenant method takes `organizationId` and filters by it.
 */
class DriftReconciliationRepositoryImpl implements DriftReconciliationRepositoryShape {
    findPolicy(
        organizationId: string,
        environment: string
    ): ReturnType<DriftReconciliationRepositoryShape['findPolicy']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(fleetDriftPolicies)
                    .where(
                        and(
                            eq(
                                fleetDriftPolicies.organizationId,
                                organizationId
                            ),
                            eq(fleetDriftPolicies.environment, environment)
                        )
                    )
                    .limit(1)
            )
            return rows[0] ?? null
        })
    }

    listPolicies(
        filter: DriftPolicyListFilter
    ): ReturnType<DriftReconciliationRepositoryShape['listPolicies']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(fleetDriftPolicies)
                    .where(
                        eq(
                            fleetDriftPolicies.organizationId,
                            filter.organizationId
                        )
                    )
                    .orderBy(desc(fleetDriftPolicies.updatedAt))
                    .limit(filter.limit)
            )
        })
    }

    insertPolicy(
        values: NewFleetDriftPolicyRow
    ): ReturnType<DriftReconciliationRepositoryShape['insertPolicy']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const row = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await database.db
                        .insert(fleetDriftPolicies)
                        .values(values)
                        .returning()
                    signal.throwIfAborted()
                    return rows[0] ?? null
                },
                catch: (error) =>
                    isUniqueViolation(error)
                        ? new DriftReconciliationConflictError({
                              code: 'policy_already_exists',
                              reason: 'A drift policy already exists for this environment; reload and retry.',
                              policyId: null,
                          })
                        : new StorageFailure({ cause: error }),
            })
            if (row === null) {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(
                            'fleet_drift_policies insert returned no row'
                        ),
                    })
                )
            }
            return row
        })
    }

    updatePolicy(
        input: DriftPolicyUpdateInput
    ): ReturnType<DriftReconciliationRepositoryShape['updatePolicy']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .update(fleetDriftPolicies)
                    .set({
                        ...input.patch,
                        rowVersion: input.expectedRowVersion + 1,
                    })
                    .where(
                        and(
                            eq(
                                fleetDriftPolicies.organizationId,
                                input.organizationId
                            ),
                            eq(
                                fleetDriftPolicies.environment,
                                input.environment
                            ),
                            eq(
                                fleetDriftPolicies.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning()
            )
            return rows[0] ?? null
        })
    }

    claimReconcile(
        input: DriftReconcileClaimInput
    ): ReturnType<DriftReconciliationRepositoryShape['claimReconcile']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .update(fleetDriftPolicies)
                    .set({
                        cooldownUntil: input.cooldownUntil,
                        updatedBy: input.actorId,
                        updatedAt: input.now,
                        rowVersion: input.expectedRowVersion + 1,
                    })
                    .where(
                        and(
                            eq(
                                fleetDriftPolicies.organizationId,
                                input.organizationId
                            ),
                            eq(
                                fleetDriftPolicies.environment,
                                input.environment
                            ),
                            eq(fleetDriftPolicies.mode, 'reconcile'),
                            eq(
                                fleetDriftPolicies.rowVersion,
                                input.expectedRowVersion
                            ),
                            or(
                                isNull(fleetDriftPolicies.pausedUntil),
                                lte(fleetDriftPolicies.pausedUntil, input.now)
                            ),
                            or(
                                isNull(fleetDriftPolicies.cooldownUntil),
                                lte(fleetDriftPolicies.cooldownUntil, input.now)
                            )
                        )
                    )
                    .returning()
            )
            return rows[0] ?? null
        })
    }

    listDesiredDeployments(input: {
        readonly organizationId: string
        readonly environment: string
        readonly projectId?: string | null | undefined
    }): ReturnType<
        DriftReconciliationRepositoryShape['listDesiredDeployments']
    > {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const conditions = [
                eq(deployments.organizationId, input.organizationId),
                eq(deployments.environment, input.environment),
                eq(deployments.status, 'success'),
                eq(services.organizationId, input.organizationId),
            ]
            if (
                input.projectId !== undefined &&
                input.projectId !== null &&
                input.projectId !== ''
            ) {
                conditions.push(eq(services.projectId, input.projectId))
            }
            const rows = yield* storage(database, (db) =>
                db
                    .selectDistinctOn([deployments.serviceId], {
                        deploymentId: deployments.id,
                        organizationId: deployments.organizationId,
                        serviceId: deployments.serviceId,
                        environment: deployments.environment,
                        environmentId: deployments.environmentId,
                        projectId: services.projectId,
                        serviceName: services.name,
                        containerImage: deployments.containerImage,
                        imageDigest: deployments.imageDigest,
                        deploymentCreatedAt: deployments.createdAt,
                    })
                    .from(deployments)
                    .innerJoin(services, eq(services.id, deployments.serviceId))
                    .where(and(...conditions))
                    .orderBy(
                        deployments.serviceId,
                        desc(deployments.createdAt),
                        desc(deployments.id)
                    )
            )
            return rows.map((row) => ({
                deploymentId: row.deploymentId,
                organizationId: row.organizationId,
                serviceId: row.serviceId,
                environment: row.environment,
                environmentId: row.environmentId,
                projectId: row.projectId,
                serviceName: row.serviceName,
                expectedImageRef: expectedImageRefOf(
                    row.containerImage,
                    row.imageDigest
                ),
                deploymentCreatedAt: row.deploymentCreatedAt,
            }))
        })
    }

    listDesiredScopes(): ReturnType<
        DriftReconciliationRepositoryShape['listDesiredScopes']
    > {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* storage(database, (db) =>
                db
                    .selectDistinct({
                        organizationId: deployments.organizationId,
                        environment: deployments.environment,
                    })
                    .from(deployments)
                    .where(eq(deployments.status, 'success'))
                    .orderBy(
                        deployments.organizationId,
                        deployments.environment
                    )
            )
        })
    }

    insertReport(
        values: NewFleetDriftReportRow
    ): ReturnType<DriftReconciliationRepositoryShape['insertReport']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const rows = yield* storage(database, (db) =>
                db.insert(fleetDriftReports).values(values).returning()
            )
            const row = rows[0]
            if (row === undefined) {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(
                            'fleet_drift_reports insert returned no row'
                        ),
                    })
                )
            }
            return row
        })
    }

    updateReport(
        input: DriftReportUpdateInput
    ): ReturnType<DriftReconciliationRepositoryShape['updateReport']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .update(fleetDriftReports)
                    .set(input.patch)
                    .where(
                        and(
                            eq(
                                fleetDriftReports.organizationId,
                                input.organizationId
                            ),
                            eq(fleetDriftReports.id, input.id)
                        )
                    )
                    .returning()
            )
            return rows[0] ?? null
        })
    }

    findReport(
        organizationId: string,
        id: string
    ): ReturnType<DriftReconciliationRepositoryShape['findReport']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(fleetDriftReports)
                    .where(
                        and(
                            eq(
                                fleetDriftReports.organizationId,
                                organizationId
                            ),
                            eq(fleetDriftReports.id, id)
                        )
                    )
                    .limit(1)
            )
            return rows[0] ?? null
        })
    }

    listReports(
        filter: DriftReportListFilter
    ): ReturnType<DriftReconciliationRepositoryShape['listReports']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* storage(database, (db) => {
                const conditions = [
                    eq(fleetDriftReports.organizationId, filter.organizationId),
                ]
                if (filter.environment !== undefined) {
                    conditions.push(
                        eq(fleetDriftReports.environment, filter.environment)
                    )
                }
                if (filter.status !== undefined) {
                    conditions.push(eq(fleetDriftReports.status, filter.status))
                }
                return db
                    .select()
                    .from(fleetDriftReports)
                    .where(and(...conditions))
                    .orderBy(desc(fleetDriftReports.createdAt))
                    .limit(filter.limit)
            })
        })
    }

    insertActions(
        values: readonly NewFleetDriftActionRow[]
    ): ReturnType<DriftReconciliationRepositoryShape['insertActions']> {
        return Effect.gen(function* () {
            if (values.length === 0) return []
            const database = yield* FleetDatabasePort
            return yield* storage(database, (db) =>
                db
                    .insert(fleetDriftActions)
                    .values([...values])
                    .returning()
            )
        })
    }

    listActions(
        filter: DriftActionListFilter
    ): ReturnType<DriftReconciliationRepositoryShape['listActions']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* storage(database, (db) => {
                const conditions = [
                    eq(fleetDriftActions.organizationId, filter.organizationId),
                ]
                if (filter.reportId !== undefined) {
                    conditions.push(
                        eq(fleetDriftActions.reportId, filter.reportId)
                    )
                }
                if (filter.environment !== undefined) {
                    conditions.push(
                        eq(fleetDriftActions.environment, filter.environment)
                    )
                }
                if (filter.serviceId !== undefined) {
                    conditions.push(
                        eq(fleetDriftActions.serviceId, filter.serviceId)
                    )
                }
                if (filter.outcome !== undefined) {
                    conditions.push(
                        eq(fleetDriftActions.outcome, filter.outcome)
                    )
                }
                return db
                    .select()
                    .from(fleetDriftActions)
                    .where(and(...conditions))
                    .orderBy(desc(fleetDriftActions.createdAt))
                    .limit(filter.limit)
            })
        })
    }
}

export class DriftReconciliationRepository extends Context.Service<
    DriftReconciliationRepository,
    DriftReconciliationRepositoryShape
>()('fleet/DriftReconciliationRepository') {
    static readonly live = DriftReconciliationRepositoryImpl
}
