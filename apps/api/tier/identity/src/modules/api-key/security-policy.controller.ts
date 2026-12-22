import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { CurrentActor } from '@n0safe-labs/effect-core'

import { securityContract } from '@deployer/identity-contracts'
import {
    accessDeferred,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SecurityPolicyService } from './security-policy.service'
import { SecuritySettings } from './security.resource'

const ORGANIZATION_MEMBERSHIP_REASON =
    'membership of the target organization and the owner/admin ladder are checked in SecurityPolicyService before any organization policy is read or written'

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * Platform policy reads need `settings:read`, writes `settings:manage`. Organization
 * policy routes are deferred to the service because the authority is the caller's
 * membership role in the TARGET organization, not a platform capability. The policy
 * is enforced by the runtime/catalogue store, not by this controller.
 */
@Controller()
export class SecurityPolicyController {
    @Implement(securityContract.getMfaPolicy)
    getMfaPolicy() {
        return procedure(securityContract.getMfaPolicy)
            .use(requireAuth())
            .use(accessRequired(SecuritySettings.can('read')))
            .effect(function* () {
                const policy = yield* SecurityPolicyService
                return yield* policy.getMfaPolicy()
            })
    }

    @Implement(securityContract.updateMfaPolicy)
    updateMfaPolicy() {
        return procedure(securityContract.updateMfaPolicy)
            .use(requireAuth())
            .use(accessRequired(SecuritySettings.can('manage')))
            .effect(function* ({ input }) {
                const actor = yield* CurrentActor
                const policy = yield* SecurityPolicyService
                return yield* policy.updateMfaPolicy(
                    input,
                    actor.kind === 'user' ? actor.id : 'system'
                )
            })
    }

    @Implement(securityContract.getOrganizationMfaPolicy)
    getOrganizationMfaPolicy() {
        return procedure(securityContract.getOrganizationMfaPolicy)
            .use(requireAuth())
            .use(accessDeferred(ORGANIZATION_MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const policy = yield* SecurityPolicyService
                return yield* policy.getOrganizationMfaPolicy(
                    input.params.organizationId
                )
            })
    }

    @Implement(securityContract.updateOrganizationMfaPolicy)
    updateOrganizationMfaPolicy() {
        return procedure(securityContract.updateOrganizationMfaPolicy)
            .use(requireAuth())
            .use(accessDeferred(ORGANIZATION_MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const actor = yield* CurrentActor
                const policy = yield* SecurityPolicyService
                return yield* policy.updateOrganizationMfaPolicy(
                    input.params.organizationId,
                    input.body,
                    actor.kind === 'user' ? actor.id : 'system'
                )
            })
    }

    @Implement(securityContract.clearOrganizationMfaPolicy)
    clearOrganizationMfaPolicy() {
        return procedure(securityContract.clearOrganizationMfaPolicy)
            .use(requireAuth())
            .use(accessDeferred(ORGANIZATION_MEMBERSHIP_REASON))
            .effect(function* ({ input }) {
                const policy = yield* SecurityPolicyService
                return yield* policy.clearOrganizationMfaPolicy(
                    input.params.organizationId
                )
            })
    }
}
