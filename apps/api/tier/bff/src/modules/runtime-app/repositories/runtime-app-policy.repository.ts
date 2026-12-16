import { and, asc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    RuntimeAppPolicyListQuery,
    RuntimeAppPolicyScopeKind,
} from '@deployer/bff-contracts/modules/runtime-app'
import { projects } from '@deployer/schema/global/project/deployment'
import {
    runtimeCapabilityPolicies,
    type RuntimeCapabilityPolicyRow,
} from '@deployer/schema/global/runtime/capability-policy'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import type {
    NewRuntimeAppPolicyRecord,
    RuntimeAppPolicyPatch,
    RuntimeAppPolicyRecord,
} from '../runtime-app.model'

/**
 * The runtime capability policy store.
 *
 * Every query starts with the active tenant, so a foreign id reads as not-found
 * and a foreign key is never listed. Writes also verify that a project or
 * deployment target belongs to the active tenant before inserting.
 */
export type RuntimeAppPolicyFilter = RuntimeAppPolicyListQuery

export type RuntimeAppPolicyRepositoryShape = {
    readonly list: (
        filter: RuntimeAppPolicyFilter
    ) => Effect.Effect<
        readonly RuntimeAppPolicyRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<
        RuntimeAppPolicyRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByScope: (
        scopeKind: RuntimeAppPolicyScopeKind,
        scopeRef: string
    ) => Effect.Effect<
        RuntimeAppPolicyRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findProjectOrganization: (
        projectId: string
    ) => Effect.Effect<string | null, StorageFailure, DatabasePort>
    readonly findDeploymentOrganization: (
        deploymentId: string
    ) => Effect.Effect<string | null, StorageFailure, DatabasePort>
    readonly insert: (
        input: NewRuntimeAppPolicyRecord
    ) => Effect.Effect<RuntimeAppPolicyRecord, StorageFailure, DatabasePort>
    /** Answers `null` when the stored revision differs from `expectedRevision`. */
    readonly update: (
        id: string,
        patch: RuntimeAppPolicyPatch,
        expectedRevision: number
    ) => Effect.Effect<
        RuntimeAppPolicyRecord | null,
        StorageFailure,
        DatabasePort
    >
    /** Answers `false` when the row is gone or the revision is stale. */
    readonly remove: (
        id: string,
        expectedRevision: number
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
}

const toRecord = (row: RuntimeCapabilityPolicyRow): RuntimeAppPolicyRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    scopeKind: row.scopeKind,
    scopeRef: row.scopeRef,
    projectId: row.projectId,
    deploymentId: row.deploymentId,
    allowedFeatures:
        row.allowedFeatures as RuntimeAppPolicyRecord['allowedFeatures'],
    deniedProcedures: row.deniedProcedures,
    allowedScopes: row.allowedScopes as RuntimeAppPolicyRecord['allowedScopes'],
    revision: row.revision,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const patchColumns = (
    patch: RuntimeAppPolicyPatch
): Partial<typeof runtimeCapabilityPolicies.$inferInsert> => ({
    allowedFeatures: patch.allowedFeatures,
    deniedProcedures: patch.deniedProcedures,
    allowedScopes: patch.allowedScopes,
    updatedBy: patch.updatedBy,
})

export class RuntimeAppPolicyRepository extends Context.Service<
    RuntimeAppPolicyRepository,
    RuntimeAppPolicyRepositoryShape
>()('bff/RuntimeAppPolicyRepository') {
    static readonly live = class RuntimeAppPolicyRepositoryImpl implements RuntimeAppPolicyRepositoryShape {
        list(
            filter: RuntimeAppPolicyFilter
        ): ReturnType<RuntimeAppPolicyRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(
                            runtimeCapabilityPolicies.organizationId,
                            organizationId
                        ),
                        ...(filter.scopeKind === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeCapabilityPolicies.scopeKind,
                                      filter.scopeKind
                                  ),
                              ]),
                        ...(filter.projectId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeCapabilityPolicies.projectId,
                                      filter.projectId
                                  ),
                              ]),
                        ...(filter.deploymentId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeCapabilityPolicies.deploymentId,
                                      filter.deploymentId
                                  ),
                              ]),
                    ]
                    const rows = await db
                        .select()
                        .from(runtimeCapabilityPolicies)
                        .where(and(...clauses))
                        .orderBy(
                            asc(runtimeCapabilityPolicies.scopeKind),
                            asc(runtimeCapabilityPolicies.scopeRef),
                            asc(runtimeCapabilityPolicies.id)
                        )
                    return rows.map(toRecord)
                })
            })
        }

        findById(
            id: string
        ): ReturnType<RuntimeAppPolicyRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(runtimeCapabilityPolicies)
                        .where(
                            and(
                                eq(runtimeCapabilityPolicies.id, id),
                                eq(
                                    runtimeCapabilityPolicies.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        findByScope(
            scopeKind: RuntimeAppPolicyScopeKind,
            scopeRef: string
        ): ReturnType<RuntimeAppPolicyRepositoryShape['findByScope']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(runtimeCapabilityPolicies)
                        .where(
                            and(
                                eq(
                                    runtimeCapabilityPolicies.organizationId,
                                    organizationId
                                ),
                                eq(
                                    runtimeCapabilityPolicies.scopeKind,
                                    scopeKind
                                ),
                                eq(runtimeCapabilityPolicies.scopeRef, scopeRef)
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        findProjectOrganization(
            projectId: string
        ): ReturnType<
            RuntimeAppPolicyRepositoryShape['findProjectOrganization']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ organizationId: projects.organizationId })
                        .from(projects)
                        .where(eq(projects.id, projectId))
                        .limit(1)
                    return row === undefined ? null : row.organizationId
                })
            })
        }

        findDeploymentOrganization(
            deploymentId: string
        ): ReturnType<
            RuntimeAppPolicyRepositoryShape['findDeploymentOrganization']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ organizationId: deployments.organizationId })
                        .from(deployments)
                        .where(eq(deployments.id, deploymentId))
                        .limit(1)
                    return row === undefined ? null : row.organizationId
                })
            })
        }

        insert(
            input: NewRuntimeAppPolicyRecord
        ): ReturnType<RuntimeAppPolicyRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(runtimeCapabilityPolicies)
                        .values({
                            organizationId,
                            scopeKind: input.scopeKind,
                            scopeRef: input.scopeRef,
                            projectId: input.projectId,
                            deploymentId: input.deploymentId,
                            allowedFeatures: input.allowedFeatures,
                            deniedProcedures: input.deniedProcedures,
                            allowedScopes: input.allowedScopes,
                            updatedBy: input.updatedBy,
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'runtime capability policy insert returned no row'
                        )
                    }
                    return toRecord(row)
                })
            })
        }

        update(
            id: string,
            patch: RuntimeAppPolicyPatch,
            expectedRevision: number
        ): ReturnType<RuntimeAppPolicyRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = new Date()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .update(runtimeCapabilityPolicies)
                        .set({
                            ...patchColumns(patch),
                            revision: sql`${runtimeCapabilityPolicies.revision} + 1`,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(runtimeCapabilityPolicies.id, id),
                                eq(
                                    runtimeCapabilityPolicies.organizationId,
                                    organizationId
                                ),
                                eq(
                                    runtimeCapabilityPolicies.revision,
                                    expectedRevision
                                )
                            )
                        )
                        .returning()
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        remove(
            id: string,
            expectedRevision: number
        ): ReturnType<RuntimeAppPolicyRepositoryShape['remove']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .delete(runtimeCapabilityPolicies)
                        .where(
                            and(
                                eq(runtimeCapabilityPolicies.id, id),
                                eq(
                                    runtimeCapabilityPolicies.organizationId,
                                    organizationId
                                ),
                                eq(
                                    runtimeCapabilityPolicies.revision,
                                    expectedRevision
                                )
                            )
                        )
                        .returning({ id: runtimeCapabilityPolicies.id })
                    return rows.length > 0
                })
            })
        }
    }
}
