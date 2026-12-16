import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    organizationInvitationsAcceptContract,
    organizationInvitationsCreateContract,
    organizationInvitationsDeclineContract,
    organizationInvitationsListContract,
    organizationInvitationsPreviewContract,
    organizationInvitationsResendContract,
    organizationInvitationsRevokeContract,
} from '@deployer/identity-contracts'
import { accessDeferred, accessPublic, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationInvitationService } from '../services/organization-invitation.service'

const MEMBERSHIP_REASON =
    'the caller membership and the owner/admin ladder are checked in the organization invitation service before the invitation is read or written'

/**
 * The organization invitation lifecycle.
 *
 * `preview` is the only public route: the hashed, single-use, expiring token is
 * the credential. `accept` and `decline` are authenticated because the invitee
 * already has an account and the action attaches THAT account, verified by email.
 */
@Controller()
export class OrganizationInvitationController {
    @Implement(organizationInvitationsListContract)
    list() {
        return procedure(organizationInvitationsListContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                const data = yield* invitations.list(
                    input.params.organizationId,
                    input.query?.status
                )
                return { data }
            })
    }

    @Implement(organizationInvitationsCreateContract)
    create() {
        return procedure(organizationInvitationsCreateContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                return yield* invitations.create(
                    input.params.organizationId,
                    input.body
                )
            })
    }

    @Implement(organizationInvitationsRevokeContract)
    revoke() {
        return procedure(organizationInvitationsRevokeContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                yield* invitations.revoke(
                    input.params.organizationId,
                    input.params.invitationId
                )
                return { revoked: true as const }
            })
    }

    @Implement(organizationInvitationsResendContract)
    resend() {
        return procedure(organizationInvitationsResendContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                return yield* invitations.resend(
                    input.params.organizationId,
                    input.params.invitationId
                )
            })
    }

    @Implement(organizationInvitationsPreviewContract)
    preview() {
        return procedure(organizationInvitationsPreviewContract)
            .use(publicAccess())
            .use(
                accessPublic(
                    'organization invitation preview: the hashed, single-use, expiring token is the credential and the answer only greets the recipient'
                )
            )
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                const row = yield* invitations.preview(input.query.token)
                return {
                    organizationName: row.organizationName,
                    organizationSlug: row.organizationSlug,
                    email: row.email,
                    role: row.role,
                    status: row.status,
                    expiresAt: row.expiresAt,
                }
            })
    }

    @Implement(organizationInvitationsAcceptContract)
    accept() {
        return procedure(organizationInvitationsAcceptContract)
            .use(requireAuth())
            .use(
                accessDeferred(
                    'accepting attaches the signed-in account to the organization named by the token; the service verifies the account email matches and spends the token atomically'
                )
            )
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                return yield* invitations.accept(input.token)
            })
    }

    @Implement(organizationInvitationsDeclineContract)
    decline() {
        return procedure(organizationInvitationsDeclineContract)
            .use(requireAuth())
            .use(
                accessDeferred(
                    'declining is bound to the signed-in account the invitation names; the service verifies the email and transitions the token atomically'
                )
            )
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                yield* invitations.decline(input.token)
                return { declined: true as const }
            })
    }
}
