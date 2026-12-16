import { randomUUID } from 'node:crypto'

import { and, desc, eq, gt, inArray, lte } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    OrganizationInvitationStatus,
    OrganizationRole,
} from '@deployer/identity-contracts'
import {
    organization,
    organizationInvitation,
    organizationMember,
    user,
} from '@deployer/schema/global/identity/index'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { OrganizationRepositoryFailure } from '../organization.errors'

export type OrganizationInvitationRow = {
    readonly id: string
    readonly organizationId: string
    readonly email: string
    readonly role: OrganizationRole
    readonly status: OrganizationInvitationStatus
    readonly expiresAt: Date
    readonly invitedByEmail: string | null
    readonly createdAt: Date
}

export type OrganizationInvitationPreviewRow = {
    readonly organizationId: string
    readonly organizationName: string
    readonly organizationSlug: string
    readonly email: string
    readonly role: OrganizationRole
    readonly status: OrganizationInvitationStatus
    readonly expiresAt: Date
}

/** What a successful accept writes. */
export type AcceptedOrganizationInvitation = {
    readonly organizationId: string
    readonly email: string
    readonly role: OrganizationRole
}

export type AcceptOutcome =
    | {
          readonly kind: 'accepted'
          readonly accepted: AcceptedOrganizationInvitation
      }
    | { readonly kind: 'not_pending' }
    | { readonly kind: 'already_member' }
    | { readonly kind: 'email_mismatch' }

export type OrganizationInvitationRepositoryShape = {
    /** Null when the token hash or the pending email already exists. */
    readonly insert: (input: {
        readonly organizationId: string
        readonly email: string
        readonly role: OrganizationRole
        readonly tokenHash: string
        readonly inviterId: string
        readonly expiresAt: Date
    }) => Effect.Effect<
        OrganizationInvitationRow | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly list: (
        organizationId: string,
        now: Date
    ) => Effect.Effect<
        OrganizationInvitationRow[],
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly pendingExists: (
        organizationId: string,
        email: string,
        now: Date
    ) => Effect.Effect<boolean, OrganizationRepositoryFailure, DatabasePort>
    readonly previewByToken: (
        tokenHash: string,
        now: Date
    ) => Effect.Effect<
        OrganizationInvitationPreviewRow | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    /**
     * Spend the token and add the membership in ONE transaction.
     *
     * `email` is the signed-in account's address: an invitation is bound to the
     * address it names, so a forwarded token is useless to another account.
     */
    readonly accept: (
        tokenHash: string,
        userId: string,
        email: string,
        now: Date
    ) => Effect.Effect<
        AcceptOutcome,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly decline: (
        tokenHash: string,
        email: string,
        now: Date
    ) => Effect.Effect<
        'declined' | 'not_pending' | 'email_mismatch',
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly revoke: (
        organizationId: string,
        invitationId: string,
        now: Date
    ) => Effect.Effect<
        'revoked' | 'missing' | 'inactive',
        OrganizationRepositoryFailure,
        DatabasePort
    >
    /** One invitation scoped to its organization, with its inviter's email. */
    readonly findById: (
        organizationId: string,
        invitationId: string,
        now: Date
    ) => Effect.Effect<
        OrganizationInvitationRow | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    /**
     * Rotate the token hash and expiry for a pending or expired invitation.
     * Returns the updated row, or null when it is already spent or was never
     * pending (a racing accept/revoke loses cleanly).
     */
    readonly resend: (input: {
        readonly organizationId: string
        readonly invitationId: string
        readonly tokenHash: string
        readonly expiresAt: Date
        readonly now: Date
    }) => Effect.Effect<
        OrganizationInvitationRow | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
}

function attempt<T>(
    operation: (signal: AbortSignal) => Promise<T>
): Effect.Effect<T, OrganizationRepositoryFailure> {
    return fromAbortable(
        operation,
        (cause) => new OrganizationRepositoryFailure({ cause })
    )
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const record = cause as Record<string, unknown>
    const code = record.code
    const message = record.message
    return (
        code === '23505' ||
        code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        (typeof message === 'string' &&
            message.includes('UNIQUE constraint failed'))
    )
}

/** `expired` is derived from the clock; the other four are stored transitions. */
export function deriveInvitationStatus(
    status: OrganizationInvitationStatus,
    expiresAt: Date,
    now: Date
): OrganizationInvitationStatus {
    return status === 'pending' && expiresAt.getTime() <= now.getTime()
        ? 'expired'
        : status
}

/** Sentinel used to roll a transaction back when a racing insert finds the membership exists. */
class AlreadyMemberSignal extends Error {}

function toRow(
    row: typeof organizationInvitation.$inferSelect,
    invitedByEmail: string | null,
    now: Date
): OrganizationInvitationRow {
    const status = row.status as OrganizationInvitationStatus
    return {
        id: row.id,
        organizationId: row.organizationId,
        email: row.email,
        role: row.role as OrganizationRole,
        status: deriveInvitationStatus(status, row.expiresAt, now),
        expiresAt: row.expiresAt,
        invitedByEmail,
        createdAt: row.createdAt,
    }
}

export class OrganizationInvitationRepository extends Context.Service<
    OrganizationInvitationRepository,
    OrganizationInvitationRepositoryShape
>()('identity/OrganizationInvitationRepository') {
    static readonly live = class OrganizationInvitationRepositoryImpl implements OrganizationInvitationRepositoryShape {
        insert(
            input: Parameters<
                OrganizationInvitationRepositoryShape['insert']
            >[0]
        ): ReturnType<OrganizationInvitationRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    try {
                        const rows = await db
                            .insert(organizationInvitation)
                            .values({
                                id: randomUUID(),
                                organizationId: input.organizationId,
                                email: input.email,
                                role: input.role,
                                status: 'pending',
                                tokenHash: input.tokenHash,
                                inviterId: input.inviterId,
                                expiresAt: input.expiresAt,
                            })
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'insert into organization_invitation returned no row'
                            )
                        }
                        return toRow(row, null, new Date())
                    } catch (cause) {
                        if (isUniqueViolation(cause)) return null
                        throw cause
                    }
                })
            })
        }

        list(
            organizationId: string,
            now: Date
        ): ReturnType<OrganizationInvitationRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            invitation: organizationInvitation,
                            inviterEmail: user.email,
                        })
                        .from(organizationInvitation)
                        .leftJoin(
                            user,
                            eq(user.id, organizationInvitation.inviterId)
                        )
                        .where(
                            eq(
                                organizationInvitation.organizationId,
                                organizationId
                            )
                        )
                        .orderBy(desc(organizationInvitation.createdAt))
                    return rows.map((row) =>
                        toRow(row.invitation, row.inviterEmail ?? null, now)
                    )
                })
            })
        }

        pendingExists(
            organizationId: string,
            email: string,
            now: Date
        ): ReturnType<OrganizationInvitationRepositoryShape['pendingExists']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ id: organizationInvitation.id })
                        .from(organizationInvitation)
                        .where(
                            and(
                                eq(
                                    organizationInvitation.organizationId,
                                    organizationId
                                ),
                                eq(organizationInvitation.email, email),
                                eq(organizationInvitation.status, 'pending'),
                                gt(organizationInvitation.expiresAt, now)
                            )
                        )
                        .limit(1)
                    return rows.length > 0
                })
            })
        }

        previewByToken(
            tokenHash: string,
            now: Date
        ): ReturnType<OrganizationInvitationRepositoryShape['previewByToken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            invitation: organizationInvitation,
                            organizationName: organization.name,
                            organizationSlug: organization.slug,
                        })
                        .from(organizationInvitation)
                        .innerJoin(
                            organization,
                            eq(
                                organization.id,
                                organizationInvitation.organizationId
                            )
                        )
                        .where(eq(organizationInvitation.tokenHash, tokenHash))
                        .limit(1)
                    const found = rows[0]
                    if (found === undefined) return null
                    const status = found.invitation
                        .status as OrganizationInvitationStatus
                    return {
                        organizationId: found.invitation.organizationId,
                        organizationName: found.organizationName,
                        organizationSlug: found.organizationSlug,
                        email: found.invitation.email,
                        role: found.invitation.role as OrganizationRole,
                        status: deriveInvitationStatus(
                            status,
                            found.invitation.expiresAt,
                            now
                        ),
                        expiresAt: found.invitation.expiresAt,
                    }
                })
            })
        }

        accept(
            tokenHash: string,
            userId: string,
            email: string,
            now: Date
        ): ReturnType<OrganizationInvitationRepositoryShape['accept']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    try {
                        return await db.transaction(async (tx) => {
                            const pending = await tx
                                .select()
                                .from(organizationInvitation)
                                .where(
                                    and(
                                        eq(
                                            organizationInvitation.tokenHash,
                                            tokenHash
                                        ),
                                        eq(
                                            organizationInvitation.status,
                                            'pending'
                                        ),
                                        gt(
                                            organizationInvitation.expiresAt,
                                            now
                                        )
                                    )
                                )
                                .limit(1)
                            const invitation = pending[0]
                            if (invitation === undefined) {
                                return { kind: 'not_pending' as const }
                            }
                            if (
                                invitation.email.toLowerCase() !==
                                email.toLowerCase()
                            ) {
                                return { kind: 'email_mismatch' as const }
                            }

                            const existing = await tx
                                .select({
                                    id: organizationMember.id,
                                })
                                .from(organizationMember)
                                .where(
                                    and(
                                        eq(
                                            organizationMember.organizationId,
                                            invitation.organizationId
                                        ),
                                        eq(organizationMember.userId, userId)
                                    )
                                )
                                .limit(1)
                            if (existing.length > 0) {
                                return { kind: 'already_member' as const }
                            }

                            const claimed = await tx
                                .update(organizationInvitation)
                                .set({
                                    status: 'accepted',
                                    acceptedBy: userId,
                                    acceptedAt: now,
                                    updatedAt: now,
                                })
                                .where(
                                    and(
                                        eq(
                                            organizationInvitation.tokenHash,
                                            tokenHash
                                        ),
                                        eq(
                                            organizationInvitation.status,
                                            'pending'
                                        ),
                                        gt(
                                            organizationInvitation.expiresAt,
                                            now
                                        )
                                    )
                                )
                                .returning()
                            const spent = claimed[0]
                            if (spent === undefined) {
                                return { kind: 'not_pending' as const }
                            }

                            const membership = await tx
                                .insert(organizationMember)
                                .values({
                                    id: randomUUID(),
                                    organizationId: spent.organizationId,
                                    userId,
                                    role: spent.role as OrganizationRole,
                                })
                                .onConflictDoNothing()
                                .returning({ id: organizationMember.id })
                            if (membership.length === 0) {
                                // Lost a race: another writer added the membership.
                                // Throwing rolls the invitation claim back.
                                throw new AlreadyMemberSignal()
                            }

                            return {
                                kind: 'accepted' as const,
                                accepted: {
                                    organizationId: spent.organizationId,
                                    email: spent.email,
                                    role: spent.role as OrganizationRole,
                                },
                            }
                        })
                    } catch (cause) {
                        if (cause instanceof AlreadyMemberSignal) {
                            return { kind: 'already_member' as const }
                        }
                        throw cause
                    }
                })
            })
        }

        decline(
            tokenHash: string,
            email: string,
            now: Date
        ): ReturnType<OrganizationInvitationRepositoryShape['decline']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const pending = await db
                        .select({ email: organizationInvitation.email })
                        .from(organizationInvitation)
                        .where(
                            and(
                                eq(organizationInvitation.tokenHash, tokenHash),
                                eq(organizationInvitation.status, 'pending'),
                                gt(organizationInvitation.expiresAt, now)
                            )
                        )
                        .limit(1)
                    const found = pending[0]
                    if (found === undefined) {
                        return 'not_pending' as const
                    }
                    if (found.email.toLowerCase() !== email.toLowerCase()) {
                        return 'email_mismatch' as const
                    }
                    const rows = await db
                        .update(organizationInvitation)
                        .set({
                            status: 'declined',
                            declinedAt: now,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(organizationInvitation.tokenHash, tokenHash),
                                eq(organizationInvitation.status, 'pending'),
                                gt(organizationInvitation.expiresAt, now)
                            )
                        )
                        .returning({
                            id: organizationInvitation.id,
                        })
                    return rows.length > 0
                        ? ('declined' as const)
                        : ('not_pending' as const)
                })
            })
        }

        revoke(
            organizationId: string,
            invitationId: string,
            now: Date
        ): ReturnType<OrganizationInvitationRepositoryShape['revoke']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .update(organizationInvitation)
                        .set({
                            status: 'revoked',
                            revokedAt: now,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(
                                    organizationInvitation.organizationId,
                                    organizationId
                                ),
                                eq(organizationInvitation.id, invitationId),
                                eq(organizationInvitation.status, 'pending'),
                                gt(organizationInvitation.expiresAt, now)
                            )
                        )
                        .returning({ id: organizationInvitation.id })
                    if (rows.length > 0) return 'revoked' as const

                    const existing = await db
                        .select({ id: organizationInvitation.id })
                        .from(organizationInvitation)
                        .where(
                            and(
                                eq(
                                    organizationInvitation.organizationId,
                                    organizationId
                                ),
                                eq(organizationInvitation.id, invitationId)
                            )
                        )
                        .limit(1)
                    if (existing.length === 0) return 'missing' as const

                    // A pending row whose deadline passed reads as expired, not revocable.
                    const pending = await db
                        .select({ id: organizationInvitation.id })
                        .from(organizationInvitation)
                        .where(
                            and(
                                eq(
                                    organizationInvitation.organizationId,
                                    organizationId
                                ),
                                eq(organizationInvitation.id, invitationId),
                                eq(organizationInvitation.status, 'pending'),
                                lte(organizationInvitation.expiresAt, now)
                            )
                        )
                        .limit(1)
                    return pending.length > 0
                        ? ('missing' as const)
                        : ('inactive' as const)
                })
            })
        }

        findById(
            organizationId: string,
            invitationId: string,
            now: Date
        ): ReturnType<OrganizationInvitationRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            invitation: organizationInvitation,
                            inviterEmail: user.email,
                        })
                        .from(organizationInvitation)
                        .leftJoin(
                            user,
                            eq(user.id, organizationInvitation.inviterId)
                        )
                        .where(
                            and(
                                eq(
                                    organizationInvitation.organizationId,
                                    organizationId
                                ),
                                eq(organizationInvitation.id, invitationId)
                            )
                        )
                        .limit(1)
                    const found = rows[0]
                    return found === undefined
                        ? null
                        : toRow(
                              found.invitation,
                              found.inviterEmail ?? null,
                              now
                          )
                })
            })
        }

        resend(
            input: Parameters<
                OrganizationInvitationRepositoryShape['resend']
            >[0]
        ): ReturnType<OrganizationInvitationRepositoryShape['resend']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .update(organizationInvitation)
                        .set({
                            tokenHash: input.tokenHash,
                            expiresAt: input.expiresAt,
                            status: 'pending',
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    organizationInvitation.organizationId,
                                    input.organizationId
                                ),
                                eq(
                                    organizationInvitation.id,
                                    input.invitationId
                                ),
                                inArray(organizationInvitation.status, [
                                    'pending',
                                    'expired',
                                ])
                            )
                        )
                        .returning()
                    const updated = rows[0]
                    return updated === undefined
                        ? null
                        : toRow(updated, null, input.now)
                })
            })
        }
    }
}
