import {
    and,
    asc,
    count,
    eq,
    gte,
    inArray,
    lt,
    lte,
    not,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    AUTH_AUDIT_RETENTION_LOCK_KEY,
    type IdentityAuthAuditLegalHold,
    type IdentityAuthAuditLegalHoldCreate,
} from '@deployer/identity-contracts'
import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import type {
    RetentionEnforcementRunRow,
    RetentionEnforcementStatus,
    RetentionEnforcementTrigger,
} from '@deployer/schema/global/platform/retention'

import {
    DatabasePort,
    databaseTransaction,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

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
        PlatformControlStore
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
    }) => Effect.Effect<
        AuthAuditPruneOutcome,
        unknown,
        DatabasePort | PlatformControlStore
    >
    /** Create one `auth_audit`-scope legal hold through the platform store. */
    readonly createAuthAuditHold: (
        input: IdentityAuthAuditLegalHoldCreate
    ) => Effect.Effect<
        IdentityAuthAuditLegalHold,
        StorageFailure,
        PlatformControlStore
    >
    /** Release an active `auth_audit` hold; null when absent or already released. */
    readonly releaseAuthAuditHold: (input: {
        readonly id: string
        readonly releasedBy: string
        readonly releasedAt: Date
    }) => Effect.Effect<
        IdentityAuthAuditLegalHold | null,
        StorageFailure,
        PlatformControlStore
    >
    /** Active `auth_audit`-scope legal holds, newest first. */
    readonly activeAuthAuditHolds: () => Effect.Effect<
        IdentityAuthAuditLegalHold[],
        unknown,
        PlatformControlStore
    >
    /** Append one enforcement ledger row through the platform store. */
    readonly recordRun: (
        input: AuthAuditRunRecord
    ) => Effect.Effect<
        RetentionEnforcementRunRow,
        unknown,
        PlatformControlStore
    >
}

/**
 * Transaction advisory locks used by auth-audit pruning.
 *
 * Identity owns `auth_audit_events` in its own database (`DatabasePort`) and
 * never writes the platform-owned `audit_legal_holds`, `retention_policies` or
 * `retention_enforcement_runs` tables directly: the platform is their sole
 * physical writer, and identity reaches them only through `PlatformControlStore`
 * (a remote orchestrator contract).
 *
 * Prune takes only the auth retention lock on the identity transaction, then
 * reads active holds from the store and deletes local rows. Platform holds are
 * serialized by `PlatformControlStore` on the platform database, not by
 * identity's transaction, so a hold created or released concurrently with a
 * prune is observed by the next prune; commits across databases are not
 * crash-atomic. The scopes stay disjoint: the auth prune predicate only
 * consults `auth_audit` holds, and the platform-audit hold predicate never
 * consults `auth_audit` holds (or vice versa).
 */
const AUTH_RETENTION_LOCK = sql`SELECT pg_try_advisory_xact_lock(hashtext(${AUTH_AUDIT_RETENTION_LOCK_KEY})) AS locked`
const AUTH_RETENTION_WAIT_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext(${AUTH_AUDIT_RETENTION_LOCK_KEY}))`

/** The legal-hold row fields the auth-audit predicate needs. */
type PlatformLegalHoldRow = Omit<IdentityAuthAuditLegalHold, 'scope'> & {
    readonly scope: string
}

const toAuthAuditHold = (
    row: PlatformLegalHoldRow
): IdentityAuthAuditLegalHold => ({
    ...row,
    scope: 'auth_audit',
})

/** The auth-audit legal-hold predicate over holds fetched from the platform store. */
const authAuditHoldPredicate = (
    holds: readonly PlatformLegalHoldRow[]
): SQL => {
    if (holds.length === 0) return sql`false`
    const predicates = holds.map((hold) => {
        const conditions: SQL[] = []
        if (hold.actorUserId !== null) {
            conditions.push(eq(authAuditEvents.actorId, hold.actorUserId))
        }
        if (hold.resourceType !== null) {
            conditions.push(
                sql`${authAuditEvents.detail}->>'resourceType' = ${hold.resourceType}`
            )
        }
        if (hold.resourceId !== null) {
            conditions.push(
                sql`COALESCE(${authAuditEvents.detail}->>'resourceId', ${authAuditEvents.targetId}) = ${hold.resourceId}`
            )
        }
        if (hold.projectId !== null) {
            conditions.push(
                sql`${authAuditEvents.detail}->>'projectId' = ${hold.projectId}`
            )
        }
        if (hold.windowFrom !== null) {
            conditions.push(
                gte(authAuditEvents.createdAt, hold.windowFrom)
            )
        }
        if (hold.windowTo !== null) {
            conditions.push(lte(authAuditEvents.createdAt, hold.windowTo))
        }
        return and(...conditions) ?? sql`true`
    })
    return or(...predicates) ?? sql`false`
}

class AuditRetentionRepositoryImpl implements AuditRetentionRepositoryShape {
    policy(): ReturnType<AuditRetentionRepositoryShape['policy']> {
        return Effect.gen(function* () {
            const store = yield* PlatformControlStore
            const row = yield* store.getRetentionPolicy('auth_audit')
            return row
                ? {
                      enabled: row.enabled,
                      retentionDays: row.retentionDays,
                  }
                : null
        })
    }

    prune(input: {
        readonly cutoff: Date
        readonly rowCap: number
        readonly skipIfLocked: boolean
    }): ReturnType<AuditRetentionRepositoryShape['prune']> {
        return Effect.gen(function* () {
            const store = yield* PlatformControlStore
            const database = yield* DatabasePort
            const empty = (skippedByLock: boolean): AuthAuditPruneOutcome => ({
                skippedByLock,
                cutoff: input.cutoff,
                eligible: 0,
                deleted: 0,
                blockedByHold: 0,
                truncated: false,
            })

            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    if (input.skipIfLocked) {
                        const lockRows = yield* tx.execute<{
                            locked?: unknown
                        }>(AUTH_RETENTION_LOCK, 'objects')
                        const acquired = lockRows[0]?.locked === true
                        if (!acquired) return empty(true)
                    } else {
                        yield* tx.execute(AUTH_RETENTION_WAIT_LOCK)
                    }

                    const activeHolds =
                        yield* store.listActiveLegalHolds('auth_audit')
                    const held = authAuditHoldPredicate(activeHolds)
                    const rowCap = Math.max(1, Math.trunc(input.rowCap))
                    const oldRows = lt(authAuditEvents.createdAt, input.cutoff)
                    const eligibleRows = yield* tx
                        .select({ value: count() })
                        .from(authAuditEvents)
                        .where(oldRows)
                    const heldRows = yield* tx
                        .select({ value: count() })
                        .from(authAuditEvents)
                        .where(and(oldRows, held))
                    const eligible = eligibleRows[0]?.value ?? 0
                    const blockedByHold = heldRows[0]?.value ?? 0
                    const deletable = eligible - blockedByHold
                    const truncated = deletable > rowCap

                    const doomed = yield* tx
                        .select({ id: authAuditEvents.id })
                        .from(authAuditEvents)
                        .where(and(oldRows, not(held)))
                        .orderBy(asc(authAuditEvents.id))
                        .limit(rowCap)
                    const deleted =
                        doomed.length === 0
                            ? []
                            : yield* tx
                                  .delete(authAuditEvents)
                                  .where(
                                      inArray(
                                          authAuditEvents.id,
                                          doomed.map((row) => row.id)
                                      )
                                  )
                                  .returning({ id: authAuditEvents.id })

                    return {
                        skippedByLock: false,
                        cutoff: input.cutoff,
                        eligible,
                        deleted: deleted.length,
                        blockedByHold,
                        truncated,
                    }
                })
            )
        })
    }

    createAuthAuditHold(
        input: IdentityAuthAuditLegalHoldCreate
    ): ReturnType<AuditRetentionRepositoryShape['createAuthAuditHold']> {
        return Effect.gen(function* () {
            const store = yield* PlatformControlStore
            const row = yield* store.createLegalHold({
                scope: 'auth_audit',
                actorUserId: input.actorUserId,
                resourceType: input.resourceType,
                resourceId: input.resourceId,
                projectId: input.projectId,
                windowFrom:
                    input.windowFrom === undefined
                        ? undefined
                        : new Date(input.windowFrom),
                windowTo:
                    input.windowTo === undefined
                        ? undefined
                        : new Date(input.windowTo),
                reason: input.reason,
                createdBy: input.createdBy,
            })
            return toAuthAuditHold(row)
        })
    }

    releaseAuthAuditHold(input: {
        readonly id: string
        readonly releasedBy: string
        readonly releasedAt: Date
    }): ReturnType<AuditRetentionRepositoryShape['releaseAuthAuditHold']> {
        return Effect.gen(function* () {
            const store = yield* PlatformControlStore
            const row = yield* store.releaseLegalHold({
                id: input.id,
                scope: 'auth_audit',
                releasedBy: input.releasedBy,
                releasedAt: input.releasedAt,
            })
            return row === null ? null : toAuthAuditHold(row)
        })
    }

    activeAuthAuditHolds(): ReturnType<
        AuditRetentionRepositoryShape['activeAuthAuditHolds']
    > {
        return Effect.gen(function* () {
            const store = yield* PlatformControlStore
            const rows = yield* store.listActiveLegalHolds('auth_audit')
            return rows.map(toAuthAuditHold)
        })
    }

    recordRun(
        input: AuthAuditRunRecord
    ): ReturnType<AuditRetentionRepositoryShape['recordRun']> {
        return Effect.gen(function* () {
            const store = yield* PlatformControlStore
            return yield* store.recordRetentionRun({
                ...input,
                scope: 'auth_audit',
                checkpointId: null,
            })
        })
    }
}

/**
 * Contract-mediated retention access for the auth-audit trail.
 *
 * Identity owns `auth_audit_events` and prunes them under its local advisory
 * lock. The platform-owned policy, legal-hold and enforcement-run tables are
 * written only by the platform: every read and write here goes through
 * `PlatformControlStore`, which is a remote orchestrator contract. The rows this
 * class touches name `auth_audit` only; identity never writes `platform_audit`
 * scope.
 */
export class AuditRetentionRepository extends Context.Service<
    AuditRetentionRepository,
    AuditRetentionRepositoryShape
>()('identity/AuditRetentionRepository') {
    static readonly live = AuditRetentionRepositoryImpl
}
