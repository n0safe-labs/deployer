import { and, asc, desc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    PlatformAuditLegalHoldCreate,
    PlatformAuditLegalHoldsQuery,
} from '@deployer/bff-contracts'
import {
    metricRollups,
    metricSamples,
} from '@deployer/schema/global/platform/metric-sample'
import { dockerRuntimeActivities } from '@deployer/schema/global/runtime/docker-runtime-activity'
import { logDrainDeliveries } from '@deployer/schema/global/runtime/log-drain'
import { requestEvents } from '@deployer/schema/global/runtime/request-events'
import {
    auditLegalHolds,
    retentionEnforcementRuns,
    retentionPolicies,
    type AuditLegalHoldRow,
    type LegalHoldScope,
    type RetentionEnforcementRunRow,
    type RetentionEnforcementStatus,
    type RetentionEnforcementTrigger,
    type RetentionPolicyRow,
    type RetentionScope,
} from '@deployer/schema/global/platform/retention'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { PrunableRetentionScope } from '../retention-scopes'

/** The fields a policy upsert may write; `updated_by` is the acting account. */
export type RetentionPolicyUpsert = {
    readonly scope: RetentionScope
    readonly enabled: boolean
    readonly retentionDays: number
    readonly retentionHours?: number | null
    readonly maxRows: number | null
    readonly updatedBy: string | null
}

/** The fields a hold create may write; the repository adds the id and timestamp. */
export type LegalHoldCreate = PlatformAuditLegalHoldCreate & {
    readonly createdBy: string
}

/** The fields an enforcement run records. */
export type RetentionRunRecord = {
    readonly scope: RetentionScope
    readonly trigger: RetentionEnforcementTrigger
    readonly status: RetentionEnforcementStatus
    readonly cutoff: Date | null
    readonly eligible: number | null
    readonly deleted: number | null
    readonly blockedByHold: number | null
    readonly checkpointId: number | null
    readonly error: string | null
    readonly notChecked?: readonly string[]
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

export type PlatformAuditRetentionRepositoryShape = {
    /** One scope's stored policy, or null when no row exists. */
    readonly policy: (
        scope: RetentionScope
    ) => Effect.Effect<RetentionPolicyRow | null, StorageFailure, DatabasePort>

    /** Every stored policy, one row per scope. */
    readonly listPolicies: () => Effect.Effect<
        readonly RetentionPolicyRow[],
        StorageFailure,
        DatabasePort
    >

    /** Insert or replace one scope's policy. The unique index makes the scope the key. */
    readonly upsertPolicy: (
        input: RetentionPolicyUpsert
    ) => Effect.Effect<RetentionPolicyRow, StorageFailure, DatabasePort>

    /** Holds, newest first, optionally narrowed by scope and active state. */
    readonly listHolds: (
        query: PlatformAuditLegalHoldsQuery
    ) => Effect.Effect<
        readonly AuditLegalHoldRow[],
        StorageFailure,
        DatabasePort
    >

    /** Active holds of one scope; the prune selection and the status panel both need them. */
    readonly activeHolds: (
        scope: LegalHoldScope
    ) => Effect.Effect<
        readonly AuditLegalHoldRow[],
        StorageFailure,
        DatabasePort
    >

    /** Create an active hold. */
    readonly createHold: (
        input: LegalHoldCreate
    ) => Effect.Effect<AuditLegalHoldRow, StorageFailure, DatabasePort>

    /** One hold by id, including a released one; null when it does not exist. */
    readonly holdById: (
        id: string
    ) => Effect.Effect<AuditLegalHoldRow | null, StorageFailure, DatabasePort>

    /**
     * Release an active hold. Returns null when the id does not exist OR was already
     * released; the caller distinguishes the two with a read when it needs to. The
     * `released_at IS NULL` predicate makes a double release a no-op, not a rewrite
     * of who released it first.
     */
    readonly releaseHold: (input: {
        readonly id: string
        readonly releasedBy: string
        readonly releasedAt: Date
    }) => Effect.Effect<AuditLegalHoldRow | null, StorageFailure, DatabasePort>

    /** The newest enforcement row of one scope, whatever its status. */
    readonly latestRun: (
        scope: RetentionScope
    ) => Effect.Effect<
        RetentionEnforcementRunRow | null,
        StorageFailure,
        DatabasePort
    >

    /** The newest failed enforcement row of one scope, or null when none failed. */
    readonly latestFailedRun: (
        scope: RetentionScope
    ) => Effect.Effect<
        RetentionEnforcementRunRow | null,
        StorageFailure,
        DatabasePort
    >

    /** Append one run ledger row after the attempt has finished (or failed). */
    readonly recordRun: (
        input: RetentionRunRecord
    ) => Effect.Effect<RetentionEnforcementRunRow, StorageFailure, DatabasePort>

    /**
     * Delete rows older than `cutoff` from one BFF-owned retention target.
     * Missing target tables surface as StorageFailure with the driver cause so
     * the enforcement worker can record a typed degraded run.
     */
    readonly pruneScope: (input: {
        readonly scope: PrunableRetentionScope
        readonly cutoff: Date
    }) => Effect.Effect<
        { readonly deleted: number },
        StorageFailure,
        DatabasePort
    >
}

/** Holds are a review surface, not an unbounded export; a page of 500 is plenty. */
const HOLD_LIST_LIMIT = 500

/**
 * Serializes a hold create/release against a prune.
 *
 * The prune reads the first held row and then deletes the prefix before it. A
 * hold committed between those two statements would make the delete skip that
 * row while still removing later ones — a hole in the chain. Both sides take
 * this transaction lock, so the read and the delete see one hold set.
 */
const LEGAL_HOLD_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('audit_legal_holds'))`

class PlatformAuditRetentionRepositoryImpl implements PlatformAuditRetentionRepositoryShape {
    policy(
        scope: RetentionScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['policy']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(retentionPolicies)
                    .where(eq(retentionPolicies.scope, scope))
                    .limit(1)
                return rows[0] ?? null
            })
        })
    }

    listPolicies(): ReturnType<
        PlatformAuditRetentionRepositoryShape['listPolicies']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(retentionPolicies)
                    .orderBy(asc(retentionPolicies.scope))
            )
        })
    }

    upsertPolicy(
        input: RetentionPolicyUpsert
    ): ReturnType<PlatformAuditRetentionRepositoryShape['upsertPolicy']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .insert(retentionPolicies)
                    .values({
                        scope: input.scope,
                        enabled: input.enabled,
                        retentionDays: input.retentionDays,
                        retentionHours: input.retentionHours ?? null,
                        maxRows: input.maxRows,
                        updatedBy: input.updatedBy,
                    })
                    .onConflictDoUpdate({
                        target: retentionPolicies.scope,
                        set: {
                            enabled: input.enabled,
                            retentionDays: input.retentionDays,
                            retentionHours: input.retentionHours ?? null,
                            maxRows: input.maxRows,
                            updatedBy: input.updatedBy,
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
                const written = rows[0]
                if (written === undefined) {
                    throw new Error(
                        'The retention policy upsert returned no row'
                    )
                }
                return written
            })
        })
    }

    listHolds(
        query: PlatformAuditLegalHoldsQuery
    ): ReturnType<PlatformAuditRetentionRepositoryShape['listHolds']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const active =
                    query.active === true
                        ? isNull(auditLegalHolds.releasedAt)
                        : query.active === false
                          ? isNotNull(auditLegalHolds.releasedAt)
                          : undefined
                return db
                    .select()
                    .from(auditLegalHolds)
                    .where(
                        and(
                            query.scope === undefined
                                ? undefined
                                : eq(auditLegalHolds.scope, query.scope),
                            active
                        )
                    )
                    .orderBy(desc(auditLegalHolds.createdAt))
                    .limit(HOLD_LIST_LIMIT)
            })
        })
    }

    activeHolds(
        scope: LegalHoldScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['activeHolds']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) =>
                db
                    .select()
                    .from(auditLegalHolds)
                    .where(
                        and(
                            eq(auditLegalHolds.scope, scope),
                            isNull(auditLegalHolds.releasedAt)
                        )
                    )
                    .orderBy(desc(auditLegalHolds.createdAt))
                    .limit(HOLD_LIST_LIMIT)
            )
        })
    }

    createHold(
        input: LegalHoldCreate
    ): ReturnType<PlatformAuditRetentionRepositoryShape['createHold']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, () =>
                database.db.transaction(async (tx) => {
                    await tx.execute(LEGAL_HOLD_LOCK)
                    const rows = await tx
                        .insert(auditLegalHolds)
                        .values({
                            scope: input.scope,
                            actorUserId: input.actorUserId ?? null,
                            resourceType: input.resourceType ?? null,
                            resourceId: input.resourceId ?? null,
                            projectId: input.projectId ?? null,
                            windowFrom:
                                input.windowFrom === undefined
                                    ? null
                                    : new Date(input.windowFrom),
                            windowTo:
                                input.windowTo === undefined
                                    ? null
                                    : new Date(input.windowTo),
                            reason: input.reason,
                            createdBy: input.createdBy,
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        throw new Error('The legal hold insert returned no row')
                    }
                    return written
                })
            )
        })
    }

    holdById(
        id: string
    ): ReturnType<PlatformAuditRetentionRepositoryShape['holdById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(auditLegalHolds)
                    .where(eq(auditLegalHolds.id, id))
                    .limit(1)
                return rows[0] ?? null
            })
        })
    }

    releaseHold(input: {
        readonly id: string
        readonly releasedBy: string
        readonly releasedAt: Date
    }): ReturnType<PlatformAuditRetentionRepositoryShape['releaseHold']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, () =>
                database.db.transaction(async (tx) => {
                    await tx.execute(LEGAL_HOLD_LOCK)
                    const rows = await tx
                        .update(auditLegalHolds)
                        .set({
                            releasedBy: input.releasedBy,
                            releasedAt: input.releasedAt,
                        })
                        .where(
                            and(
                                eq(auditLegalHolds.id, input.id),
                                isNull(auditLegalHolds.releasedAt)
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    latestRun(
        scope: RetentionScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['latestRun']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(retentionEnforcementRuns)
                    .where(eq(retentionEnforcementRuns.scope, scope))
                    .orderBy(desc(retentionEnforcementRuns.startedAt))
                    .limit(1)
                return rows[0] ?? null
            })
        })
    }

    latestFailedRun(
        scope: RetentionScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['latestFailedRun']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(retentionEnforcementRuns)
                    .where(
                        and(
                            eq(retentionEnforcementRuns.scope, scope),
                            eq(retentionEnforcementRuns.status, 'failed')
                        )
                    )
                    .orderBy(desc(retentionEnforcementRuns.startedAt))
                    .limit(1)
                return rows[0] ?? null
            })
        })
    }

    recordRun(
        input: RetentionRunRecord
    ): ReturnType<PlatformAuditRetentionRepositoryShape['recordRun']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .insert(retentionEnforcementRuns)
                    .values({
                        scope: input.scope,
                        trigger: input.trigger,
                        status: input.status,
                        cutoff: input.cutoff,
                        eligible: input.eligible,
                        deleted: input.deleted,
                        blockedByHold: input.blockedByHold,
                        checkpointId: input.checkpointId,
                        error: input.error,
                        notChecked: [...(input.notChecked ?? [])],
                        startedAt: input.startedAt,
                        finishedAt: input.finishedAt,
                    })
                    .returning()
                const written = rows[0]
                if (written === undefined) {
                    throw new Error(
                        'The retention enforcement run insert returned no row'
                    )
                }
                return written
            })
        })
    }

    pruneScope(input: {
        readonly scope: PrunableRetentionScope
        readonly cutoff: Date
    }): ReturnType<PlatformAuditRetentionRepositoryShape['pruneScope']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const deleted = yield* storage(database, async (db) => {
                switch (input.scope) {
                    case 'metric_samples': {
                        const rows = await db
                            .delete(metricSamples)
                            .where(lt(metricSamples.observedAt, input.cutoff))
                            .returning({ id: metricSamples.id })
                        return rows.length
                    }
                    case 'metric_rollups': {
                        const rows = await db
                            .delete(metricRollups)
                            .where(lt(metricRollups.bucketStart, input.cutoff))
                            .returning({ id: metricRollups.id })
                        return rows.length
                    }
                    case 'docker_activity': {
                        const rows = await db
                            .delete(dockerRuntimeActivities)
                            .where(
                                lt(
                                    dockerRuntimeActivities.occurredAt,
                                    input.cutoff
                                )
                            )
                            .returning({ id: dockerRuntimeActivities.id })
                        return rows.length
                    }
                    case 'request_events': {
                        const rows = await db
                            .delete(requestEvents)
                            .where(lt(requestEvents.occurredAt, input.cutoff))
                            .returning({ id: requestEvents.id })
                        return rows.length
                    }
                    case 'log_drain_deliveries': {
                        const rows = await db
                            .delete(logDrainDeliveries)
                            .where(
                                lt(logDrainDeliveries.createdAt, input.cutoff)
                            )
                            .returning({ id: logDrainDeliveries.id })
                        return rows.length
                    }
                }
            })
            return { deleted }
        })
    }
}

/**
 * Drizzle access for retention policy, legal holds and the enforcement ledger.
 *
 * Kept separate from `PlatformAuditRepository`: the chain repository's prune
 * still queries active holds inside its own transaction (that is the predicate
 * that must be atomic with the delete), while this class owns the CRUD and the
 * run ledger the status panel reads.
 */
export class PlatformAuditRetentionRepository extends Context.Service<
    PlatformAuditRetentionRepository,
    PlatformAuditRetentionRepositoryShape
>()('bff/PlatformAuditRetentionRepository') {
    static readonly live = PlatformAuditRetentionRepositoryImpl
}
