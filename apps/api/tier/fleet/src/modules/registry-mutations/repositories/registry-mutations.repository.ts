import { and, desc, eq, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    registryMutationOperations,
    registryTagPolicies,
    type RegistryMutationAction,
    type RegistryMutationOperationInsert,
    type RegistryMutationOperationRow,
    type RegistryMutationStatus,
    type RegistryTagPolicyInsert,
    type RegistryTagPolicyRow,
} from '@deployer/schema/global/fleet/registry-mutations'

import { FleetDb } from '@/core/database/fleet-db'

/**
 * Data access for the registry mutation ledger and protected-tag policies.
 * Every query filters by `organization_id`; cross-tenant ids are indistinguishable
 * from unknown ids.
 */
export type RegistryMutationOperationPatch = {
    readonly status?: RegistryMutationStatus
    readonly resolvedDigest?: string | null
    readonly mediaType?: string | null
    readonly schemaMediaType?: string | null
    readonly dependency?: string | null
    readonly refusalCode?: string | null
    readonly detail?: string | null
    readonly error?: string | null
    readonly retryAfterSeconds?: number | null
    readonly referrersChecked?: boolean
    readonly hasReferrers?: boolean
    readonly immutable?: boolean
    readonly protected?: boolean
    readonly finishedAt?: Date | null
}

export type RegistryMutationOperationFilter = {
    readonly organizationId: string
    readonly registryId?: string | undefined
    readonly repository?: string | undefined
    readonly status?: RegistryMutationStatus | undefined
    readonly action?: RegistryMutationAction | undefined
    readonly limit: number
}

export type RegistryTagPolicyPatch = {
    readonly repositoryPattern?: string
    readonly protectedTags?: string[]
    readonly preventDelete?: boolean
    readonly preventOverwrite?: boolean
    readonly enabled?: boolean
    readonly updatedBy: string
    readonly updatedAt: Date
}

class RegistryMutationStoreImpl {
    insertOperation(values: RegistryMutationOperationInsert) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryMutationOperationRow> => {
                    const rows = await db
                        .insert(registryMutationOperations)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'registry_mutation_operations insert returned no row'
                        )
                    }
                    return row
                }
            )
        })
    }

    findOperationById(organizationId: string, id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryMutationOperationRow | null> => {
                    const rows = await db
                        .select()
                        .from(registryMutationOperations)
                        .where(
                            and(
                                eq(
                                    registryMutationOperations.organizationId,
                                    organizationId
                                ),
                                eq(registryMutationOperations.id, id)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    findOperationByIdempotency(
        organizationId: string,
        registryId: string,
        action: RegistryMutationAction,
        idempotencyKey: string
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryMutationOperationRow | null> => {
                    const rows = await db
                        .select()
                        .from(registryMutationOperations)
                        .where(
                            and(
                                eq(
                                    registryMutationOperations.organizationId,
                                    organizationId
                                ),
                                eq(
                                    registryMutationOperations.registryId,
                                    registryId
                                ),
                                eq(registryMutationOperations.action, action),
                                eq(
                                    registryMutationOperations.idempotencyKey,
                                    idempotencyKey
                                )
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    updateOperation(
        organizationId: string,
        id: string,
        patch: RegistryMutationOperationPatch
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryMutationOperationRow | null> => {
                    const rows = await db
                        .update(registryMutationOperations)
                        .set(patch)
                        .where(
                            and(
                                eq(
                                    registryMutationOperations.organizationId,
                                    organizationId
                                ),
                                eq(registryMutationOperations.id, id)
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                }
            )
        })
    }

    listOperations(filter: RegistryMutationOperationFilter) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const conditions: SQL[] = [
                eq(
                    registryMutationOperations.organizationId,
                    filter.organizationId
                ),
            ]
            if (filter.registryId !== undefined) {
                conditions.push(
                    eq(registryMutationOperations.registryId, filter.registryId)
                )
            }
            if (filter.repository !== undefined) {
                conditions.push(
                    eq(registryMutationOperations.repository, filter.repository)
                )
            }
            if (filter.status !== undefined) {
                conditions.push(
                    eq(registryMutationOperations.status, filter.status)
                )
            }
            if (filter.action !== undefined) {
                conditions.push(
                    eq(registryMutationOperations.action, filter.action)
                )
            }
            return yield* database.use(
                async (db): Promise<RegistryMutationOperationRow[]> =>
                    db
                        .select()
                        .from(registryMutationOperations)
                        .where(and(...conditions))
                        .orderBy(
                            desc(registryMutationOperations.createdAt),
                            desc(registryMutationOperations.id)
                        )
                        .limit(filter.limit)
            )
        })
    }

    listPolicies(organizationId: string, registryId?: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const conditions: SQL[] = [
                eq(registryTagPolicies.organizationId, organizationId),
            ]
            if (registryId !== undefined) {
                conditions.push(eq(registryTagPolicies.registryId, registryId))
            }
            return yield* database.use(
                async (db): Promise<RegistryTagPolicyRow[]> =>
                    db
                        .select()
                        .from(registryTagPolicies)
                        .where(and(...conditions))
                        .orderBy(
                            desc(registryTagPolicies.createdAt),
                            desc(registryTagPolicies.id)
                        )
            )
        })
    }

    findPolicyById(organizationId: string, id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryTagPolicyRow | null> => {
                    const rows = await db
                        .select()
                        .from(registryTagPolicies)
                        .where(
                            and(
                                eq(
                                    registryTagPolicies.organizationId,
                                    organizationId
                                ),
                                eq(registryTagPolicies.id, id)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    findPolicyByUnique(
        organizationId: string,
        registryId: string,
        repositoryPattern: string
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryTagPolicyRow | null> => {
                    const rows = await db
                        .select()
                        .from(registryTagPolicies)
                        .where(
                            and(
                                eq(
                                    registryTagPolicies.organizationId,
                                    organizationId
                                ),
                                eq(registryTagPolicies.registryId, registryId),
                                eq(
                                    registryTagPolicies.repositoryPattern,
                                    repositoryPattern
                                )
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    createPolicy(values: RegistryTagPolicyInsert) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryTagPolicyRow> => {
                    const rows = await db
                        .insert(registryTagPolicies)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'registry_tag_policies insert returned no row'
                        )
                    }
                    return row
                }
            )
        })
    }

    updatePolicy(
        organizationId: string,
        id: string,
        patch: RegistryTagPolicyPatch
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryTagPolicyRow | null> => {
                    const rows = await db
                        .update(registryTagPolicies)
                        .set(patch)
                        .where(
                            and(
                                eq(
                                    registryTagPolicies.organizationId,
                                    organizationId
                                ),
                                eq(registryTagPolicies.id, id)
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                }
            )
        })
    }

    deletePolicy(organizationId: string, id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<number> => {
                const rows = await db
                    .delete(registryTagPolicies)
                    .where(
                        and(
                            eq(
                                registryTagPolicies.organizationId,
                                organizationId
                            ),
                            eq(registryTagPolicies.id, id)
                        )
                    )
                    .returning({ id: registryTagPolicies.id })
                return rows.length
            })
        })
    }
}

export type RegistryMutationStoreShape = RegistryMutationStoreImpl

export class RegistryMutationStore extends Context.Service<
    RegistryMutationStore,
    RegistryMutationStoreShape
>()('fleet/RegistryMutationStore') {
    static readonly live = RegistryMutationStoreImpl
}
