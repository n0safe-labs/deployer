import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { CurrentActor } from '@n0safe-labs/effect-core'

import { securityContract } from '@deployer/identity-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SecurityPolicyService } from './security-policy.service'
import { SecuritySettings } from './security.resource'

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * Reads need `settings:read`, writes `settings:manage` — the same capabilities as the other platform-settings surfaces.
 * The policy is enforced by the catalogue refresher's store, not by this controller: a caller without the factor keeps
 * read-only capabilities until it enrols one.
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
}
