import { createHash, randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { isPlatformAdministrator } from '@deployer/auth/authz'
import type {
    OrganizationInvitationStatus,
    OrganizationRole,
} from '@deployer/identity-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    actorFromCurrent,
    type Actor,
} from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'
import { AttemptThrottle } from '@identity/modules/role/invitations/identity-attempt-throttle.service'

import {
    OrganizationConflict,
    OrganizationForbidden,
    OrganizationInvitationInvalid,
    OrganizationInvitationNotFound,
    OrganizationInvitationRateLimited,
    type OrganizationFailure,
} from '../organization.errors'
import {
    assertAtLeast,
    canChangeRole,
    type OrganizationRole as LadderRole,
} from '../organization.rules'
import {
    OrganizationInvitationRepository,
    type OrganizationInvitationPreviewRow,
    type OrganizationInvitationRow,
} from '../repositories/organization-invitation.repository'
import { OrganizationRepository } from '../repositories/organization.repository'

import { OrganizationEmailService } from './organization-email.service'

/** Seven days: long enough for a person to check mail after a weekend. */
export const ORGANIZATION_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** The raw token never reaches the table; the row holds this digest. */
export function hashOrganizationInvitationToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** A new token: 32 random bytes, URL-safe, so it can live in a link. */
export function mintOrganizationInvitationToken(): string {
    return randomBytes(32).toString('base64url')
}

export type IssuedOrganizationInvitation = {
    readonly invitation: OrganizationInvitationRow
    readonly token: string
    readonly emailDelivered: boolean
    readonly emailReason: string | null
}

export type OrganizationInvitationServiceShape = {
    readonly create: (
        organizationId: string,
        input: {
            readonly email: string
            readonly role: OrganizationRole
        }
    ) => Effect.Effect<
        IssuedOrganizationInvitation,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationInvitationRepository
        | AuditService
        | OrganizationEmailService
    >
    readonly list: (
        organizationId: string,
        status: OrganizationInvitationStatus | undefined
    ) => Effect.Effect<
        OrganizationInvitationRow[],
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationInvitationRepository
    >
    readonly revoke: (
        organizationId: string,
        invitationId: string
    ) => Effect.Effect<
        void,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationInvitationRepository
        | AuditService
    >
    readonly resend: (
        organizationId: string,
        invitationId: string
    ) => Effect.Effect<
        IssuedOrganizationInvitation,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationInvitationRepository
        | AuditService
        | AttemptThrottle
        | OrganizationEmailService
    >
    readonly preview: (
        token: string
    ) => Effect.Effect<
        OrganizationInvitationPreviewRow,
        OrganizationFailure,
        DatabasePort | OrganizationInvitationRepository
    >
    readonly accept: (
        token: string
    ) => Effect.Effect<
        { readonly organizationId: string; readonly role: OrganizationRole },
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationInvitationRepository
        | AuditService
    >
    readonly decline: (
        token: string
    ) => Effect.Effect<
        void,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationInvitationRepository
        | AuditService
    >
}

type InvitationScope = {
    readonly actor: Actor
    readonly role: LadderRole
}

/**
 * The organization invitation ledger.
 *
 * Distinct from the platform invitation: the invitee already has an account, the
 * token grants membership of ONE tenant, and the invoke is authenticated at both
 * ends. The token is hashed, single-use and expiring; accept/decline are
 * conditional updates so a replay loses in the database, not in application code.
 */
export class OrganizationInvitationService extends Context.Service<
    OrganizationInvitationService,
    OrganizationInvitationServiceShape
>()('identity/OrganizationInvitationService') {
    static readonly live = class OrganizationInvitationServiceImpl implements OrganizationInvitationServiceShape {
        private memberScope(
            organizationId: string
        ): Effect.Effect<
            InvitationScope,
            OrganizationFailure,
            Ambient | DatabasePort | OrganizationRepository
        > {
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const repository = yield* OrganizationRepository
                const membership = yield* repository.membershipOf(
                    organizationId,
                    actor.userId
                )
                if (membership === null) {
                    if (!isPlatformAdministrator(actor.role)) {
                        return yield* new OrganizationForbidden({
                            reason: 'you must be a member of this organization',
                        })
                    }
                    return { actor, role: 'owner' }
                }
                return {
                    actor,
                    role: isPlatformAdministrator(actor.role)
                        ? 'owner'
                        : membership.role,
                }
            })
        }

        private adminScope(
            organizationId: string
        ): Effect.Effect<
            InvitationScope,
            OrganizationFailure,
            Ambient | DatabasePort | OrganizationRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.memberScope(organizationId)
                const refusal = assertAtLeast(scope.role, 'admin')
                if (refusal !== null) return yield* refusal
                return scope
            })
        }

        create(
            organizationId: string,
            input: Parameters<OrganizationInvitationServiceShape['create']>[1]
        ): ReturnType<OrganizationInvitationServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.adminScope(organizationId)
                if (!canChangeRole(scope.role, input.role)) {
                    return yield* new OrganizationForbidden({
                        reason:
                            input.role === 'owner'
                                ? 'ownership moves only through transferOwnership'
                                : `a ${scope.role} may not invite a ${input.role}`,
                    })
                }

                const repository = yield* OrganizationRepository
                const invitations = yield* OrganizationInvitationRepository
                const email = input.email.trim().toLowerCase()

                const member = yield* repository.memberByEmail(
                    organizationId,
                    email
                )
                if (member !== null) {
                    return yield* new OrganizationConflict({
                        reason: 'that email already belongs to a member of this organization',
                    })
                }
                const now = new Date()
                if (
                    yield* invitations.pendingExists(organizationId, email, now)
                ) {
                    return yield* new OrganizationConflict({
                        reason: 'that email already has a pending invitation',
                    })
                }

                const token = mintOrganizationInvitationToken()
                const invitation = yield* invitations.insert({
                    organizationId,
                    email,
                    role: input.role,
                    tokenHash: hashOrganizationInvitationToken(token),
                    inviterId: scope.actor.userId,
                    expiresAt: new Date(
                        now.getTime() + ORGANIZATION_INVITATION_TTL_MS
                    ),
                })
                if (invitation === null) {
                    return yield* new OrganizationConflict({
                        reason: 'that email already has a pending invitation',
                    })
                }

                const inviter = yield* repository.userAccount(
                    scope.actor.userId
                )
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-invitation-created',
                    actorId: scope.actor.userId,
                    targetId: invitation.id,
                    detail: {
                        organizationId,
                        email,
                        role: input.role,
                    },
                })

                const mailer = yield* OrganizationEmailService
                const organization = yield* repository.findById(organizationId)
                const emailed = yield* mailer.queueOrganizationInvitation({
                    invitationId: invitation.id,
                    organizationName: organization?.name ?? 'your organization',
                    email,
                    role: input.role,
                    invitedBy: inviter?.email ?? null,
                    expiresAt: invitation.expiresAt,
                    token,
                })

                return {
                    invitation: {
                        ...invitation,
                        invitedByEmail: inviter?.email ?? null,
                    },
                    token,
                    emailDelivered: emailed.delivered,
                    emailReason: emailed.reason,
                }
            })
        }

        list(
            organizationId: string,
            status: OrganizationInvitationStatus | undefined
        ): ReturnType<OrganizationInvitationServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.memberScope(organizationId)
                const invitations = yield* OrganizationInvitationRepository
                const rows = yield* invitations.list(organizationId, new Date())
                return status === undefined
                    ? rows
                    : rows.filter((row) => row.status === status)
            })
        }

        revoke(
            organizationId: string,
            invitationId: string
        ): ReturnType<OrganizationInvitationServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.adminScope(organizationId)
                const invitations = yield* OrganizationInvitationRepository
                const outcome = yield* invitations.revoke(
                    organizationId,
                    invitationId,
                    new Date()
                )
                if (outcome === 'missing') {
                    return yield* new OrganizationInvitationNotFound({
                        id: invitationId,
                    })
                }
                if (outcome === 'inactive') {
                    return yield* new OrganizationInvitationInvalid({
                        reason: 'that invitation is accepted, declined, revoked or expired',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-invitation-revoked',
                    actorId: scope.actor.userId,
                    targetId: invitationId,
                    detail: { organizationId },
                })
            })
        }

        resend(
            organizationId: string,
            invitationId: string
        ): ReturnType<OrganizationInvitationServiceShape['resend']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.adminScope(organizationId)
                const repository = yield* OrganizationRepository
                const invitations = yield* OrganizationInvitationRepository
                const now = new Date()
                const existing = yield* invitations.findById(
                    organizationId,
                    invitationId,
                    now
                )
                if (existing === null) {
                    return yield* new OrganizationInvitationNotFound({
                        id: invitationId,
                    })
                }
                if (
                    existing.status !== 'pending' &&
                    existing.status !== 'expired'
                ) {
                    return yield* new OrganizationInvitationInvalid({
                        reason: 'that invitation is accepted, declined or revoked',
                    })
                }
                if (!canChangeRole(scope.role, existing.role)) {
                    return yield* new OrganizationForbidden({
                        reason: `a ${scope.role} may not resend a ${existing.role} invitation`,
                    })
                }

                const throttle = yield* AttemptThrottle
                const cooldown = yield* throttle.consume({
                    key: `organization-invitation-resend:${organizationId}:${invitationId}:cooldown`,
                    limit: 1,
                    windowMs: 60_000,
                    now,
                })
                if (!cooldown.allowed) {
                    return yield* new OrganizationInvitationRateLimited({
                        retryAfterSeconds: cooldown.retryAfterSeconds,
                        reason: `wait ${String(cooldown.retryAfterSeconds)} seconds before resending this invitation`,
                    })
                }
                const perInvitation = yield* throttle.consume({
                    key: `organization-invitation-resend:${organizationId}:${invitationId}:hour`,
                    limit: 5,
                    windowMs: 60 * 60_000,
                    now,
                })
                if (!perInvitation.allowed) {
                    return yield* new OrganizationInvitationRateLimited({
                        retryAfterSeconds: perInvitation.retryAfterSeconds,
                        reason: `this invitation has been resent too often; retry in ${String(perInvitation.retryAfterSeconds)} seconds`,
                    })
                }
                const perInviter = yield* throttle.consume({
                    key: `organization-invitation-resend:actor:${scope.actor.userId}:hour`,
                    limit: 10,
                    windowMs: 60 * 60_000,
                    now,
                })
                if (!perInviter.allowed) {
                    return yield* new OrganizationInvitationRateLimited({
                        retryAfterSeconds: perInviter.retryAfterSeconds,
                        reason: `too many invitation resends from this account; retry in ${String(perInviter.retryAfterSeconds)} seconds`,
                    })
                }

                const token = mintOrganizationInvitationToken()
                const expiresAt = new Date(
                    now.getTime() + ORGANIZATION_INVITATION_TTL_MS
                )
                const rotated = yield* invitations.resend({
                    organizationId,
                    invitationId,
                    tokenHash: hashOrganizationInvitationToken(token),
                    expiresAt,
                    now,
                })
                if (rotated === null) {
                    return yield* new OrganizationInvitationInvalid({
                        reason: 'that invitation is already accepted, declined or revoked',
                    })
                }
                const invitation: OrganizationInvitationRow = {
                    ...rotated,
                    invitedByEmail: existing.invitedByEmail,
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-invitation-created',
                    actorId: scope.actor.userId,
                    targetId: invitationId,
                    detail: {
                        organizationId,
                        email: invitation.email,
                        role: invitation.role,
                        resend: true,
                    },
                })

                const mailer = yield* OrganizationEmailService
                const organization = yield* repository.findById(organizationId)
                const emailed = yield* mailer.queueOrganizationInvitation({
                    invitationId,
                    organizationName: organization?.name ?? 'your organization',
                    email: invitation.email,
                    role: invitation.role,
                    invitedBy: existing.invitedByEmail,
                    expiresAt,
                    token,
                    refresh: true,
                })

                return {
                    invitation,
                    token,
                    emailDelivered: emailed.delivered,
                    emailReason: emailed.reason,
                }
            })
        }

        preview(
            token: string
        ): ReturnType<OrganizationInvitationServiceShape['preview']> {
            return Effect.gen(function* () {
                const invitations = yield* OrganizationInvitationRepository
                const row = yield* invitations.previewByToken(
                    hashOrganizationInvitationToken(token),
                    new Date()
                )
                if (row === null) {
                    return yield* new OrganizationInvitationInvalid({
                        reason: 'this invitation link is not valid',
                    })
                }
                return row
            })
        }

        accept(
            token: string
        ): ReturnType<OrganizationInvitationServiceShape['accept']> {
            return Effect.gen(function* () {
                const current = yield* CurrentActor
                if (current.kind !== 'user') {
                    return yield* new OrganizationForbidden({
                        reason: 'accepting an invitation needs a user session',
                    })
                }
                const repository = yield* OrganizationRepository
                const account = yield* repository.userAccount(current.id)
                if (account === null) {
                    return yield* new OrganizationForbidden({
                        reason: 'this account no longer exists',
                    })
                }

                const invitations = yield* OrganizationInvitationRepository
                const outcome = yield* invitations.accept(
                    hashOrganizationInvitationToken(token),
                    current.id,
                    account.email,
                    new Date()
                )
                if (outcome.kind === 'not_pending') {
                    return yield* new OrganizationInvitationInvalid({
                        reason: 'this invitation is invalid, expired or already used',
                    })
                }
                if (outcome.kind === 'email_mismatch') {
                    return yield* new OrganizationForbidden({
                        reason: 'this invitation was issued to a different email address',
                    })
                }
                if (outcome.kind === 'already_member') {
                    return yield* new OrganizationConflict({
                        reason: 'you are already a member of this organization',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-invitation-accepted',
                    actorId: current.id,
                    targetId: current.id,
                    detail: {
                        organizationId: outcome.accepted.organizationId,
                        role: outcome.accepted.role,
                    },
                })
                return {
                    organizationId: outcome.accepted.organizationId,
                    role: outcome.accepted.role,
                }
            })
        }

        decline(
            token: string
        ): ReturnType<OrganizationInvitationServiceShape['decline']> {
            return Effect.gen(function* () {
                const current = yield* CurrentActor
                if (current.kind !== 'user') {
                    return yield* new OrganizationForbidden({
                        reason: 'declining an invitation needs a user session',
                    })
                }
                const repository = yield* OrganizationRepository
                const account = yield* repository.userAccount(current.id)
                if (account === null) {
                    return yield* new OrganizationForbidden({
                        reason: 'this account no longer exists',
                    })
                }

                const invitations = yield* OrganizationInvitationRepository
                const outcome = yield* invitations.decline(
                    hashOrganizationInvitationToken(token),
                    account.email,
                    new Date()
                )
                if (outcome === 'not_pending') {
                    return yield* new OrganizationInvitationInvalid({
                        reason: 'this invitation is invalid, expired or already used',
                    })
                }
                if (outcome === 'email_mismatch') {
                    return yield* new OrganizationForbidden({
                        reason: 'this invitation was issued to a different email address',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-invitation-declined',
                    actorId: current.id,
                    targetId: current.id,
                })
            })
        }
    }
}
