import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { organizationsContract } from '@deployer/bff-contracts/modules/organizations'
import { accessDelegated, accessPublic, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationsService } from '../services/organizations.service'

const organizations = organizationsContract

const DELEGATED =
    'the identity service decides membership and org roles; the BFF forwards the caller credentials'

const INVITATION_PUBLIC =
    'the recipient has no account yet: the single-use, expiring token is the credential'

/**
 * The Organizations (tenancy) surface: the shell's switcher, members and invitations.
 *
 * Every procedure is delegated: identity enforces the membership, the organization role, the
 * last-owner guard and the token's lifetime on the leg it receives. The caller's id and role
 * are read from the session (via `CurrentActor`), never from the request, so "who is looking"
 * cannot be spoofed by an input.
 *
 * The module is mounted by `bff.module.ts`; until that composition line lands it is exercised
 * through the deep contract import above, which `@deployer/bff-contracts` exports through its
 * wildcard subpath.
 */
@Controller()
export class OrganizationsController {
    // ── Switcher ─────────────────────────────────────────────────────────────

    @Implement(organizations.context)
    context() {
        return procedure(organizations.context)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const service = yield* OrganizationsService
                return yield* service.context()
            })
    }

    @Implement(organizations.list)
    list() {
        return procedure(organizations.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const service = yield* OrganizationsService
                return yield* service.list()
            })
    }

    @Implement(organizations.create)
    create() {
        return procedure(organizations.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.create(input)
            })
    }

    @Implement(organizations.switch)
    switch() {
        return procedure(organizations.switch)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.switch(input.params.organizationId)
            })
    }

    @Implement(organizations.update)
    update() {
        return procedure(organizations.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.update(
                    input.params.organizationId,
                    input.body ?? {}
                )
            })
    }

    @Implement(organizations.remove)
    remove() {
        return procedure(organizations.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.remove(input.params.organizationId)
            })
    }

    // ── Members ──────────────────────────────────────────────────────────────

    @Implement(organizations.members)
    members() {
        return procedure(organizations.members)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.members(input.params.organizationId)
            })
    }

    @Implement(organizations.memberSetRole)
    memberSetRole() {
        return procedure(organizations.memberSetRole)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.memberSetRole(
                    input.params.organizationId,
                    input.params.userId,
                    input.body.role
                )
            })
    }

    @Implement(organizations.memberRemove)
    memberRemove() {
        return procedure(organizations.memberRemove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.memberRemove(
                    input.params.organizationId,
                    input.params.userId
                )
            })
    }

    @Implement(organizations.memberLeave)
    memberLeave() {
        return procedure(organizations.memberLeave)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.memberLeave(input.params.organizationId)
            })
    }

    @Implement(organizations.transferOwnership)
    transferOwnership() {
        return procedure(organizations.transferOwnership)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.transferOwnership(
                    input.params.organizationId,
                    input.body.userId
                )
            })
    }

    // ── Invitations ──────────────────────────────────────────────────────────

    @Implement(organizations.invitations)
    invitations() {
        return procedure(organizations.invitations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.invitations(input.params.organizationId)
            })
    }

    @Implement(organizations.invitationCreate)
    invitationCreate() {
        return procedure(organizations.invitationCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.invitationCreate(
                    input.params.organizationId,
                    input.body
                )
            })
    }

    @Implement(organizations.invitationRevoke)
    invitationRevoke() {
        return procedure(organizations.invitationRevoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.invitationRevoke(
                    input.params.organizationId,
                    input.params.invitationId
                )
            })
    }

    @Implement(organizations.invitationResend)
    invitationResend() {
        return procedure(organizations.invitationResend)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.invitationResend(
                    input.params.organizationId,
                    input.params.invitationId
                )
            })
    }

    /**
     * PUBLIC: the recipient has no account yet. The single-use, expiring token in the link is the
     * credential, and identity decides what it still allows.
     */
    @Implement(organizations.invitationPreview)
    invitationPreview() {
        return procedure(organizations.invitationPreview)
            .use(publicAccess())
            .use(accessPublic(INVITATION_PUBLIC))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.invitationPreview(input.params.token)
            })
    }

    /** Accepting joins the signed-in caller to the organization; the token names the invitation. */
    @Implement(organizations.invitationAccept)
    invitationAccept() {
        return procedure(organizations.invitationAccept)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.invitationAccept(input.token)
            })
    }

    @Implement(organizations.invitationDecline)
    invitationDecline() {
        return procedure(organizations.invitationDecline)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.invitationDecline(input.token)
            })
    }

    // ── Role bindings and effective access ──────────────────────────────────

    @Implement(organizations.roleBindings)
    roleBindings() {
        return procedure(organizations.roleBindings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.roleBindings(
                    input.params.organizationId,
                    input.query ?? {}
                )
            })
    }

    @Implement(organizations.roleBindingCreate)
    roleBindingCreate() {
        return procedure(organizations.roleBindingCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.roleBindingCreate(
                    input.params.organizationId,
                    input.body
                )
            })
    }

    @Implement(organizations.roleBindingRemove)
    roleBindingRemove() {
        return procedure(organizations.roleBindingRemove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.roleBindingRemove(
                    input.params.organizationId,
                    input.params.bindingId
                )
            })
    }

    @Implement(organizations.effectiveAccess)
    effectiveAccess() {
        return procedure(organizations.effectiveAccess)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.effectiveAccess(
                    input.params.organizationId,
                    input.query ?? {}
                )
            })
    }

    // ── Service accounts ───────────────────────────────────────────────────

    @Implement(organizations.serviceAccounts.list)
    serviceAccounts() {
        return procedure(organizations.serviceAccounts.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.serviceAccounts(
                    input.params.organizationId
                )
            })
    }

    @Implement(organizations.serviceAccounts.get)
    serviceAccountGet() {
        return procedure(organizations.serviceAccounts.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.serviceAccountGet(
                    input.params.organizationId,
                    input.params.accountId
                )
            })
    }

    @Implement(organizations.serviceAccounts.create)
    serviceAccountCreate() {
        return procedure(organizations.serviceAccounts.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.serviceAccountCreate(
                    input.params.organizationId,
                    input.body
                )
            })
    }

    @Implement(organizations.serviceAccounts.revoke)
    serviceAccountRevoke() {
        return procedure(organizations.serviceAccounts.revoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.serviceAccountRevoke(
                    input.params.organizationId,
                    input.params.accountId
                )
            })
    }

    @Implement(organizations.serviceAccounts.mintToken)
    serviceAccountMintToken() {
        return procedure(organizations.serviceAccounts.mintToken)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.serviceAccountMintToken(
                    input.params.organizationId,
                    input.params.accountId,
                    input.body ?? {}
                )
            })
    }

    @Implement(organizations.serviceAccounts.rotateToken)
    serviceAccountRotateToken() {
        return procedure(organizations.serviceAccounts.rotateToken)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.serviceAccountRotateToken(
                    input.params.organizationId,
                    input.params.accountId,
                    input.params.tokenId,
                    input.body ?? {}
                )
            })
    }

    @Implement(organizations.serviceAccounts.revokeToken)
    serviceAccountRevokeToken() {
        return procedure(organizations.serviceAccounts.revokeToken)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* OrganizationsService
                return yield* service.serviceAccountRevokeToken(
                    input.params.organizationId,
                    input.params.accountId,
                    input.params.tokenId
                )
            })
    }
}
