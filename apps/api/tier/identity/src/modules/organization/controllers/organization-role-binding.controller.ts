import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    organizationRoleBindingsCreateContract,
    organizationRoleBindingsEffectiveAccessContract,
    organizationRoleBindingsListContract,
    organizationRoleBindingsRemoveContract,
} from '@deployer/identity-contracts'
import { accessDeferred, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OrganizationRoleBindingService } from '../services/organization-role-binding.service'

const ROLE_BINDING_REASON =
    'membership of the target organization, the owner/admin rank ceiling and the scope target tenant check are enforced in the organization role binding service before any binding is read or written'

/**
 * Tenant-scoped organization role bindings and effective-access resolution.
 *
 * Nested as its own controller so the audited procedure paths match
 * `organization.roleBindings.*`; the service loads the caller's membership and
 * applies the rank ceiling and cross-organization scope checks.
 */
@Controller()
export class OrganizationRoleBindingController {
    @Implement(organizationRoleBindingsListContract)
    list() {
        return procedure(organizationRoleBindingsListContract)
            .use(requireAuth())
            .use(accessDeferred(ROLE_BINDING_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* OrganizationRoleBindingService
                const data = yield* bindings.list(
                    input.params.organizationId,
                    input.query ?? {}
                )
                return { data }
            })
    }

    @Implement(organizationRoleBindingsCreateContract)
    create() {
        return procedure(organizationRoleBindingsCreateContract)
            .use(requireAuth())
            .use(accessDeferred(ROLE_BINDING_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* OrganizationRoleBindingService
                return yield* bindings.create(
                    input.params.organizationId,
                    input.body
                )
            })
    }

    @Implement(organizationRoleBindingsRemoveContract)
    remove() {
        return procedure(organizationRoleBindingsRemoveContract)
            .use(requireAuth())
            .use(accessDeferred(ROLE_BINDING_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* OrganizationRoleBindingService
                yield* bindings.remove(
                    input.params.organizationId,
                    input.params.bindingId
                )
                return { removed: true as const }
            })
    }

    @Implement(organizationRoleBindingsEffectiveAccessContract)
    effective() {
        return procedure(organizationRoleBindingsEffectiveAccessContract)
            .use(requireAuth())
            .use(accessDeferred(ROLE_BINDING_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* OrganizationRoleBindingService
                return yield* bindings.effective(
                    input.params.organizationId,
                    input.query ?? {}
                )
            })
    }
}
