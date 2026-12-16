import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    invitationAcceptContract,
    invitationCreateContract,
    invitationListContract,
    invitationPreviewContract,
    invitationResendContract,
    invitationRevokeContract,
} from '@deployer/identity-contracts'
import { accessPublic, accessRequired, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { User } from '@identity/modules/user/access/user.resource'

import { AttemptThrottle } from '../identity-attempt-throttle.service'
import { InvitationRateLimited } from '../invitation.errors'
import { hashInvitationToken, InvitationService } from '../invitation.service'

/**
 * The invitation surface (`AUTH-065`).
 *
 * `accept` is public on purpose: the token IS the credential, and the service spends it atomically. Everything else is
 * an account-administration read or write, declared with the `user:*` capabilities the service re-checks.
 */
@Controller()
export class InvitationController {
    @Implement(invitationCreateContract)
    create() {
        return procedure(invitationCreateContract)
            .use(requireAuth())
            .use(accessRequired(User.can('create')))
            .effect(function* ({ input }) {
                const invitations = yield* InvitationService
                return yield* invitations.create(input)
            })
    }

    @Implement(invitationListContract)
    list() {
        return procedure(invitationListContract)
            .use(requireAuth())
            .use(accessRequired(User.can('list')))
            .effect(function* ({ input }) {
                const invitations = yield* InvitationService
                const data = yield* invitations.list(input.query?.status)
                return { data }
            })
    }

    @Implement(invitationRevokeContract)
    revoke() {
        return procedure(invitationRevokeContract)
            .use(requireAuth())
            .use(accessRequired(User.can('create')))
            .effect(function* ({ input }) {
                const invitations = yield* InvitationService
                yield* invitations.revoke(input.params.id)
                return { revoked: true as const }
            })
    }

    @Implement(invitationResendContract)
    resend() {
        return procedure(invitationResendContract)
            .use(requireAuth())
            .use(accessRequired(User.can('create')))
            .effect(function* ({ input }) {
                const invitations = yield* InvitationService
                return yield* invitations.resend(input.params.id)
            })
    }

    @Implement(invitationPreviewContract)
    preview() {
        return procedure(invitationPreviewContract)
            .use(publicAccess())
            .use(
                accessPublic(
                    'invitation preview: the hashed, single-use, expiring token is the credential'
                )
            )
            .effect(function* ({ input }) {
                const throttle = yield* AttemptThrottle
                const attempt = yield* throttle.consume({
                    key: `invitation-preview:${hashInvitationToken(input.query.token)}`,
                    limit: 30,
                    windowMs: 5 * 60_000,
                })
                if (!attempt.allowed) {
                    return yield* new InvitationRateLimited({
                        retryAfterSeconds: attempt.retryAfterSeconds,
                        reason: `too many attempts; retry in ${String(attempt.retryAfterSeconds)} seconds`,
                    })
                }
                const invitations = yield* InvitationService
                const row = yield* invitations.preview(input.query.token)
                return {
                    email: row.email,
                    role: row.role,
                    invitedBy: row.invitedBy,
                    expiresAt: row.expiresAt,
                    state: row.status,
                }
            })
    }

    @Implement(invitationAcceptContract)
    accept() {
        return procedure(invitationAcceptContract)
            .use(publicAccess())
            .use(
                accessPublic(
                    'invitation acceptance: the hashed, single-use, expiring token is the credential'
                )
            )
            .effect(function* ({ input }) {
                const throttle = yield* AttemptThrottle
                const attempt = yield* throttle.consume({
                    key: `invitation-accept:${hashInvitationToken(input.token)}`,
                    limit: 10,
                    windowMs: 5 * 60_000,
                })
                if (!attempt.allowed) {
                    return yield* new InvitationRateLimited({
                        retryAfterSeconds: attempt.retryAfterSeconds,
                        reason: `too many attempts; retry in ${String(attempt.retryAfterSeconds)} seconds`,
                    })
                }
                const invitations = yield* InvitationService
                return yield* invitations.accept(input)
            })
    }
}
