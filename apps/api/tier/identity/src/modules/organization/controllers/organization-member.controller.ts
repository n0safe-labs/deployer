import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    organizationMembersLeaveContract,
    organizationMembersListContract,
    organizationMembersRemoveContract,
    organizationMembersSetRoleContract,
    organizationMembersTransferOwnershipContract,
} from '@deployer/identity-contracts'
import { accessDeferred, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationService } from '../services/organization.service'

const MEMBERSHIP_REASON =
    'the caller membership and the owner/admin ladder are checked in the organization service before the member row changes'

/**
 * The member ledger of one organization.
 *
 * Nested as its own controller so the audited procedure paths are the same
 * `organization.members.*` paths the contract mounts; a flattened audit would
 * otherwise report method names that no contract procedure matches.
 */
@Controller()
export class OrganizationMemberController {
    @Implement(organizationMembersListContract)
    list() {
        return procedure(organizationMembersListContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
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
            .use(accessDeferred(MEMBERSHIP_REASON))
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
            .use(accessDeferred(MEMBERSHIP_REASON))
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
            .use(accessDeferred(MEMBERSHIP_REASON))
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
            .use(accessDeferred(MEMBERSHIP_REASON))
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
