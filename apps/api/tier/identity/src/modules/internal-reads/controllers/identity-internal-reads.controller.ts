import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalReadsContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IdentityInternalReadsRepository } from '../repositories/identity-internal-reads.repository'

/**
 * Identity owns the `user` and `organization_member` rows; a peer verified its
 * caller and reads only ids/names through these peer-only procedures.
 */
const DELEGATED_REASON =
    'identity owns the user and organization_member rows; a peer verified its caller and presents a signed system-actor claim, and identity returns only the requested ids and names'

@Controller()
export class IdentityInternalReadsController {
    @Implement(identityInternalReadsContract.organizationMembership)
    organizationMembership() {
        return procedure(identityInternalReadsContract.organizationMembership)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* IdentityInternalReadsRepository
                return yield* reads.organizationMembership(input)
            })
    }

    @Implement(identityInternalReadsContract.userByEmail)
    userByEmail() {
        return procedure(identityInternalReadsContract.userByEmail)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* IdentityInternalReadsRepository
                return yield* reads.userByEmail(input)
            })
    }

    @Implement(identityInternalReadsContract.userNamesByIds)
    userNamesByIds() {
        return procedure(identityInternalReadsContract.userNamesByIds)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* IdentityInternalReadsRepository
                return yield* reads.userNamesByIds(input)
            })
    }

    @Implement(identityInternalReadsContract.userEmailById)
    userEmailById() {
        return procedure(identityInternalReadsContract.userEmailById)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* IdentityInternalReadsRepository
                return yield* reads.userEmailById(input)
            })
    }

    @Implement(identityInternalReadsContract.encryptedColumnKeyCounts)
    encryptedColumnKeyCounts() {
        return procedure(identityInternalReadsContract.encryptedColumnKeyCounts)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const reads = yield* IdentityInternalReadsRepository
                return yield* reads.encryptedColumnKeyCounts()
            })
    }
}
