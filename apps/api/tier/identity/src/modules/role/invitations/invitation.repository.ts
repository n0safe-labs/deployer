import { randomUUID } from 'node:crypto'

import { and, desc, eq, gt, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { authEmailOutbox } from '@deployer/schema/global/identity/auth-email'
import {
    account,
    invitations,
    user,
} from '@deployer/schema/global/identity/index'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { InvitationRepositoryFailure } from './invitation.errors'

/** Where an invitation stands. Derived from timestamps, never stored as a separate mutable state. */
export type InvitationStatus = 'pending' | 'used' | 'expired' | 'revoked'

/** One invitation, as the table stores it plus the status derived from its timestamps. */
export type InvitationRow = {
    readonly id: string
    readonly email: string
    readonly role: string
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly expiresAt: Date
    readonly usedAt: Date | null
    readonly revokedAt: Date | null
    readonly status: InvitationStatus
    /** The inviter's display name; null when that account was deleted or the read had none. */
    readonly invitedBy: string | null
    /**
     * The last recorded delivery answer. `null` means no delivery result was recorded, never a
     * guessed `false`.
     */
    readonly emailDelivered: boolean | null
}

/** What an accept writes besides the invitation row. */
export type AcceptedInvitation = {
    readonly userId: string
    readonly email: string
    readonly role: string
}

/** A still-usable invitation, read before the claim so accept can refuse the inviter. */
export type PendingInvitation = {
    readonly id: string
    readonly email: string
    readonly role: string
    readonly createdBy: string | null
}

/** An invitation looked up by token in ANY state, with the inviter's display name. */
export type InvitationPreviewRow = {
    readonly email: string
    readonly role: string
    readonly invitedBy: string | null
    readonly expiresAt: Date
    readonly status: InvitationStatus
}

export type InvitationRepositoryShape = {
    readonly insert: (input: {
        readonly tokenHash: string
        readonly email: string
        readonly role: string
        readonly createdBy: string
        readonly expiresAt: Date
    }) => Effect.Effect<
        InvitationRow,
        InvitationRepositoryFailure,
        DatabasePort
    >
    readonly list: (
        status: InvitationStatus | undefined
    ) => Effect.Effect<
        InvitationRow[],
        InvitationRepositoryFailure,
        DatabasePort
    >
    readonly emailTaken: (
        email: string
    ) => Effect.Effect<boolean, InvitationRepositoryFailure, DatabasePort>
    /**
     * Is there an invitation for this email that is still pending? Case-insensitive and
     * non-expired/non-revoked: a second link for the same address would be a duplicate grant.
     */
    readonly pendingForEmail: (
        email: string
    ) => Effect.Effect<boolean, InvitationRepositoryFailure, DatabasePort>
    /** The usable row a token names, or null. A read only: `accept` still spends it atomically. */
    readonly pendingByToken: (
        tokenHash: string,
        now: Date
    ) => Effect.Effect<
        PendingInvitation | null,
        InvitationRepositoryFailure,
        DatabasePort
    >
    /** The row a token names in any state, or null when no invitation has this token. A read only. */
    readonly previewByToken: (
        tokenHash: string,
        now: Date
    ) => Effect.Effect<
        InvitationPreviewRow | null,
        InvitationRepositoryFailure,
        DatabasePort
    >
    /** The current role of the account that issued an invitation, or null when it no longer exists. */
    readonly inviterRole: (
        id: string
    ) => Effect.Effect<string | null, InvitationRepositoryFailure, DatabasePort>
    /** Look up one invitation by id, including its inviter name and last delivery answer. */
    readonly findById: (
        id: string,
        now: Date
    ) => Effect.Effect<
        InvitationRow | null,
        InvitationRepositoryFailure,
        DatabasePort
    >
    /** Rotate the token hash and extend expiry for a pending/expired invitation. */
    readonly resend: (input: {
        readonly id: string
        readonly tokenHash: string
        readonly expiresAt: Date
        readonly now: Date
    }) => Effect.Effect<
        InvitationRow | null,
        InvitationRepositoryFailure,
        DatabasePort
    >
    /** Retire an unused invitation. `missing` and `inactive` are different answers, so the caller can 404. */
    readonly revoke: (
        id: string,
        now: Date
    ) => Effect.Effect<
        'revoked' | 'missing' | 'inactive',
        InvitationRepositoryFailure,
        DatabasePort
    >
    /**
     * Spend the token and create the account in ONE transaction (`AUTH-065`).
     *
     * The claim is a conditional `UPDATE … RETURNING`, so two concurrent accepts race in the database and only one gets a
     * row. A failed insert rolls the claim back: an invitation is not burned by an error that leaves no account.
     */
    readonly accept: (
        tokenHash: string,
        name: string,
        passwordHash: string,
        now: Date
    ) => Effect.Effect<
        AcceptedInvitation | null,
        InvitationRepositoryFailure,
        DatabasePort
    >
}

function statusOf(
    row: typeof invitations.$inferSelect,
    now: Date
): InvitationStatus {
    if (row.revokedAt !== null) return 'revoked'
    if (row.usedAt !== null) return 'used'
    if (row.expiresAt.getTime() <= now.getTime()) return 'expired'
    return 'pending'
}

/**
 * What a delivery status means to the reader.
 *
 * Only `sent` is a delivery and only `failed` is a recorded failure. `pending`/`sending` mean
 * the outbox has not finished, and no row means nothing was recorded: both stay `null`, never a
 * guessed "not delivered" before an attempt has happened.
 */
export function emailDeliveredOf(status: string | null): boolean | null {
    if (status === 'sent') return true
    if (status === 'failed') return false
    return null
}

function toRow(
    row: typeof invitations.$inferSelect,
    now: Date,
    invitedBy: string | null = null,
    emailStatus: string | null = null
): InvitationRow {
    return {
        id: row.id,
        email: row.email,
        role: row.role,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        usedAt: row.usedAt,
        revokedAt: row.revokedAt,
        status: statusOf(row, now),
        invitedBy,
        emailDelivered: emailDeliveredOf(emailStatus),
    }
}

/** One async database boundary; driver errors become the typed failure. */
function attempt<T>(
    operation: () => Promise<T>
): Effect.Effect<T, InvitationRepositoryFailure> {
    return Effect.tryPromise({
        try: operation,
        catch: (cause) => new InvitationRepositoryFailure({ cause }),
    })
}

/**
 * The invitation ledger.
 *
 * The database handle is yielded inside the method that queries with it, so the module provides this with `useClass` —
 * there is no factory holding the queries.
 */
export class InvitationRepository extends Context.Service<
    InvitationRepository,
    InvitationRepositoryShape
>()('identity/InvitationRepository') {
    static readonly live = class InvitationRepositoryImpl implements InvitationRepositoryShape {
        insert(
            input: Parameters<InvitationRepositoryShape['insert']>[0]
        ): ReturnType<InvitationRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .insert(invitations)
                        .values({
                            tokenHash: input.tokenHash,
                            email: input.email,
                            role: input.role,
                            createdBy: input.createdBy,
                            expiresAt: input.expiresAt,
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined)
                        throw new Error(
                            'insert into invitations returned no row'
                        )
                    return toRow(row, new Date())
                })
            })
        }

        list(
            status: InvitationStatus | undefined
        ): ReturnType<InvitationRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const now = new Date()
                const condition =
                    status === undefined
                        ? undefined
                        : status === 'pending'
                          ? and(
                                isNull(invitations.usedAt),
                                isNull(invitations.revokedAt),
                                gt(invitations.expiresAt, now)
                            )
                          : status === 'used'
                            ? isNotNull(invitations.usedAt)
                            : status === 'expired'
                              ? and(
                                    isNull(invitations.usedAt),
                                    isNull(invitations.revokedAt),
                                    lte(invitations.expiresAt, now)
                                )
                              : isNotNull(invitations.revokedAt)

                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            invitation: invitations,
                            inviterName: user.name,
                            emailStatus: authEmailOutbox.status,
                        })
                        .from(invitations)
                        .leftJoin(user, eq(user.id, invitations.createdBy))
                        .leftJoin(
                            authEmailOutbox,
                            and(
                                eq(authEmailOutbox.kind, 'invite'),
                                eq(
                                    authEmailOutbox.dedupeKey,
                                    sql`'invite:' || ${invitations.id} || ':' || ${invitations.email}`
                                )
                            )
                        )
                        .where(condition)
                        .orderBy(desc(invitations.createdAt))
                    return rows.map((row) =>
                        toRow(
                            row.invitation,
                            now,
                            row.inviterName ?? null,
                            row.emailStatus ?? null
                        )
                    )
                })
            })
        }

        findById(
            id: string,
            now: Date
        ): ReturnType<InvitationRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            invitation: invitations,
                            inviterName: user.name,
                            emailStatus: authEmailOutbox.status,
                        })
                        .from(invitations)
                        .leftJoin(user, eq(user.id, invitations.createdBy))
                        .leftJoin(
                            authEmailOutbox,
                            and(
                                eq(authEmailOutbox.kind, 'invite'),
                                eq(
                                    authEmailOutbox.dedupeKey,
                                    sql`'invite:' || ${invitations.id} || ':' || ${invitations.email}`
                                )
                            )
                        )
                        .where(eq(invitations.id, id))
                        .limit(1)
                    const found = rows[0]
                    if (found === undefined) return null
                    return toRow(
                        found.invitation,
                        now,
                        found.inviterName ?? null,
                        found.emailStatus ?? null
                    )
                })
            })
        }

        resend(
            input: Parameters<InvitationRepositoryShape['resend']>[0]
        ): ReturnType<InvitationRepositoryShape['resend']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const updated = await db
                        .update(invitations)
                        .set({
                            tokenHash: input.tokenHash,
                            expiresAt: input.expiresAt,
                        })
                        .where(
                            and(
                                eq(invitations.id, input.id),
                                isNull(invitations.usedAt),
                                isNull(invitations.revokedAt)
                            )
                        )
                        .returning()
                    const row = updated[0]
                    return row === undefined ? null : toRow(row, input.now)
                })
            })
        }

        emailTaken(
            email: string
        ): ReturnType<InvitationRepositoryShape['emailTaken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ id: user.id })
                        .from(user)
                        .where(eq(user.email, email))
                        .limit(1)
                    return rows.length > 0
                })
            })
        }

        pendingForEmail(
            email: string
        ): ReturnType<InvitationRepositoryShape['pendingForEmail']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const now = new Date()
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ id: invitations.id })
                        .from(invitations)
                        .where(
                            and(
                                eq(
                                    sql`lower(${invitations.email})`,
                                    email.trim().toLowerCase()
                                ),
                                isNull(invitations.usedAt),
                                isNull(invitations.revokedAt),
                                gt(invitations.expiresAt, now)
                            )
                        )
                        .limit(1)
                    return rows.length > 0
                })
            })
        }

        pendingByToken(
            tokenHash: string,
            now: Date
        ): ReturnType<InvitationRepositoryShape['pendingByToken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            id: invitations.id,
                            email: invitations.email,
                            role: invitations.role,
                            createdBy: invitations.createdBy,
                        })
                        .from(invitations)
                        .where(
                            and(
                                eq(invitations.tokenHash, tokenHash),
                                isNull(invitations.usedAt),
                                isNull(invitations.revokedAt),
                                gt(invitations.expiresAt, now)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            })
        }

        previewByToken(
            tokenHash: string,
            now: Date
        ): ReturnType<InvitationRepositoryShape['previewByToken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            invitation: invitations,
                            inviterName: user.name,
                        })
                        .from(invitations)
                        .leftJoin(user, eq(user.id, invitations.createdBy))
                        .where(eq(invitations.tokenHash, tokenHash))
                        .limit(1)
                    const found = rows[0]
                    if (found === undefined) return null
                    return {
                        email: found.invitation.email,
                        role: found.invitation.role,
                        invitedBy: found.inviterName ?? null,
                        expiresAt: found.invitation.expiresAt,
                        status: statusOf(found.invitation, now),
                    }
                })
            })
        }

        inviterRole(
            id: string
        ): ReturnType<InvitationRepositoryShape['inviterRole']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ role: user.role })
                        .from(user)
                        .where(eq(user.id, id))
                        .limit(1)
                    return rows[0]?.role ?? null
                })
            })
        }

        revoke(
            id: string,
            now: Date
        ): ReturnType<InvitationRepositoryShape['revoke']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const updated = await db
                        .update(invitations)
                        .set({ revokedAt: now })
                        .where(
                            and(
                                eq(invitations.id, id),
                                isNull(invitations.usedAt),
                                isNull(invitations.revokedAt),
                                // An expired invitation is already inactive: "revoked" would be a lie.
                                gt(invitations.expiresAt, now)
                            )
                        )
                        .returning({ id: invitations.id })
                    if (updated.length > 0) return 'revoked' as const

                    const existing = await db
                        .select({ id: invitations.id })
                        .from(invitations)
                        .where(eq(invitations.id, id))
                        .limit(1)
                    return existing.length === 0
                        ? ('missing' as const)
                        : ('inactive' as const)
                })
            })
        }

        accept(
            tokenHash: string,
            name: string,
            passwordHash: string,
            now: Date
        ): ReturnType<InvitationRepositoryShape['accept']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        const claimed = await tx
                            .update(invitations)
                            .set({ usedAt: now })
                            .where(
                                and(
                                    eq(invitations.tokenHash, tokenHash),
                                    isNull(invitations.usedAt),
                                    isNull(invitations.revokedAt),
                                    gt(invitations.expiresAt, now)
                                )
                            )
                            .returning()
                        const invitation = claimed[0]
                        if (invitation === undefined) return null

                        const userId = randomUUID()
                        await tx.insert(user).values({
                            id: userId,
                            name,
                            email: invitation.email,
                            emailVerified: true,
                            role: invitation.role,
                            createdAt: now,
                            updatedAt: now,
                        })
                        await tx.insert(account).values({
                            id: randomUUID(),
                            accountId: userId,
                            providerId: 'credential',
                            userId,
                            password: passwordHash,
                            createdAt: now,
                            updatedAt: now,
                        })

                        return {
                            userId,
                            email: invitation.email,
                            role: invitation.role,
                        }
                    })
                )
            })
        }
    }
}
