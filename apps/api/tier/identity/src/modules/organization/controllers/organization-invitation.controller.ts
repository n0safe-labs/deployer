import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    organizationInvitationsAcceptContract,
    organizationInvitationsCreateContract,
    organizationInvitationsDeclineContract,
    organizationInvitationsListContract,
    organizationInvitationsPreviewContract,
    organizationInvitationsRevokeContract,
} from '@deployer/identity-contracts'
import { accessPublic, accessSelf, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationInvitationService } from '../services/organization-invitation.service'

const LIST_REASON =
    'organization invitations list: caller membership of the named organization or platform administration is checked in the organization invitation service'

const CREATE_REASON =
    'organization invitation create: caller membership, the owner/admin ladder and the role-grant ceiling are checked in the organization invitation service'

const REVOKE_REASON =
    'organization invitation revoke: caller membership and the owner/admin ladder are checked in the organization invitation service'

const ACCEPT_REASON =
    'organization invitation accept: the signed-in account must match the invitation email and the single-use token is spent atomically in the organization invitation service'

const DECLINE_REASON =
    'organization invitation decline: the signed-in account must match the invitation email and the single-use token is transitioned atomically in the organization invitation service'

/**
 * The organization invitation lifecycle.
 *
 * `preview` is the only public route: the hashed, single-use, expiring token is
 * the credential. `accept` and `decline` are authenticated because the invitee
 * already has an account and the action attaches THAT account, verified by email.
 * Every authenticated route declares `accessSelf`, while the organization
 * invitation service enforces membership, the admin ladder and the email-bound
 * single-use token.
 */
@Controller()
export class OrganizationInvitationController {
    @Implement(organizationInvitationsListContract)
    list() {
        return procedure(organizationInvitationsListContract)
            .use(requireAuth())
            .use(accessSelf(LIST_REASON, ({ context }) => context.auth.user.id))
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
            .use(accessSelf(CREATE_REASON, ({ context }) => context.auth.user.id))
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
            .use(accessSelf(REVOKE_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                yield* invitations.revoke(
                    input.params.organizationId,
                    input.params.invitationId
                )
                return { revoked: true as const }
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
            .use(accessSelf(ACCEPT_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                return yield* invitations.accept(input.token)
            })
    }

    @Implement(organizationInvitationsDeclineContract)
    decline() {
        return procedure(organizationInvitationsDeclineContract)
            .use(requireAuth())
            .use(accessSelf(DECLINE_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const invitations = yield* OrganizationInvitationService
                yield* invitations.decline(input.token)
                return { declined: true as const }
            })
    }
}
