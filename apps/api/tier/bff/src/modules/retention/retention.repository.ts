import {
    and,
    asc,
    desc,
    eq,
    gt,
    inArray,
    isNull,
    lt,
    lte,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    runtimeLogs,
    type RuntimeLogRow,
} from '@deployer/schema/global/runtime/logs'
import {
    runtimeLogRetentionPolicies,
    runtimeLogRetentionRuns,
    runtimeLogRetentionState,
    type RuntimeLogRetentionCheckpoint,
    type RuntimeLogRetentionPolicyRow,
    type RuntimeLogRetentionRunRow,
    type RuntimeLogRetentionStateRow,
    type RuntimeLogRetentionTrigger,
} from '@deployer/schema/global/runtime/runtime-log-retention'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { RetentionScope, ScopeExclusion } from './retention.rules'

export type RuntimeLogRetentionPolicyUpsertRecord = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly scopeKey: string
    readonly name: string
    readonly enabled: boolean
    readonly retentionDays: number | null
    readonly maxBytes: number | null
    readonly maxEntries: number | null
    readonly archiveBeforeDelete: boolean
    readonly actorId: string
    readonly now: Date
}

export type RuntimeLogRetentionRunCreateRecord = {
    readonly policyId: string | null
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly scopeKey: string
    readonly trigger: RuntimeLogRetentionTrigger
    readonly status: RuntimeLogRetentionRunRow['status']
    readonly dryRun: boolean
    readonly cutoff: Date | null
    readonly eligible: number
    readonly eligibleBytes: number
    readonly deleted: number
    readonly archived: number
    readonly batches: number
    readonly checkpoint: RuntimeLogRetentionCheckpoint | null
    readonly error: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly notChecked: readonly string[]
    readonly actorId: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

export type RuntimeLogRetentionRunFinishRecord = {
    readonly status: RuntimeLogRetentionRunRow['status']
    readonly cutoff: Date | null
    readonly eligible: number
    readonly eligibleBytes: number
    readonly deleted: number
    readonly archived: number
    readonly batches: number
    readonly checkpoint: RuntimeLogRetentionCheckpoint | null
    readonly error: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly notChecked?: readonly string[]
    readonly finishedAt: Date | null
}

export type RuntimeLogRetentionBatchCursor = {
    readonly occurredAt: Date
    readonly id: string
}

export type RuntimeLogRetentionBatchResult = {
    readonly rows: readonly RuntimeLogRow[]
    readonly hasMore: boolean
}

export type RuntimeLogRetentionUsage = {
    readonly entries: number
    readonly bytes: number
}

export type RuntimeLogRetentionRepositoryShape = {
    readonly listPolicies: (
        organizationId: string
    ) => Effect.Effect<
        readonly RuntimeLogRetentionPolicyRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listEnabledPoliciesForScheduled: (
        limit: number
    ) => Effect.Effect<
        readonly RuntimeLogRetentionPolicyRow[],
        StorageFailure,
        DatabasePort
    >
    readonly getPolicy: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        RuntimeLogRetentionPolicyRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertPolicy: (
        input: RuntimeLogRetentionPolicyUpsertRecord
    ) => Effect.Effect<
        RuntimeLogRetentionPolicyRow,
        StorageFailure,
        DatabasePort
    >
    readonly deletePolicy: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        RuntimeLogRetentionPolicyRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly createRun: (
        input: RuntimeLogRetentionRunCreateRecord
    ) => Effect.Effect<RuntimeLogRetentionRunRow, StorageFailure, DatabasePort>
    readonly finishRun: (
        id: string,
        organizationId: string,
        patch: RuntimeLogRetentionRunFinishRecord
    ) => Effect.Effect<
        RuntimeLogRetentionRunRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listRuns: (
        organizationId: string,
        query: { readonly policyId?: string; readonly limit: number }
    ) => Effect.Effect<
        readonly RuntimeLogRetentionRunRow[],
        StorageFailure,
        DatabasePort
    >
    readonly claimLease: (input: {
        readonly scopeKey: string
        readonly organizationId: string
        readonly projectId: string | null
        readonly serviceId: string | null
        readonly owner: string
        readonly now: Date
        readonly leaseExpiresAt: Date
    }) => Effect.Effect<
        RuntimeLogRetentionStateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly getState: (
        scopeKey: string
    ) => Effect.Effect<
        RuntimeLogRetentionStateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly releaseLease: (input: {
        readonly scopeKey: string
        readonly owner: string
        readonly now: Date
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly renewLease: (input: {
        readonly scopeKey: string
        readonly owner: string
        readonly now: Date
        readonly leaseExpiresAt: Date
    }) => Effect.Effect<
        RuntimeLogRetentionStateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly writeCheckpoint: (input: {
        readonly scopeKey: string
        readonly owner: string
        readonly cursorOccurredAt: Date
        readonly cursorId: string
        readonly now: Date
    }) => Effect.Effect<
        RuntimeLogRetentionStateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly clearCheckpoint: (input: {
        readonly scopeKey: string
        readonly owner: string
        readonly now: Date
    }) => Effect.Effect<
        RuntimeLogRetentionStateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly selectBatch: (input: {
        readonly policyScope: RetentionScope
        readonly cutoff: Date | null
        readonly cursor: RuntimeLogRetentionBatchCursor | null
        readonly limit: number
        readonly exclusions: readonly ScopeExclusion[]
    }) => Effect.Effect<
        RuntimeLogRetentionBatchResult,
        StorageFailure,
        DatabasePort
    >
    readonly deleteBatch: (input: {
        readonly policyScope: RetentionScope
        readonly cutoff: Date | null
        readonly ids: readonly string[]
        readonly exclusions: readonly ScopeExclusion[]
    }) => Effect.Effect<
        { readonly deleted: number },
        StorageFailure,
        DatabasePort
    >
    readonly measureScope: (input: {
        readonly policyScope: RetentionScope
        readonly exclusions: readonly ScopeExclusion[]
    }) => Effect.Effect<RuntimeLogRetentionUsage, StorageFailure, DatabasePort>
    readonly estimateAgeEligible: (input: {
        readonly policyScope: RetentionScope
        readonly cutoff: Date
        readonly exclusions: readonly ScopeExclusion[]
    }) => Effect.Effect<RuntimeLogRetentionUsage, StorageFailure, DatabasePort>
}

function scopeConditions(scope: RetentionScope): SQL[] {
    return [
        eq(runtimeLogs.organizationId, scope.organizationId),
        ...(scope.projectId === null
            ? []
            : [eq(runtimeLogs.projectId, scope.projectId)]),
        ...(scope.serviceId === null
            ? []
            : [eq(runtimeLogs.serviceId, scope.serviceId)]),
    ]
}

/**
 * SQL predicates that KEEP a row when it does NOT match a narrower scope.
 *
 * Postgres `NOT (column = $1)` is NULL for `column IS NULL`, which would
 * silently drop org-wide rows (null project/service) whenever a narrower policy
 * exists. `IS DISTINCT FROM` is null-safe: NULL is distinct from a concrete id
 * (keep), and two NULLs are not distinct (also keep).
 */
export function runtimeLogRetentionExclusionConditions(
    exclusions: readonly ScopeExclusion[]
): SQL[] {
    return exclusions.map((exclusion) => {
        if (exclusion.kind === 'project') {
            return sql`${runtimeLogs.projectId} IS DISTINCT FROM ${exclusion.projectId}`
        }
        if (exclusion.projectId === null) {
            return sql`${runtimeLogs.serviceId} IS DISTINCT FROM ${exclusion.serviceId}`
        }
        return sql`(${runtimeLogs.serviceId} IS DISTINCT FROM ${exclusion.serviceId} OR ${runtimeLogs.projectId} IS DISTINCT FROM ${exclusion.projectId})`
    })
}

function whereFor(
    scope: RetentionScope,
    exclusions: readonly ScopeExclusion[],
    extra: readonly (SQL | undefined)[]
): SQL {
    return (
        and(
            ...scopeConditions(scope),
            ...runtimeLogRetentionExclusionConditions(exclusions),
            ...extra
        ) ?? sql`true`
    )
}

function asNumber(value: string | number | null | undefined): number {
    if (value === null || value === undefined) return 0
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

export class RuntimeLogRetentionRepository extends Context.Service<
    RuntimeLogRetentionRepository,
    RuntimeLogRetentionRepositoryShape
>()('bff/RuntimeLogRetentionRepository') {
    static readonly live = class RuntimeLogRetentionRepositoryImpl implements RuntimeLogRetentionRepositoryShape {
        listPolicies(
            organizationId: string
        ): ReturnType<RuntimeLogRetentionRepositoryShape['listPolicies']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(runtimeLogRetentionPolicies)
                        .where(
                            eq(
                                runtimeLogRetentionPolicies.organizationId,
                                organizationId
                            )
                        )
                        .orderBy(asc(runtimeLogRetentionPolicies.scopeKey))
                )
            })
        }

        listEnabledPoliciesForScheduled(
            limit: number
        ): ReturnType<
            RuntimeLogRetentionRepositoryShape['listEnabledPoliciesForScheduled']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(runtimeLogRetentionPolicies)
                        .where(eq(runtimeLogRetentionPolicies.enabled, true))
                        .orderBy(
                            sql`coalesce(
                                (select max(${runtimeLogRetentionRuns.startedAt}) from ${runtimeLogRetentionRuns} where ${runtimeLogRetentionRuns.policyId} = ${runtimeLogRetentionPolicies.id}),
                                (select max(${runtimeLogRetentionState.updatedAt}) from ${runtimeLogRetentionState} where ${runtimeLogRetentionState.scopeKey} = ${runtimeLogRetentionPolicies.scopeKey}),
                                to_timestamp(0)
                            ) asc`,
                            asc(runtimeLogRetentionPolicies.organizationId),
                            asc(runtimeLogRetentionPolicies.scopeKey)
                        )
                        .limit(limit)
                )
            })
        }

        getPolicy(
            organizationId: string,
            id: string
        ): ReturnType<RuntimeLogRetentionRepositoryShape['getPolicy']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(runtimeLogRetentionPolicies)
                        .where(
                            and(
                                eq(
                                    runtimeLogRetentionPolicies.organizationId,
                                    organizationId
                                ),
                                eq(runtimeLogRetentionPolicies.id, id)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            })
        }

        upsertPolicy(
            input: RuntimeLogRetentionPolicyUpsertRecord
        ): ReturnType<RuntimeLogRetentionRepositoryShape['upsertPolicy']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .insert(runtimeLogRetentionPolicies)
                        .values({
                            organizationId: input.organizationId,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            scopeKey: input.scopeKey,
                            name: input.name,
                            enabled: input.enabled,
                            retentionDays: input.retentionDays,
                            maxBytes: input.maxBytes,
                            maxEntries: input.maxEntries,
                            archiveBeforeDelete: input.archiveBeforeDelete,
                            rowVersion: 1,
                            createdBy: input.actorId,
                            updatedBy: input.actorId,
                            createdAt: input.now,
                            updatedAt: input.now,
                        })
                        .onConflictDoUpdate({
                            target: runtimeLogRetentionPolicies.scopeKey,
                            set: {
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                serviceId: input.serviceId,
                                name: input.name,
                                enabled: input.enabled,
                                retentionDays: input.retentionDays,
                                maxBytes: input.maxBytes,
                                maxEntries: input.maxEntries,
                                archiveBeforeDelete: input.archiveBeforeDelete,
                                updatedBy: input.actorId,
                                updatedAt: input.now,
                                rowVersion: sql`${runtimeLogRetentionPolicies.rowVersion} + 1`,
                            },
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        throw new Error(
                            'The runtime-log retention policy upsert returned no row'
                        )
                    }
                    return written
                })
            })
        }

        deletePolicy(
            organizationId: string,
            id: string
        ): ReturnType<RuntimeLogRetentionRepositoryShape['deletePolicy']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .delete(runtimeLogRetentionPolicies)
                        .where(
                            and(
                                eq(
                                    runtimeLogRetentionPolicies.organizationId,
                                    organizationId
                                ),
                                eq(runtimeLogRetentionPolicies.id, id)
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            })
        }

        createRun(
            input: RuntimeLogRetentionRunCreateRecord
        ): ReturnType<RuntimeLogRetentionRepositoryShape['createRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .insert(runtimeLogRetentionRuns)
                        .values({
                            policyId: input.policyId,
                            organizationId: input.organizationId,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            scopeKey: input.scopeKey,
                            trigger: input.trigger,
                            status: input.status,
                            dryRun: input.dryRun,
                            cutoff: input.cutoff,
                            eligible: input.eligible,
                            eligibleBytes: input.eligibleBytes,
                            deleted: input.deleted,
                            archived: input.archived,
                            batches: input.batches,
                            checkpoint: input.checkpoint,
                            error: input.error,
                            refusalCode: input.refusalCode,
                            dependency: input.dependency,
                            notChecked: [...input.notChecked],
                            actorId: input.actorId,
                            startedAt: input.startedAt,
                            finishedAt: input.finishedAt,
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        throw new Error(
                            'The runtime-log retention run insert returned no row'
                        )
                    }
                    return written
                })
            })
        }

        finishRun(
            id: string,
            organizationId: string,
            patch: RuntimeLogRetentionRunFinishRecord
        ): ReturnType<RuntimeLogRetentionRepositoryShape['finishRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .update(runtimeLogRetentionRuns)
                        .set({
                            status: patch.status,
                            cutoff: patch.cutoff,
                            eligible: patch.eligible,
                            eligibleBytes: patch.eligibleBytes,
                            deleted: patch.deleted,
                            archived: patch.archived,
                            batches: patch.batches,
                            checkpoint: patch.checkpoint,
                            error: patch.error,
                            refusalCode: patch.refusalCode,
                            dependency: patch.dependency,
                            ...(patch.notChecked === undefined
                                ? {}
                                : { notChecked: [...patch.notChecked] }),
                            finishedAt: patch.finishedAt,
                        })
                        .where(
                            and(
                                eq(runtimeLogRetentionRuns.id, id),
                                eq(
                                    runtimeLogRetentionRuns.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            })
        }

        listRuns(
            organizationId: string,
            query: { readonly policyId?: string; readonly limit: number }
        ): ReturnType<RuntimeLogRetentionRepositoryShape['listRuns']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(runtimeLogRetentionRuns)
                        .where(
                            and(
                                eq(
                                    runtimeLogRetentionRuns.organizationId,
                                    organizationId
                                ),
                                query.policyId === undefined
                                    ? undefined
                                    : eq(
                                          runtimeLogRetentionRuns.policyId,
                                          query.policyId
                                      )
                            )
                        )
                        .orderBy(
                            desc(runtimeLogRetentionRuns.startedAt),
                            desc(runtimeLogRetentionRuns.id)
                        )
                        .limit(query.limit)
                )
            })
        }

        claimLease(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['claimLease']
            >[0]
        ): ReturnType<RuntimeLogRetentionRepositoryShape['claimLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db.transaction(async (tx) => {
                        await tx
                            .insert(runtimeLogRetentionState)
                            .values({
                                scopeKey: input.scopeKey,
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                serviceId: input.serviceId,
                                leaseOwner: null,
                                leaseExpiresAt: null,
                                cursorOccurredAt: null,
                                cursorId: null,
                                updatedAt: input.now,
                            })
                            .onConflictDoNothing()
                        const rows = await tx
                            .update(runtimeLogRetentionState)
                            .set({
                                leaseOwner: input.owner,
                                leaseExpiresAt: input.leaseExpiresAt,
                                updatedAt: input.now,
                            })
                            .where(
                                and(
                                    eq(
                                        runtimeLogRetentionState.scopeKey,
                                        input.scopeKey
                                    ),
                                    or(
                                        isNull(
                                            runtimeLogRetentionState.leaseOwner
                                        ),
                                        isNull(
                                            runtimeLogRetentionState.leaseExpiresAt
                                        ),
                                        lte(
                                            runtimeLogRetentionState.leaseExpiresAt,
                                            input.now
                                        )
                                    )
                                )
                            )
                            .returning()
                        return rows[0] ?? null
                    })
                )
            })
        }

        getState(
            scopeKey: string
        ): ReturnType<RuntimeLogRetentionRepositoryShape['getState']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(runtimeLogRetentionState)
                        .where(eq(runtimeLogRetentionState.scopeKey, scopeKey))
                        .limit(1)
                    return rows[0] ?? null
                })
            })
        }

        releaseLease(input: {
            readonly scopeKey: string
            readonly owner: string
            readonly now: Date
        }): ReturnType<RuntimeLogRetentionRepositoryShape['releaseLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .update(runtimeLogRetentionState)
                        .set({
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    runtimeLogRetentionState.scopeKey,
                                    input.scopeKey
                                ),
                                eq(
                                    runtimeLogRetentionState.leaseOwner,
                                    input.owner
                                )
                            )
                        )
                })
            })
        }

        renewLease(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['renewLease']
            >[0]
        ): ReturnType<RuntimeLogRetentionRepositoryShape['renewLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .update(runtimeLogRetentionState)
                        .set({
                            leaseExpiresAt: input.leaseExpiresAt,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    runtimeLogRetentionState.scopeKey,
                                    input.scopeKey
                                ),
                                eq(
                                    runtimeLogRetentionState.leaseOwner,
                                    input.owner
                                ),
                                gt(
                                    runtimeLogRetentionState.leaseExpiresAt,
                                    input.now
                                )
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            })
        }

        writeCheckpoint(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['writeCheckpoint']
            >[0]
        ): ReturnType<RuntimeLogRetentionRepositoryShape['writeCheckpoint']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .update(runtimeLogRetentionState)
                        .set({
                            cursorOccurredAt: input.cursorOccurredAt,
                            cursorId: input.cursorId,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    runtimeLogRetentionState.scopeKey,
                                    input.scopeKey
                                ),
                                eq(
                                    runtimeLogRetentionState.leaseOwner,
                                    input.owner
                                ),
                                gt(
                                    runtimeLogRetentionState.leaseExpiresAt,
                                    input.now
                                )
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            })
        }

        clearCheckpoint(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['clearCheckpoint']
            >[0]
        ): ReturnType<RuntimeLogRetentionRepositoryShape['clearCheckpoint']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .update(runtimeLogRetentionState)
                        .set({
                            cursorOccurredAt: null,
                            cursorId: null,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    runtimeLogRetentionState.scopeKey,
                                    input.scopeKey
                                ),
                                eq(
                                    runtimeLogRetentionState.leaseOwner,
                                    input.owner
                                ),
                                gt(
                                    runtimeLogRetentionState.leaseExpiresAt,
                                    input.now
                                )
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            })
        }

        selectBatch(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['selectBatch']
            >[0]
        ): ReturnType<RuntimeLogRetentionRepositoryShape['selectBatch']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const cursorCondition =
                        input.cursor === null
                            ? undefined
                            : or(
                                  gt(
                                      runtimeLogs.occurredAt,
                                      input.cursor.occurredAt
                                  ),
                                  and(
                                      eq(
                                          runtimeLogs.occurredAt,
                                          input.cursor.occurredAt
                                      ),
                                      gt(runtimeLogs.id, input.cursor.id)
                                  )
                              )
                    const cutoffCondition =
                        input.cutoff === null
                            ? undefined
                            : lt(runtimeLogs.occurredAt, input.cutoff)
                    const rows = await db
                        .select()
                        .from(runtimeLogs)
                        .where(
                            whereFor(input.policyScope, input.exclusions, [
                                cutoffCondition,
                                cursorCondition,
                            ])
                        )
                        .orderBy(
                            asc(runtimeLogs.occurredAt),
                            asc(runtimeLogs.id)
                        )
                        .limit(input.limit + 1)
                    return {
                        rows: rows.slice(0, input.limit),
                        hasMore: rows.length > input.limit,
                    }
                })
            })
        }

        deleteBatch(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['deleteBatch']
            >[0]
        ): ReturnType<RuntimeLogRetentionRepositoryShape['deleteBatch']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                if (input.ids.length === 0) return { deleted: 0 }
                return yield* storage(database, async (db) => {
                    const cutoffCondition =
                        input.cutoff === null
                            ? undefined
                            : lt(runtimeLogs.occurredAt, input.cutoff)
                    const rows = await db
                        .delete(runtimeLogs)
                        .where(
                            whereFor(input.policyScope, input.exclusions, [
                                cutoffCondition,
                                inArray(runtimeLogs.id, [...input.ids]),
                            ])
                        )
                        .returning({ id: runtimeLogs.id })
                    return { deleted: rows.length }
                })
            })
        }

        measureScope(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['measureScope']
            >[0]
        ): ReturnType<RuntimeLogRetentionRepositoryShape['measureScope']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select({
                            entries: sql<string>`count(*)::text`,
                            bytes: sql<string>`coalesce(sum(octet_length(${runtimeLogs.message})), 0)::text`,
                        })
                        .from(runtimeLogs)
                        .where(
                            whereFor(input.policyScope, input.exclusions, [])
                        )
                    const row = rows[0]
                    return {
                        entries: asNumber(row?.entries),
                        bytes: asNumber(row?.bytes),
                    }
                })
            })
        }

        estimateAgeEligible(
            input: Parameters<
                RuntimeLogRetentionRepositoryShape['estimateAgeEligible']
            >[0]
        ): ReturnType<
            RuntimeLogRetentionRepositoryShape['estimateAgeEligible']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select({
                            entries: sql<string>`count(*)::text`,
                            bytes: sql<string>`coalesce(sum(octet_length(${runtimeLogs.message})), 0)::text`,
                        })
                        .from(runtimeLogs)
                        .where(
                            whereFor(input.policyScope, input.exclusions, [
                                lt(runtimeLogs.occurredAt, input.cutoff),
                            ])
                        )
                    const row = rows[0]
                    return {
                        entries: asNumber(row?.entries),
                        bytes: asNumber(row?.bytes),
                    }
                })
            })
        }
    }
}
