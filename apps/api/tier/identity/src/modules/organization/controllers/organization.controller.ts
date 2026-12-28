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
import { accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationService } from '../services/organization.service'

const LIST_REASON =
    'organization list: the organization service returns only the caller memberships, or every tenant for a platform administrator'

const CREATE_REASON =
    'any authenticated caller may create an organization and becomes its owner in the same transaction'

const READ_REASON =
    'organization read: membership of the named organization or platform administration is checked in the organization service'

const UPDATE_REASON =
    'organization update: membership of the named organization and the owner/admin ladder are checked in the organization service'

const REMOVE_REASON =
    'organization delete: owner-only membership and the critical step-up check are enforced in the organization service'

const SWITCH_REASON =
    'organization switch: membership of the named organization or platform administration and the caller session are checked in the organization service'

/**
 * The organization itself: the switcher, creation and tenant profile.
 *
 * The authorization decision is not expressible as a single platform
 * permission: it depends on the caller's membership of the ORGANIZATION named by
 * the request. Each authenticated route therefore declares `accessSelf` (the
 * caller acts on their own account/session), and the service loads that
 * membership and applies the role ladder.
 */
@Controller()
export class OrganizationController {
    @Implement(organizationListContract)
    list() {
        return procedure(organizationListContract)
            .use(requireAuth())
            .use(accessSelf(LIST_REASON, ({ context }) => context.auth.user.id))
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
            .use(accessSelf(CREATE_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.create(input)
            })
    }

    @Implement(organizationGetContract)
    get() {
        return procedure(organizationGetContract)
            .use(requireAuth())
            .use(accessSelf(READ_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.get(input.params.organizationId)
            })
    }

    @Implement(organizationUpdateContract)
    update() {
        return procedure(organizationUpdateContract)
            .use(requireAuth())
            .use(accessSelf(UPDATE_REASON, ({ context }) => context.auth.user.id))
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
            .use(accessSelf(REMOVE_REASON, ({ context }) => context.auth.user.id))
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
            .use(accessSelf(SWITCH_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const organizations = yield* OrganizationService
                return yield* organizations.switchContext(
                    input.params.organizationId
                )
            })
    }
}
