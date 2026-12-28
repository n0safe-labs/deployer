import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityGovernanceInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IdentityComplianceGovernanceRepository } from '../compliance-governance/identity-compliance-governance.repository'

const DELEGATED_REASON =
    'identity owns the authenticated subject rows behind a DSAR export and the live authz grant counts; the BFF presents a signed system-actor claim and identity returns governance facts only, never secrets'

/**
 * Peer-only identity facts for compliance evidence and DSAR exports/guards.
 *
 * The BFF verified the caller and asks identity for the subject's memberships,
 * role grants and auth-audit rows, the sole-ownership guard facts, and the live
 * authz grant totals; no public audit surface is exposed here.
 */
@Controller()
export class IdentityComplianceGovernanceInternalController {
    @Implement(identityGovernanceInternalContract.dsarIdentityRead)
    dsarIdentityRead() {
        return procedure(identityGovernanceInternalContract.dsarIdentityRead)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IdentityComplianceGovernanceRepository
                return yield* repository.dsarIdentityRead(input)
            })
    }

    @Implement(identityGovernanceInternalContract.dsarIdentityOwnership)
    dsarIdentityOwnership() {
        return procedure(
            identityGovernanceInternalContract.dsarIdentityOwnership
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IdentityComplianceGovernanceRepository
                return yield* repository.dsarIdentityOwnership(input)
            })
    }

    @Implement(identityGovernanceInternalContract.authzGrantCounts)
    authzGrantCounts() {
        return procedure(identityGovernanceInternalContract.authzGrantCounts)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* IdentityComplianceGovernanceRepository
                return yield* repository.authzGrantCounts()
            })
    }
}
