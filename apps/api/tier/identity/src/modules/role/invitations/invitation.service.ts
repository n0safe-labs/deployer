import { createHash, randomBytes } from 'node:crypto'

import { hashPassword } from 'better-auth/crypto'
import { Context, Effect, Option } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { platformRoleRank, refuseRoleGrant } from '@deployer/auth/authz'
import { assertGrantable } from '@deployer/auth/permissions'
import { INVITATION_TTL_HOURS } from '@deployer/identity-contracts'
import {
    permissionsOfRole,
    roleHasPermission,
} from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { EmailOutboxService } from './email/email-outbox.service'
import { AttemptThrottle } from './identity-attempt-throttle.service'
import {
    InvitationAlreadyPending,
    InvitationForbidden,
    InvitationInvalid,
    InvitationNotFound,
    InvitationRateLimited,
    type InvitationFailure,
} from './invitation.errors'
import {
    InvitationRepository,
    type AcceptedInvitation,
    type InvitationPreviewRow,
    type InvitationRow,
    type InvitationStatus,
} from './invitation.repository'

/** What `create` answers: the row plus the token, which is shown exactly once. */
export type IssuedInvitation = {
    readonly invitation: InvitationRow
    readonly token: string
    /** True when SMTP accepted the invitation message during this request. */
    readonly emailDelivered: boolean
    /** Why it was not mailed (`smtp_not_configured`, `APP_URL not set`, …), or null. */
    readonly emailReason: string | null
}

/** How long an invitation lives (`AUTH-065`), from the contract so the API and the doc cannot drift. */
export const INVITATION_TTL_MS = INVITATION_TTL_HOURS * 60 * 60 * 1000

/** The raw token is never stored: the table holds this digest. */
export function hashInvitationToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** A new token: 32 random bytes, URL-safe, so it can live in a link. */
export function mintInvitationToken(): string {
    return randomBytes(32).toString('base64url')
}

export type InvitationServiceShape = {
    readonly create: (input: {
        readonly email: string
        readonly role: string
    }) => Effect.Effect<
        IssuedInvitation,
        InvitationFailure,
        | Ambient
        | DatabasePort
        | InvitationRepository
        | RoleService
        | StepUpService
        | AuditService
        | EmailOutboxService
    >
    readonly list: (
        status: InvitationStatus | undefined
    ) => Effect.Effect<
        InvitationRow[],
        InvitationFailure,
        Ambient | DatabasePort | InvitationRepository
    >
    readonly revoke: (
        id: string
    ) => Effect.Effect<
        void,
        InvitationFailure,
        Ambient | DatabasePort | InvitationRepository | AuditService
    >
    /** Rotate the link of a pending or expired invitation and re-deliver it. */
    readonly resend: (
        id: string
    ) => Effect.Effect<
        IssuedInvitation,
        InvitationFailure,
        | Ambient
        | DatabasePort
        | InvitationRepository
        | RoleService
        | StepUpService
        | AuditService
        | EmailOutboxService
        | AttemptThrottle
    >
    readonly preview: (
        token: string
    ) => Effect.Effect<
        InvitationPreviewRow,
        InvitationFailure,
        DatabasePort | InvitationRepository
    >
    readonly accept: (input: {
        readonly token: string
        readonly name: string
        readonly password: string
    }) => Effect.Effect<
        AcceptedInvitation,
        InvitationFailure,
        Ambient | DatabasePort | InvitationRepository | AuditService
    >
}

/**
 * `superAdmin` is NEVER inviteable, and nobody hands out a role at or above their own.
 *
 * The first rule is the one that matters: `refuseRoleGrant` lets an owner mint another owner, which is right for a
 * deliberate grant and wrong for a link that can be forwarded.
 */
export function assertRoleInvitable(
    actorRole: string,
    invitedRole: string
): InvitationForbidden | null {
    if (invitedRole === 'superAdmin') {
        return new InvitationForbidden({
            reason: 'the superAdmin role is never inviteable',
        })
    }
    const refusal = refuseRoleGrant({
        actorRole,
        grantedRole: invitedRole,
    })
    return refusal === null
        ? null
        : new InvitationForbidden({ reason: refusal.message })
}

/**
 * The invitation ledger (`AUTH-065`).
 *
 * The repository is a constructor argument, not something the methods yield: the module wires it with a factory that
 * only does `new InvitationService.live(repository)`.
 */
export class InvitationService extends Context.Service<
    InvitationService,
    InvitationServiceShape
>()('identity/InvitationService') {
    static readonly live = class InvitationServiceImpl implements InvitationServiceShape {
        private readonly repository: InvitationRepository['Service']
        private readonly mailer: EmailOutboxService['Service']

        constructor(
            repository: InvitationRepository['Service'],
            mailer: EmailOutboxService['Service']
        ) {
            this.repository = repository
            this.mailer = mailer
        }

        create(
            input: Parameters<InvitationServiceShape['create']>[0]
        ): ReturnType<InvitationServiceShape['create']> {
            const repository = this.repository
            const mailer = this.mailer
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'user:create')) {
                    return yield* new InvitationForbidden({
                        reason: 'actor lacks user:create',
                    })
                }

                const refusal = assertRoleInvitable(actor.role, input.role)
                if (refusal !== null) return yield* refusal

                const roles = yield* RoleService
                const target = yield* roles.platformRole(input.role)
                if (target === null) {
                    return yield* new InvitationInvalid({
                        reason: `"${input.role}" is not a platform role`,
                    })
                }
                // An invitation is a grant (`SEC-054`): it may not hand out a custom role whose
                // permissions the inviter does not hold, even when the rank comparison passes.
                const grantRefusal = assertGrantable({
                    grantor: {
                        permissions: permissionsOfRole(actor.role),
                        rank: platformRoleRank(actor.role),
                        role: actor.role,
                    },
                    request: {
                        effect: 'allow',
                        target: { kind: 'role', role: input.role },
                        permissions: target.permissions,
                        scope: { kind: 'platform' },
                        rank: target.rank,
                        source: 'invite',
                    },
                })
                if (grantRefusal !== null) {
                    return yield* new InvitationForbidden({
                        reason: grantRefusal.message,
                    })
                }

                // An invitation for a privileged role is a grant, so it costs a fresh passkey proof — the same price as
                // minting that account through `user.create`.
                if (input.role !== 'user') {
                    const stepUp = yield* StepUpService
                    yield* stepUp.assertCritical().pipe(
                        Effect.mapError(
                            () =>
                                new InvitationForbidden({
                                    reason: 'step-up required: verify with a passkey and retry',
                                })
                        )
                    )
                }

                const email = input.email.trim().toLowerCase()
                if (yield* repository.emailTaken(email)) {
                    return yield* new InvitationInvalid({
                        reason: 'that email already belongs to an account',
                    })
                }
                if (yield* repository.pendingForEmail(email)) {
                    return yield* new InvitationAlreadyPending({ email })
                }

                const token = mintInvitationToken()
                const invitation = yield* repository.insert({
                    tokenHash: hashInvitationToken(token),
                    email,
                    role: input.role,
                    createdBy: actor.userId,
                    expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'invite-created',
                    actorId: actor.userId,
                    targetId: invitation.id,
                    detail: { email, role: input.role },
                })

                // Delivery is best-effort: the token is still returned, so a deployment without SMTP (or with a transient
                // failure) falls back to the copy-link flow instead of failing the invitation.
                const emailed = yield* mailer
                    .queueInvitation({
                        invitationId: invitation.id,
                        email,
                        role: input.role,
                        invitedBy: actor.userId,
                        expiresAt: invitation.expiresAt,
                        token,
                    })
                    .pipe(
                        Effect.catchCause(() =>
                            Effect.succeed({
                                outboxId: null,
                                delivered: false,
                                reason: 'the email outbox is unavailable; share the link instead',
                            })
                        )
                    )

                return {
                    invitation: {
                        ...invitation,
                        emailDelivered: emailed.delivered,
                    },
                    token,
                    emailDelivered: emailed.delivered,
                    emailReason: emailed.reason,
                }
            })
        }

        list(
            status: InvitationStatus | undefined
        ): ReturnType<InvitationServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'user:list')) {
                    return yield* new InvitationForbidden({
                        reason: 'actor lacks user:list',
                    })
                }
                return yield* repository.list(status)
            })
        }

        revoke(id: string): ReturnType<InvitationServiceShape['revoke']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'user:create')) {
                    return yield* new InvitationForbidden({
                        reason: 'actor lacks user:create',
                    })
                }

                const outcome = yield* repository.revoke(id, new Date())
                if (outcome === 'missing')
                    return yield* new InvitationNotFound({ id })
                if (outcome === 'inactive') {
                    return yield* new InvitationInvalid({
                        reason: 'that invitation was already used, revoked or expired',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'invite-revoked',
                    actorId: actor.userId,
                    targetId: id,
                })
            })
        }

        resend(id: string): ReturnType<InvitationServiceShape['resend']> {
            const repository = this.repository
            const mailer = this.mailer
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'user:create')) {
                    return yield* new InvitationForbidden({
                        reason: 'actor lacks user:create',
                    })
                }

                const now = new Date()
                const existing = yield* repository.findById(id, now)
                if (existing === null) {
                    return yield* new InvitationNotFound({ id })
                }
                if (existing.status === 'used') {
                    return yield* new InvitationInvalid({
                        reason: 'that invitation was already accepted',
                    })
                }
                if (existing.status === 'revoked') {
                    return yield* new InvitationInvalid({
                        reason: 'that invitation was revoked',
                    })
                }
                const refusal = assertRoleInvitable(actor.role, existing.role)
                if (refusal !== null) return yield* refusal
                const roles = yield* RoleService
                if (!(yield* roles.isKnownPlatformRole(existing.role))) {
                    return yield* new InvitationInvalid({
                        reason: `"${existing.role}" is not a platform role`,
                    })
                }

                const throttle = yield* AttemptThrottle
                const cooldown = yield* throttle.consume({
                    key: `invitation-resend:${id}:cooldown`,
                    limit: 1,
                    windowMs: 60_000,
                    now,
                })
                if (!cooldown.allowed) {
                    return yield* new InvitationRateLimited({
                        retryAfterSeconds: cooldown.retryAfterSeconds,
                        reason: `wait ${String(cooldown.retryAfterSeconds)} seconds before resending this invitation`,
                    })
                }
                const perInvitation = yield* throttle.consume({
                    key: `invitation-resend:${id}:hour`,
                    limit: 5,
                    windowMs: 60 * 60_000,
                    now,
                })
                if (!perInvitation.allowed) {
                    return yield* new InvitationRateLimited({
                        retryAfterSeconds: perInvitation.retryAfterSeconds,
                        reason: `this invitation has been resent too often; retry in ${String(perInvitation.retryAfterSeconds)} seconds`,
                    })
                }
                const perInviter = yield* throttle.consume({
                    key: `invitation-resend:actor:${actor.userId}:hour`,
                    limit: 10,
                    windowMs: 60 * 60_000,
                    now,
                })
                if (!perInviter.allowed) {
                    return yield* new InvitationRateLimited({
                        retryAfterSeconds: perInviter.retryAfterSeconds,
                        reason: `too many invitation resends from this account; retry in ${String(perInviter.retryAfterSeconds)} seconds`,
                    })
                }

                const token = mintInvitationToken()
                const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
                const rotated = yield* repository.resend({
                    id,
                    tokenHash: hashInvitationToken(token),
                    expiresAt,
                    now,
                })
                if (rotated === null) {
                    return yield* new InvitationInvalid({
                        reason: 'that invitation was already used or revoked',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'invite-created',
                    actorId: actor.userId,
                    targetId: id,
                    detail: {
                        email: rotated.email,
                        role: rotated.role,
                        resend: true,
                    },
                })

                const emailed = yield* mailer
                    .queueInvitation({
                        invitationId: id,
                        email: rotated.email,
                        role: rotated.role,
                        invitedBy: existing.invitedBy ?? actor.userId,
                        expiresAt,
                        token,
                        refresh: true,
                    })
                    .pipe(
                        Effect.catchCause(() =>
                            Effect.succeed({
                                outboxId: null,
                                delivered: false,
                                reason: 'the email outbox is unavailable; share the link instead',
                            })
                        )
                    )

                return {
                    invitation: {
                        ...rotated,
                        invitedBy: existing.invitedBy,
                        emailDelivered: emailed.delivered,
                    },
                    token,
                    emailDelivered: emailed.delivered,
                    emailReason: emailed.reason,
                }
            })
        }

        preview(token: string): ReturnType<InvitationServiceShape['preview']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const row = yield* repository.previewByToken(
                    hashInvitationToken(token),
                    new Date()
                )
                if (row === null) {
                    return yield* new InvitationInvalid({
                        reason: 'this invitation link is not valid',
                    })
                }
                return row
            })
        }

        accept(
            input: Parameters<InvitationServiceShape['accept']>[0]
        ): ReturnType<InvitationServiceShape['accept']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const now = new Date()
                const tokenHash = hashInvitationToken(input.token)

                // Read before spending: the claim below is still the single-use gate, but the inviter checks need the
                // row first. A public accept has no actor unless the caller happened to be signed in, so the session is
                // optional and only narrows; it is never required.
                const pending = yield* repository.pendingByToken(tokenHash, now)
                if (pending === null) {
                    return yield* new InvitationInvalid({
                        reason: 'this invitation is invalid, expired or already used',
                    })
                }

                const current = yield* Effect.serviceOption(CurrentActor)
                if (
                    Option.isSome(current) &&
                    current.value.kind === 'user' &&
                    current.value.id === pending.createdBy
                ) {
                    return yield* new InvitationForbidden({
                        reason: 'an invitation cannot be accepted by the account that issued it',
                    })
                }

                // The role was capped when the invitation was issued; re-check it at the moment it is spent, so a
                // demoted or deleted inviter cannot still hand out a role they may no longer grant.
                if (pending.role === 'superAdmin') {
                    return yield* new InvitationInvalid({
                        reason: 'the superAdmin role is never inviteable',
                    })
                }
                if (pending.createdBy !== null) {
                    const inviterRole = yield* repository.inviterRole(
                        pending.createdBy
                    )
                    if (
                        inviterRole !== null &&
                        assertRoleInvitable(inviterRole, pending.role) !== null
                    ) {
                        return yield* new InvitationInvalid({
                            reason: 'the inviter can no longer grant that role',
                        })
                    }
                }

                // Better Auth's own crypto, so the credential row is exactly what `sign-in/email` verifies.
                const passwordHash = yield* Effect.promise(() =>
                    hashPassword(input.password)
                )
                const accepted = yield* repository.accept(
                    tokenHash,
                    input.name.trim(),
                    passwordHash,
                    now
                )
                if (accepted === null) {
                    return yield* new InvitationInvalid({
                        reason: 'this invitation is invalid, expired or already used',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'invite-accepted',
                    // Accepting is the new account's own act: the trail names it, not the inviter.
                    actorId: accepted.userId,
                    targetId: accepted.userId,
                    detail: {
                        email: accepted.email,
                        role: accepted.role,
                        invitationId: pending.id,
                    },
                })

                return accepted
            })
        }
    }
}
