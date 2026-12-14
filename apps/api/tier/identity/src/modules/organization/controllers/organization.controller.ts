import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    organizationCreateContract,
    organizationGetContract,
    organizationListContract,
    organizationRemoveContract,
    organizationSwitchContextContract,
    organizationUpdateContract,
} from '@deployer/identity-contracts'
import { accessDeferred, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationService } from '../services/organization.service'

const MEMBERSHIP_REASON =
    'membership of the target organization, or platform administration, is checked in the organization service before any row is read or written'

/**
 * The organization itself: the switcher, creation and tenant profile.
 *
 * The authorization decision is not expressible as a single platform
 * permission: it depends on the caller's membership of the ORGANIZATION named by
 * the request. Each route therefore declares `accessDeferred`, and the service
 * loads that membership and applies the role ladder.
 */
@Controller()
export class OrganizationController {
    @Implement(organizationListContract)
    list() {
        return procedure(organizationListContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* () {
                const organizations = yield* OrganizationService
                const result = yield* organizations.list()
                return {
                    data: result.organizations,
                    activeOrganizationId: result.activeOrganizationId,
                }
            })
    }

    @Implement(organizationCreateContract)
    create() {
        return procedure(organizationCreateContract)
            .use(requireAuth())
            .use(
                accessDeferred(
                    'any authenticated caller may create an organization and becomes its owner in the same transaction'
                )
            )
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.create(input)
            })
    }

    @Implement(organizationGetContract)
    get() {
        return procedure(organizationGetContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.get(input.params.organizationId)
            })
    }

    @Implement(organizationUpdateContract)
    update() {
        return procedure(organizationUpdateContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.update(
                    input.params.organizationId,
                    input.body ?? {}
                )
            })
    }

    @Implement(organizationRemoveContract)
    remove() {
        return procedure(organizationRemoveContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                yield* organizations.remove(input.params.organizationId)
                return { deleted: true as const }
            })
    }

    @Implement(organizationSwitchContextContract)
    switchContext() {
        return procedure(organizationSwitchContextContract)
            .use(requireAuth())
            .use(accessDeferred(MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.switchContext(
                    input.params.organizationId
                )
            })
    }
}
