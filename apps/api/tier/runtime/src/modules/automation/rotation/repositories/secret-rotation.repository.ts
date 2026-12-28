import {
    and,
    asc,
    desc,
    eq,
    isNotNull,
    isNull,
    lt,
    lte,
    ne,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { managedDatabases } from '@deployer/schema/global/runtime/managed-database'
import {
    secretLeases,
    secretRotationPolicies,
    secretRotationRuns,
    secretRotationState,
    secretRotationStateId,
    type SecretLeaseStatus,
    type SecretRotationPolicyStatus,
    type SecretRotationRunStatus,
    type SecretRotationTargetKind,
} from '@deployer/schema/global/runtime/secret-rotation'

import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

type PolicyRow = typeof secretRotationPolicies.$inferSelect
type RunRow = typeof secretRotationRuns.$inferSelect
type StateRow = typeof secretRotationState.$inferSelect

export type SecretRotationPolicy = {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly targetKind: SecretRotationTargetKind
    readonly targetRef: Record<string, string>
    readonly intervalSeconds: number
    readonly leaseTtlSeconds: number
    readonly status: SecretRotationPolicyStatus
    readonly enabled: boolean
    readonly lastRotatedAt: Date | null
    readonly nextRotationAt: Date | null
    readonly lastOutcome: string | null
    readonly unsupportedReason: string | null
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
    readonly rowVersion: number
}

export type SecretLease = {
    readonly id: string
    readonly policyId: string
    readonly organizationId: string | null
    readonly targetKind: SecretRotationTargetKind
    readonly targetRef: Record<string, string>
    readonly status: SecretLeaseStatus
    readonly issuedAt: Date
    readonly expiresAt: Date
    readonly rotatedAt: Date | null
    readonly revokedAt: Date | null
    readonly lastError: string | null
    readonly hasCredential: boolean
    readonly revealedAt: Date | null
    readonly createdAt: Date
}

export type SecretRotationRun = {
    readonly id: string
    readonly policyId: string
    readonly leaseId: string | null
    readonly status: SecretRotationRunStatus
    readonly attempt: number
    readonly startedAt: Date
    readonly finishedAt: Date | null
    readonly error: string | null
    readonly detail: Record<string, unknown>
    readonly createdAt: Date
}

export type SecretRotationState = {
    readonly id: string
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly lastTickAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly updatedAt: Date
}

export type ManagedDatabaseRotationRow = {
    readonly id: string
    readonly projectId: string
    readonly name: string
    readonly engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    readonly username: string
    readonly databaseName: string
    readonly metadata: Record<string, unknown> | null
    /** Sealed at rest; returned for a rollback, never logged or exposed. */
    readonly password: string
}

export type SecretRotationRepositoryShape = SecretRotationRepositoryImpl

const toPolicy = (row: PolicyRow): SecretRotationPolicy => ({
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    targetKind: row.targetKind,
    targetRef: row.targetRef,
    intervalSeconds: row.intervalSeconds,
    leaseTtlSeconds: row.leaseTtlSeconds,
    status: row.status,
    enabled: row.enabled,
    lastRotatedAt: row.lastRotatedAt,
    nextRotationAt: row.nextRotationAt,
    lastOutcome: row.lastOutcome,
    unsupportedReason: row.unsupportedReason,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    rowVersion: row.rowVersion,
})

const toRun = (row: RunRow): SecretRotationRun => ({
    id: row.id,
    policyId: row.policyId,
    leaseId: row.leaseId ?? null,
    status: row.status,
    attempt: row.attempt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    error: row.error,
    detail: row.detail,
    createdAt: row.createdAt,
})

type LeaseViewRow = {
    readonly id: string
    readonly policyId: string
    readonly organizationId: string | null
    readonly targetKind: SecretRotationTargetKind
    readonly targetRef: Record<string, string>
    readonly status: SecretLeaseStatus
    readonly issuedAt: Date
    readonly expiresAt: Date
    readonly rotatedAt: Date | null
    readonly revokedAt: Date | null
    readonly lastError: string | null
    readonly revealedAt: Date | null
    readonly createdAt: Date
    readonly hasCredential: boolean
}

/** A read-model lease: its ciphertext is reported as a boolean, never selected. */
const toLeaseView = (row: LeaseViewRow): SecretLease => ({
    id: row.id,
    policyId: row.policyId,
    organizationId: row.organizationId,
    targetKind: row.targetKind,
    targetRef: row.targetRef,
    status: row.status,
    issuedAt: row.issuedAt,
    expiresAt: row.expiresAt,
    rotatedAt: row.rotatedAt,
    revokedAt: row.revokedAt,
    lastError: row.lastError,
    hasCredential: row.hasCredential,
    revealedAt: row.revealedAt,
    createdAt: row.createdAt,
})

/**
 * The lease columns a read model may select. `credential_ciphertext` is
 * deliberately absent: selecting it would make the codec open the secret for a
 * caller that only needs to know whether one exists.
 */
const leaseViewColumns = {
    id: secretLeases.id,
    policyId: secretLeases.policyId,
    organizationId: secretLeases.organizationId,
    targetKind: secretLeases.targetKind,
    targetRef: secretLeases.targetRef,
    status: secretLeases.status,
    issuedAt: secretLeases.issuedAt,
    expiresAt: secretLeases.expiresAt,
    rotatedAt: secretLeases.rotatedAt,
    revokedAt: secretLeases.revokedAt,
    lastError: secretLeases.lastError,
    revealedAt: secretLeases.revealedAt,
    createdAt: secretLeases.createdAt,
} as const

const toState = (row: StateRow): SecretRotationState => ({
    id: row.id,
    leaseOwner: row.leaseOwner,
    leaseExpiresAt: row.leaseExpiresAt,
    lastTickAt: row.lastTickAt,
    lastSuccessAt: row.lastSuccessAt,
    lastError: row.lastError,
    updatedAt: row.updatedAt,
})

function wrap<A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${
                        cause instanceof Error ? cause.message : String(cause)
                    }`,
                })
            )
        )
    )
}

/**
 * The rotation ledger's only Drizzle surface.
 *
 * Policies, runs, leases and the single scheduler-state row live here; the
 * engine never writes SQL and the scheduler never decides policy semantics on
 * its own. `credential_ciphertext` is selected by exactly one method —
 * `revealLease` — and every list/detail mapper omits it.
 */
export class SecretRotationRepositoryImpl {
    listPolicies(input: {
        readonly targetKind?: SecretRotationTargetKind
        readonly status?: SecretRotationPolicyStatus
        readonly limit: number
        readonly offset: number
    }) {
        return wrap(
            'Failed to list rotation policies',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const where = and(
                        input.targetKind === undefined
                            ? undefined
                            : eq(
                                  secretRotationPolicies.targetKind,
                                  input.targetKind
                              ),
                        input.status === undefined
                            ? undefined
                            : eq(secretRotationPolicies.status, input.status)
                    )
                    const rows = yield* db
                        .select()
                        .from(secretRotationPolicies)
                        .where(where)
                        .orderBy(
                            asc(secretRotationPolicies.nextRotationAt),
                            desc(secretRotationPolicies.createdAt)
                        )
                        .limit(input.limit)
                        .offset(input.offset)
                    const [counted] = yield* db
                        .select({
                            total: sql<number>`count(*)::int`,
                        })
                        .from(secretRotationPolicies)
                        .where(where)
                    return {
                        data: rows.map(toPolicy),
                        total: counted?.total ?? 0,
                    }
                }))
            })
        )
    }

    findPolicyById(id: string) {
        return wrap(
            'Failed to read the rotation policy',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(secretRotationPolicies)
                        .where(eq(secretRotationPolicies.id, id))
                        .limit(1)
                    return row === undefined ? null : toPolicy(row)
                }))
            })
        )
    }

    createPolicy(input: {
        readonly organizationId: string
        readonly name: string
        readonly targetKind: SecretRotationTargetKind
        readonly targetRef: Record<string, string>
        readonly intervalSeconds: number
        readonly leaseTtlSeconds: number
        readonly status: SecretRotationPolicyStatus
        readonly enabled: boolean
        readonly nextRotationAt: Date | null
        readonly unsupportedReason: string | null
        readonly createdBy: string | null
    }) {
        return wrap(
            'Failed to create the rotation policy',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) => Effect.gen(function* () {
                    const [created] = yield* db
                        .insert(secretRotationPolicies)
                        .values({
                            organizationId: input.organizationId,
                            name: input.name,
                            targetKind: input.targetKind,
                            targetRef: input.targetRef,
                            intervalSeconds: input.intervalSeconds,
                            leaseTtlSeconds: input.leaseTtlSeconds,
                            status: input.status,
                            enabled: input.enabled,
                            nextRotationAt: input.nextRotationAt,
                            unsupportedReason: input.unsupportedReason,
                            createdBy: input.createdBy,
                        })
                        .returning()
                    return created ?? null
                }))
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The rotation policy was not created',
                        })
                    )
                }
                return toPolicy(row)
            })
        )
    }

    /**
     * A write with optimistic concurrency. `expectVersion` is the view's
     * `rowVersion`; a stale value updates nothing, and the service turns that
     * into a conflict rather than silently overwriting.
     */
    updatePolicy(
        id: string,
        expectVersion: number,
        patch: {
            readonly name?: string
            readonly intervalSeconds?: number
            readonly leaseTtlSeconds?: number
            readonly status?: SecretRotationPolicyStatus
            readonly enabled?: boolean
            readonly nextRotationAt?: Date | null
            readonly lastOutcome?: string | null
            readonly unsupportedReason?: string | null
            readonly lastRotatedAt?: Date | null
        }
    ) {
        return wrap(
            'Failed to update the rotation policy',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .update(secretRotationPolicies)
                        .set({
                            ...(patch.name === undefined
                                ? {}
                                : { name: patch.name }),
                            ...(patch.intervalSeconds === undefined
                                ? {}
                                : { intervalSeconds: patch.intervalSeconds }),
                            ...(patch.leaseTtlSeconds === undefined
                                ? {}
                                : { leaseTtlSeconds: patch.leaseTtlSeconds }),
                            ...(patch.status === undefined
                                ? {}
                                : { status: patch.status }),
                            ...(patch.enabled === undefined
                                ? {}
                                : { enabled: patch.enabled }),
                            ...(patch.nextRotationAt === undefined
                                ? {}
                                : { nextRotationAt: patch.nextRotationAt }),
                            ...(patch.lastOutcome === undefined
                                ? {}
                                : { lastOutcome: patch.lastOutcome }),
                            ...(patch.unsupportedReason === undefined
                                ? {}
                                : {
                                      unsupportedReason:
                                          patch.unsupportedReason,
                                  }),
                            ...(patch.lastRotatedAt === undefined
                                ? {}
                                : { lastRotatedAt: patch.lastRotatedAt }),
                            updatedAt: new Date(),
                            rowVersion: expectVersion + 1,
                        })
                        .where(
                            and(
                                eq(secretRotationPolicies.id, id),
                                eq(
                                    secretRotationPolicies.rowVersion,
                                    expectVersion
                                )
                            )
                        )
                        .returning()
                    return row === undefined ? null : toPolicy(row)
                }))
            })
        )
    }

    /** A successful rotation: the policy is due again after its interval. */
    markRotated(id: string, input: { rotatedAt: Date; nextRotationAt: Date }) {
        return wrap(
            'Failed to record the successful rotation',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(secretRotationPolicies)
                        .set({
                            lastRotatedAt: input.rotatedAt,
                            nextRotationAt: input.nextRotationAt,
                            lastOutcome: 'succeeded',
                            unsupportedReason: null,
                            updatedAt: new Date(),
                        })
                        .where(eq(secretRotationPolicies.id, id))
                )
            })
        )
    }

    /** A failed rotation: the retry is bounded by the caller's backoff. */
    markFailed(id: string, input: { reason: string; nextRotationAt: Date }) {
        return wrap(
            'Failed to record the failed rotation',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(secretRotationPolicies)
                        .set({
                            lastOutcome: 'failed',
                            nextRotationAt: input.nextRotationAt,
                            updatedAt: new Date(),
                        })
                        .where(eq(secretRotationPolicies.id, id))
                )
            })
        )
    }

    /**
     * A terminal unsupported outcome. The policy leaves the retry loop: it is no
     * longer active, and `next_rotation_at` is cleared so no tick can pick it up.
     */
    markUnsupported(id: string, reason: string) {
        return wrap(
            'Failed to record the unsupported rotation',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(secretRotationPolicies)
                        .set({
                            status: 'unsupported',
                            lastOutcome: 'unsupported',
                            unsupportedReason: reason,
                            nextRotationAt: null,
                            updatedAt: new Date(),
                        })
                        .where(eq(secretRotationPolicies.id, id))
                )
            })
        )
    }

    deletePolicy(id: string) {
        return wrap(
            'Failed to delete the rotation policy',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .delete(secretRotationPolicies)
                        .where(eq(secretRotationPolicies.id, id))
                        .returning()
                    return row === undefined ? null : toPolicy(row)
                }))
            })
        )
    }

    duePolicies(now: Date, limit = 20) {
        return wrap(
            'Failed to read due rotation policies',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(secretRotationPolicies)
                        .where(
                            and(
                                eq(secretRotationPolicies.status, 'active'),
                                eq(secretRotationPolicies.enabled, true),
                                isNotNull(
                                    secretRotationPolicies.nextRotationAt
                                ),
                                lte(secretRotationPolicies.nextRotationAt, now)
                            )
                        )
                        .orderBy(asc(secretRotationPolicies.nextRotationAt))
                        .limit(limit)
                    return rows.map(toPolicy)
                }))
            })
        )
    }

    // ── Runs ────────────────────────────────────────────────────────────────

    startRun(input: {
        readonly policyId: string
        readonly attempt: number
        readonly detail: Record<string, unknown>
    }) {
        return wrap(
            'Failed to start the rotation run',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) => Effect.gen(function* () {
                    const [created] = yield* db
                        .insert(secretRotationRuns)
                        .values({
                            policyId: input.policyId,
                            attempt: input.attempt,
                            status: 'running',
                            detail: input.detail,
                        })
                        .returning()
                    return created ?? null
                }))
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The rotation run was not recorded',
                        })
                    )
                }
                return toRun(row)
            })
        )
    }

    finishRun(
        id: string,
        input: {
            readonly status: SecretRotationRunStatus
            readonly error?: string | null
            readonly detail?: Record<string, unknown>
            readonly leaseId?: string | null
        }
    ) {
        return wrap(
            'Failed to finish the rotation run',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .update(secretRotationRuns)
                        .set({
                            status: input.status,
                            finishedAt: new Date(),
                            ...(input.error === undefined
                                ? {}
                                : { error: input.error }),
                            ...(input.detail === undefined
                                ? {}
                                : { detail: input.detail }),
                            ...(input.leaseId === undefined
                                ? {}
                                : { leaseId: input.leaseId }),
                        })
                        .where(eq(secretRotationRuns.id, id))
                        .returning()
                    return row === undefined ? null : toRun(row)
                }))
            })
        )
    }

    listRuns(policyId: string, limit: number) {
        return wrap(
            'Failed to list the rotation runs',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(secretRotationRuns)
                        .where(eq(secretRotationRuns.policyId, policyId))
                        .orderBy(desc(secretRotationRuns.createdAt))
                        .limit(limit)
                    return rows.map(toRun)
                }))
            })
        )
    }

    latestRun(policyId: string) {
        return wrap(
            'Failed to read the latest rotation run',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(secretRotationRuns)
                        .where(eq(secretRotationRuns.policyId, policyId))
                        .orderBy(desc(secretRotationRuns.createdAt))
                        .limit(1)
                    return row === undefined ? null : toRun(row)
                }))
            })
        )
    }

    /** An audit row for an action on a lease (a reveal); it is not a rotation attempt. */
    recordLeaseEvent(input: {
        readonly policyId: string
        readonly leaseId: string
        readonly detail: Record<string, unknown>
    }) {
        return wrap(
            'Failed to record the lease event',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) => Effect.gen(function* () {
                    const [created] = yield* db
                        .insert(secretRotationRuns)
                        .values({
                            policyId: input.policyId,
                            leaseId: input.leaseId,
                            status: 'skipped',
                            detail: input.detail,
                            finishedAt: new Date(),
                        })
                        .returning()
                    return created ?? null
                }))
                return row === null ? null : toRun(row)
            })
        )
    }

    // ── Leases ──────────────────────────────────────────────────────────────

    /**
     * Supersede the policy's live lease. A rotation ends the previous
     * generation's overlap, so exactly one lease per policy is active.
     */
    supersedeActiveLeases(policyId: string, now: Date, exceptLeaseId?: string) {
        return wrap(
            'Failed to supersede the active lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .update(secretLeases)
                        .set({ status: 'expired', rotatedAt: now })
                        .where(
                            and(
                                eq(secretLeases.policyId, policyId),
                                eq(secretLeases.status, 'active'),
                                exceptLeaseId === undefined
                                    ? undefined
                                    : ne(secretLeases.id, exceptLeaseId)
                            )
                        )
                        .returning({ id: secretLeases.id })
                    return rows.length
                }))
            })
        )
    }

    issueLease(input: {
        readonly policyId: string
        readonly organizationId: string | null
        readonly targetKind: SecretRotationTargetKind
        readonly targetRef: Record<string, string>
        readonly issuedAt: Date
        readonly expiresAt: Date
        /** Plaintext from the adapter; the encryptedText column codec seals it. */
        readonly credential?: string | null
    }) {
        return wrap(
            'Failed to issue the rotation lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) => Effect.gen(function* () {
                    const [created] = yield* db
                        .insert(secretLeases)
                        .values({
                            policyId: input.policyId,
                            organizationId: input.organizationId,
                            targetKind: input.targetKind,
                            targetRef: input.targetRef,
                            status: 'active',
                            issuedAt: input.issuedAt,
                            expiresAt: input.expiresAt,
                            rotatedAt: input.issuedAt,
                            ...(input.credential === null ||
                            input.credential === undefined
                                ? {}
                                : { credentialCiphertext: input.credential }),
                        })
                        .returning(leaseViewColumns)
                    return created ?? null
                }))
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The rotation lease was not issued',
                        })
                    )
                }
                return toLeaseView({
                    ...row,
                    hasCredential:
                        input.credential !== null &&
                        input.credential !== undefined,
                })
            })
        )
    }

    /** Sweep `active` leases whose expiry passed. Only NEWLY expired rows are returned. */
    expireLeases(now: Date) {
        return wrap(
            'Failed to expire stale leases',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .update(secretLeases)
                        .set({ status: 'expired' })
                        .where(
                            and(
                                eq(secretLeases.status, 'active'),
                                lte(secretLeases.expiresAt, now)
                            )
                        )
                        .returning(leaseViewColumns)
                    return rows.map((row) =>
                        toLeaseView({ ...row, hasCredential: false })
                    )
                }))
            })
        )
    }

    /**
     * Fail a lease whose credential could not be proven applied. Used when an
     * adapter rotated the credential but the platform could not finish its side;
     * the lease row records the failure instead of pretending success.
     */
    markLeaseRotationFailed(id: string, reason: string, now: Date) {
        return wrap(
            'Failed to record the lease failure',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(secretLeases)
                        .set({
                            status: 'rotation_failed',
                            lastError: reason,
                            rotatedAt: now,
                        })
                        .where(eq(secretLeases.id, id))
                )
            })
        )
    }

    findLeaseById(id: string) {
        return wrap(
            'Failed to read the rotation lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            id: secretLeases.id,
                            policyId: secretLeases.policyId,
                            organizationId: secretLeases.organizationId,
                            targetKind: secretLeases.targetKind,
                            targetRef: secretLeases.targetRef,
                            status: secretLeases.status,
                            issuedAt: secretLeases.issuedAt,
                            expiresAt: secretLeases.expiresAt,
                            rotatedAt: secretLeases.rotatedAt,
                            revokedAt: secretLeases.revokedAt,
                            lastError: secretLeases.lastError,
                            revealedAt: secretLeases.revealedAt,
                            createdAt: secretLeases.createdAt,
                            hasCredential: sql<boolean>`${secretLeases.credentialCiphertext} IS NOT NULL`,
                        })
                        .from(secretLeases)
                        .where(eq(secretLeases.id, id))
                        .limit(1)
                    return row === undefined ? null : toLeaseView(row)
                }))
            })
        )
    }

    listLeases(policyId: string, limit: number) {
        return wrap(
            'Failed to list the rotation leases',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: secretLeases.id,
                            policyId: secretLeases.policyId,
                            organizationId: secretLeases.organizationId,
                            targetKind: secretLeases.targetKind,
                            targetRef: secretLeases.targetRef,
                            status: secretLeases.status,
                            issuedAt: secretLeases.issuedAt,
                            expiresAt: secretLeases.expiresAt,
                            rotatedAt: secretLeases.rotatedAt,
                            revokedAt: secretLeases.revokedAt,
                            lastError: secretLeases.lastError,
                            revealedAt: secretLeases.revealedAt,
                            createdAt: secretLeases.createdAt,
                            hasCredential: sql<boolean>`${secretLeases.credentialCiphertext} IS NOT NULL`,
                        })
                        .from(secretLeases)
                        .where(eq(secretLeases.policyId, policyId))
                        .orderBy(desc(secretLeases.issuedAt))
                        .limit(limit)
                    return rows.map(toLeaseView)
                }))
            })
        )
    }

    activeLease(policyId: string) {
        return wrap(
            'Failed to read the active lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .select(leaseViewColumns)
                        .from(secretLeases)
                        .where(
                            and(
                                eq(secretLeases.policyId, policyId),
                                eq(secretLeases.status, 'active')
                            )
                        )
                        .orderBy(desc(secretLeases.issuedAt))
                        .limit(1)
                    return row === undefined
                        ? null
                        : toLeaseView({ ...row, hasCredential: false })
                }))
            })
        )
    }

    /**
     * Policies whose NEWEST lease expired without a replacement. This is the
     * "stale credential" count health reports: an active policy with no live
     * credential is not healthy merely because the scheduler ticks.
     */
    stalePolicies(now: Date) {
        return wrap(
            'Failed to read stale rotation policies',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            policyId: secretLeases.policyId,
                            status: secretLeases.status,
                            expiresAt: secretLeases.expiresAt,
                            issuedAt: secretLeases.issuedAt,
                        })
                        .from(secretLeases)
                        .orderBy(
                            desc(secretLeases.issuedAt),
                            desc(secretLeases.createdAt)
                        )
                        .limit(2000)
                    const newest = new Map<string, (typeof rows)[number]>()
                    for (const row of rows) {
                        if (!newest.has(row.policyId))
                            newest.set(row.policyId, row)
                    }
                    let stale = 0
                    for (const row of newest.values()) {
                        if (
                            row.status === 'expired' &&
                            row.expiresAt.getTime() <= now.getTime()
                        ) {
                            stale += 1
                        }
                    }
                    return stale
                }))
            })
        )
    }

    revokeLeasesForPolicy(policyId: string, now: Date) {
        return wrap(
            'Failed to revoke the leases of the policy',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .update(secretLeases)
                        .set({ status: 'revoked', revokedAt: now })
                        .where(eq(secretLeases.policyId, policyId))
                        .returning({ id: secretLeases.id })
                    return rows.length
                }))
            })
        )
    }

    /**
     * The ONE read of sealed credential material, and it is a single-use claim:
     * the conditional update sets `revealed_at` only when it is still null and a
     * ciphertext exists. A second call answers `already_revealed`, so the
     * material cannot be fetched twice.
     */
    revealLease(id: string, now: Date) {
        return wrap(
            'Failed to reveal the lease credential',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [claimed] = yield* db
                        .update(secretLeases)
                        .set({ revealedAt: now })
                        .where(
                            and(
                                eq(secretLeases.id, id),
                                isNull(secretLeases.revealedAt),
                                isNotNull(secretLeases.credentialCiphertext)
                            )
                        )
                        .returning({
                            credential: secretLeases.credentialCiphertext,
                            revealedAt: secretLeases.revealedAt,
                        })
                    if (
                        claimed?.credential != null &&
                        claimed.revealedAt != null
                    ) {
                        return {
                            ok: true as const,
                            credential: claimed.credential,
                            revealedAt: claimed.revealedAt,
                        }
                    }

                    const [existing] = yield* db
                        .select({
                            revealedAt: secretLeases.revealedAt,
                            credential: secretLeases.credentialCiphertext,
                        })
                        .from(secretLeases)
                        .where(eq(secretLeases.id, id))
                        .limit(1)
                    if (existing === undefined) {
                        return {
                            ok: false as const,
                            reason: 'missing' as const,
                        }
                    }
                    if (existing.revealedAt !== null) {
                        return {
                            ok: false as const,
                            reason: 'already_revealed' as const,
                        }
                    }
                    return {
                        ok: false as const,
                        reason: 'no_credential' as const,
                    }
                }))
            })
        )
    }

    // ── Scheduler state ─────────────────────────────────────────────────────

    readState() {
        return wrap(
            'Failed to read the rotation scheduler state',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(secretRotationState)
                        .where(
                            eq(secretRotationState.id, secretRotationStateId)
                        )
                        .limit(1)
                    return row === undefined ? null : toState(row)
                }))
            })
        )
    }

    /**
     * The leader gate: one conditional UPDATE. It succeeds when the lease is
     * free, expired, or already ours; a peer that loses does nothing at all.
     * `last_tick_at` moves here, but only `markTickSuccess` proves freshness.
     */
    acquireLease(input: {
        readonly owner: string
        readonly now: Date
        readonly ttlMs: number
    }) {
        return wrap(
            'Failed to acquire the rotation scheduler lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const expires = new Date(input.now.getTime() + input.ttlMs)
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .update(secretRotationState)
                        .set({
                            leaseOwner: input.owner,
                            leaseExpiresAt: expires,
                            lastTickAt: input.now,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    secretRotationState.id,
                                    secretRotationStateId
                                ),
                                or(
                                    isNull(secretRotationState.leaseExpiresAt),
                                    lt(
                                        secretRotationState.leaseExpiresAt,
                                        input.now
                                    ),
                                    eq(
                                        secretRotationState.leaseOwner,
                                        input.owner
                                    )
                                )
                            )
                        )
                        .returning()
                    return row === undefined ? null : toState(row)
                }))
            })
        )
    }

    releaseLease(owner: string) {
        return wrap(
            'Failed to release the rotation scheduler lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(secretRotationState)
                        .set({
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(
                                    secretRotationState.id,
                                    secretRotationStateId
                                ),
                                eq(secretRotationState.leaseOwner, owner)
                            )
                        )
                )
            })
        )
    }

    /** A completed cycle. This is the ONLY freshness proof health accepts. */
    markTickSuccess(now: Date) {
        return wrap(
            'Failed to record the successful rotation tick',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(secretRotationState)
                        .set({
                            lastTickAt: now,
                            lastSuccessAt: now,
                            lastError: null,
                            updatedAt: now,
                        })
                        .where(
                            eq(secretRotationState.id, secretRotationStateId)
                        )
                )
            })
        )
    }

    markTickError(message: string, now: Date) {
        return wrap(
            'Failed to record the rotation tick failure',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(secretRotationState)
                        .set({
                            lastTickAt: now,
                            lastError: message,
                            updatedAt: now,
                        })
                        .where(
                            eq(secretRotationState.id, secretRotationStateId)
                        )
                )
            })
        )
    }

    // ── Managed database rows (runtime-owned) ───────────────────────────────

    /**
     * The managed database a rotation targets, including its sealed password.
     * The current password is not used to issue the change; it is returned so a
     * future adapter can verify the new one. It never reaches a log or a DTO.
     */
    findManagedDatabase(id: string) {
        return wrap(
            'Failed to read the managed database',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) => Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            id: managedDatabases.id,
                            projectId: managedDatabases.projectId,
                            name: managedDatabases.name,
                            engine: managedDatabases.engine,
                            username: managedDatabases.username,
                            databaseName: managedDatabases.databaseName,
                            metadata: managedDatabases.metadata,
                            password: managedDatabases.password,
                        })
                        .from(managedDatabases)
                        .where(eq(managedDatabases.id, id))
                        .limit(1)
                    return row ?? null
                }))
            })
        )
    }

    updateManagedDatabasePassword(id: string, password: string) {
        return wrap(
            'Failed to store the rotated database password',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const updated = yield* storage(database, (db) => Effect.gen(function* () {
                    const rows = yield* db
                        .update(managedDatabases)
                        .set({ password, updatedAt: new Date() })
                        .where(eq(managedDatabases.id, id))
                        .returning({ id: managedDatabases.id })
                    return rows.length > 0
                }))
                if (!updated) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Managed database "${id}" was not found`,
                        })
                    )
                }
            })
        )
    }
}

export class SecretRotationRepository extends Context.Service<
    SecretRotationRepository,
    SecretRotationRepositoryShape
>()('runtime/SecretRotationRepository') {
    static readonly live: SecretRotationRepositoryShape =
        new SecretRotationRepositoryImpl()
}
