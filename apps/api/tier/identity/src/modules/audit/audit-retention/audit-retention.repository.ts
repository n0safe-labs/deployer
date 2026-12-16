import { and, count, eq, lt, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import {
    retentionEnforcementRuns,
    retentionPolicies,
    type RetentionEnforcementRunRow,
    type RetentionEnforcementStatus,
    type RetentionEnforcementTrigger,
} from '@deployer/schema/global/platform/retention'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import type { StoredAuthAuditRetention } from './audit-retention'

/** What one auth-audit prune did. */
export type AuthAuditPruneOutcome = {
    readonly skippedByLock: boolean
    readonly cutoff: Date
    readonly eligible: number
    readonly deleted: number
    /** Eligible rows skipped because an active `auth_audit` hold covers them. */
    readonly blockedByHold: number
    readonly truncated: boolean
}

export type AuthAuditRunRecord = {
    readonly trigger: RetentionEnforcementTrigger
    readonly status: RetentionEnforcementStatus
    readonly cutoff: Date | null
    readonly eligible: number | null
    readonly deleted: number | null
    readonly blockedByHold: number | null
    readonly error: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

export type AuditRetentionRepositoryShape = {
    /** The `auth_audit` policy row, or null when it is absent. */
    readonly policy: () => Effect.Effect<
        StoredAuthAuditRetention | null,
        unknown,
        DatabasePort
    >
    /**
     * Delete old auth-audit rows not covered by an active hold.
     *
     * Auth audit is append-only but NOT hash-chained (see the table doc), so a
     * simple exclusion is safe: deleting around a held row leaves no later
     * `prev_hash` pointing at a missing one.
     */
    readonly prune: (input: {
        readonly cutoff: Date
        readonly rowCap: number
        readonly skipIfLocked: boolean
        /** Count what a prune would remove without deleting a row. */
        readonly dryRun?: boolean | undefined
    }) => Effect.Effect<AuthAuditPruneOutcome, unknown, DatabasePort>
    /** Append one enforcement ledger row. */
    readonly recordRun: (
        input: AuthAuditRunRecord
    ) => Effect.Effect<RetentionEnforcementRunRow, unknown, DatabasePort>
}

const AUTH_RETENTION_LOCK = sql`SELECT pg_try_advisory_xact_lock(hashtext('auth_audit_retention_enforcement')) AS locked`

/**
 * The auth-audit legal-hold predicate.
 *
 * `auth_audit_events` has no `resource_type`/`project_id` columns; a hold that
 * names them matches the action-specific facts in `detail`. `target_id` is the
 * fallback resource id, because most auth actions name their subject there.
 * A `platform_audit` hold is never consulted: the scope clause is mandatory.
 * Only active, unreleased holds block: pending/rejected rows are not holds yet
 * (or ever), so they must not freeze pruning.
 */
const AUTH_AUDIT_HOLD = sql`EXISTS (
    SELECT 1
    FROM "audit_legal_holds" AS "hold"
    WHERE "hold"."scope" = 'auth_audit'
      AND "hold"."status" = 'active'
      AND "hold"."released_at" IS NULL
      AND (
          "hold"."actor_user_id" IS NULL
          OR "hold"."actor_user_id" = ${authAuditEvents.actorId}
      )
      AND (
          "hold"."resource_type" IS NULL
          OR "hold"."resource_type" = ${authAuditEvents.detail}->>'resourceType'
      )
      AND (
          "hold"."resource_id" IS NULL
          OR "hold"."resource_id" = COALESCE(
              ${authAuditEvents.detail}->>'resourceId',
              ${authAuditEvents.targetId}
          )
      )
      AND (
          "hold"."project_id" IS NULL
          OR "hold"."project_id" = ${authAuditEvents.detail}->>'projectId'
      )
      AND (
          "hold"."window_from" IS NULL
          OR ${authAuditEvents.createdAt} >= "hold"."window_from"
      )
      AND (
          "hold"."window_to" IS NULL
          OR ${authAuditEvents.createdAt} <= "hold"."window_to"
      )
)`

class AuditRetentionRepositoryImpl implements AuditRetentionRepositoryShape {
    policy(): ReturnType<AuditRetentionRepositoryShape['policy']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* fromAbortable(
                async (signal) => {
                    // Drizzle's builder takes no signal; check before issuing and
                    // after it resolves so an interrupted fiber stops here.
                    signal.throwIfAborted()
                    const rows = await database.db
                        .select({
                            enabled: retentionPolicies.enabled,
                            retentionDays: retentionPolicies.retentionDays,
                            retentionHours: retentionPolicies.retentionHours,
                        })
                        .from(retentionPolicies)
                        .where(eq(retentionPolicies.scope, 'auth_audit'))
                        .limit(1)
                    signal.throwIfAborted()
                    return rows[0] ?? null
                },
                (cause) => cause
            )
        })
    }

    prune(input: {
        readonly cutoff: Date
        readonly rowCap: number
        readonly skipIfLocked: boolean
        readonly dryRun?: boolean | undefined
    }): ReturnType<AuditRetentionRepositoryShape['prune']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* fromAbortable(
                (signal) =>
                    database.db.transaction(async (tx) => {
                        signal.throwIfAborted()
                        const empty = (
                            skippedByLock: boolean
                        ): AuthAuditPruneOutcome => ({
                            skippedByLock,
                            cutoff: input.cutoff,
                            eligible: 0,
                            deleted: 0,
                            blockedByHold: 0,
                            truncated: false,
                        })

                        if (input.skipIfLocked) {
                            const lock = await tx.execute(AUTH_RETENTION_LOCK)
                            const acquired =
                                (
                                    lock as unknown as {
                                        readonly rows?: readonly {
                                            readonly locked?: unknown
                                        }[]
                                    }
                                ).rows?.[0]?.locked === true
                            if (!acquired) return empty(true)
                        } else {
                            await tx.execute(
                                sql`SELECT pg_advisory_xact_lock(hashtext('auth_audit_retention_enforcement'))`
                            )
                        }

                        // Hold create/release takes the same global lock, so a hold cannot
                        // appear between the exclusion count and the delete of another scope's
                        // rows. Holds are cross-scope evidence; one lock keeps them stable.
                        await tx.execute(
                            sql`SELECT pg_advisory_xact_lock(hashtext('audit_legal_holds'))`
                        )
                        signal.throwIfAborted()

                        const rowCap = Math.max(1, Math.trunc(input.rowCap))
                        const oldRows = lt(
                            authAuditEvents.createdAt,
                            input.cutoff
                        )
                        const eligibleRows = await tx
                            .select({ value: count() })
                            .from(authAuditEvents)
                            .where(oldRows)
                        const heldRows = await tx
                            .select({ value: count() })
                            .from(authAuditEvents)
                            .where(and(oldRows, AUTH_AUDIT_HOLD))
                        const eligible = eligibleRows[0]?.value ?? 0
                        const blockedByHold = heldRows[0]?.value ?? 0
                        const deletable = eligible - blockedByHold
                        const truncated = deletable > rowCap

                        signal.throwIfAborted()
                        if (input.dryRun === true) {
                            return {
                                skippedByLock: false,
                                cutoff: input.cutoff,
                                eligible,
                                deleted: 0,
                                blockedByHold,
                                truncated,
                            }
                        }
                        const deleted = await tx
                            .delete(authAuditEvents)
                            .where(
                                sql`${authAuditEvents.id} IN (
                                SELECT "id" FROM "auth_audit_events"
                                WHERE "created_at" < ${input.cutoff}
                                  AND NOT ${AUTH_AUDIT_HOLD}
                                ORDER BY "id" ASC
                                LIMIT ${rowCap}
                            )`
                            )
                            .returning({ id: authAuditEvents.id })
                        signal.throwIfAborted()

                        return {
                            skippedByLock: false,
                            cutoff: input.cutoff,
                            eligible,
                            deleted: deleted.length,
                            blockedByHold,
                            truncated,
                        }
                    }),
                (cause) => cause
            )
        })
    }

    recordRun(
        input: AuthAuditRunRecord
    ): ReturnType<AuditRetentionRepositoryShape['recordRun']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* fromAbortable(
                async (signal) => {
                    signal.throwIfAborted()
                    const rows = await database.db
                        .insert(retentionEnforcementRuns)
                        .values({
                            scope: 'auth_audit',
                            trigger: input.trigger,
                            status: input.status,
                            cutoff: input.cutoff,
                            eligible: input.eligible,
                            deleted: input.deleted,
                            blockedByHold: input.blockedByHold,
                            checkpointId: null,
                            error: input.error,
                            startedAt: input.startedAt,
                            finishedAt: input.finishedAt,
                        })
                        .returning()
                    signal.throwIfAborted()
                    const written = rows[0]
                    if (written === undefined) {
                        throw new Error(
                            'The auth audit enforcement run insert returned no row'
                        )
                    }
                    return written
                },
                (cause) => cause
            )
        })
    }
}

/**
 * Drizzle access for the auth-audit retention policy, its prune and its run ledger.
 *
 * The policy and run tables are platform-wide, but the row this class writes
 * names `auth_audit` only: identity owns the auth trail's enforcement and may
 * record its own scope, never another service's.
 */
export class AuditRetentionRepository extends Context.Service<
    AuditRetentionRepository,
    AuditRetentionRepositoryShape
>()('identity/AuditRetentionRepository') {
    static readonly live = AuditRetentionRepositoryImpl
}
