import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    organizationMembersLeaveContract,
    organizationMembersListContract,
    organizationMembersRemoveContract,
    organizationMembersSetRoleContract,
    organizationMembersTransferOwnershipContract,
} from '@deployer/identity-contracts'
import { accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationService } from '../services/organization.service'

const LIST_REASON =
    'organization members list: caller membership of the named organization or platform administration is checked in the organization service'

const SET_ROLE_REASON =
    'organization member role change: caller membership, the owner/admin ladder, peer protection and the last-owner invariant are checked in the organization service'

const REMOVE_REASON =
    'organization member removal: caller membership, the owner/admin ladder, peer protection and the last-owner invariant are checked in the organization service'

const LEAVE_REASON =
    'organization leave: caller membership and the last-owner invariant are checked in the organization service'

const TRANSFER_REASON =
    'organization ownership transfer: owner-only membership, the critical step-up check and the target member rule are checked in the organization service'

/**
 * The member ledger of one organization.
 *
 * Nested as its own controller so the audited procedure paths are the same
 * `organization.members.*` paths the contract mounts; a flattened audit would
 * otherwise report method names that no contract procedure matches. Each route
 * declares `accessSelf`, while the organization service enforces membership,
 * the owner/admin ladder, peer protection and the last-owner invariant.
 */
@Controller()
export class OrganizationMemberController {
    @Implement(organizationMembersListContract)
    list() {
        return procedure(organizationMembersListContract)
            .use(requireAuth())
            .use(accessSelf(LIST_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                const data = yield* organizations.listMembers(
                    input.params.organizationId
                )
                return { data }
            })
    }

    @Implement(organizationMembersSetRoleContract)
    setRole() {
        return procedure(organizationMembersSetRoleContract)
            .use(requireAuth())
            .use(accessSelf(SET_ROLE_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.setMemberRole(
                    input.params.organizationId,
                    input.params.userId,
                    input.body.role
                )
            })
    }

    @Implement(organizationMembersRemoveContract)
    remove() {
        return procedure(organizationMembersRemoveContract)
            .use(requireAuth())
            .use(accessSelf(REMOVE_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                yield* organizations.removeMember(
                    input.params.organizationId,
                    input.params.userId
                )
                return { removed: true as const }
            })
    }

    @Implement(organizationMembersLeaveContract)
    leave() {
        return procedure(organizationMembersLeaveContract)
            .use(requireAuth())
            .use(accessSelf(LEAVE_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                yield* organizations.leave(input.params.organizationId)
                return { left: true as const }
            })
    }

    @Implement(organizationMembersTransferOwnershipContract)
    transferOwnership() {
        return procedure(organizationMembersTransferOwnershipContract)
            .use(requireAuth())
            .use(accessSelf(TRANSFER_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                yield* organizations.transferOwnership(
                    input.params.organizationId,
                    input.body.userId
                )
                return { transferred: true as const }
            })
    }
}
