import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { WorkloadIdentityRepository } from '../repositories/workload-identity.repository'

const DELEGATED_REASON =
    'identity owns oidc_workload_identities; the BFF verified its caller and delegates workload identity store reads and writes'

@Controller()
export class WorkloadIdentityInternalController {
    @Implement(identityInternalContract.listWorkloadIdentities)
    listWorkloadIdentities() {
        return procedure(identityInternalContract.listWorkloadIdentities)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* WorkloadIdentityRepository
                return yield* repository.list(input)
            })
    }

    @Implement(identityInternalContract.findWorkloadIdentity)
    findWorkloadIdentity() {
        return procedure(identityInternalContract.findWorkloadIdentity)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* WorkloadIdentityRepository
                return yield* repository.findById(input)
            })
    }

    @Implement(
        identityInternalContract.findWorkloadIdentitiesByIssuerSubject
    )
    findWorkloadIdentitiesByIssuerSubject() {
        return procedure(
            identityInternalContract.findWorkloadIdentitiesByIssuerSubject
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* WorkloadIdentityRepository
                return yield* repository.findByIssuerSubject(input)
            })
    }

    @Implement(identityInternalContract.anyWorkloadIdentityByIssuer)
    anyWorkloadIdentityByIssuer() {
        return procedure(identityInternalContract.anyWorkloadIdentityByIssuer)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* WorkloadIdentityRepository
                return yield* repository.anyByIssuer(input)
            })
    }

    @Implement(identityInternalContract.createWorkloadIdentity)
    createWorkloadIdentity() {
        return procedure(identityInternalContract.createWorkloadIdentity)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* WorkloadIdentityRepository
                return yield* repository.create(input)
            })
    }

    @Implement(identityInternalContract.updateWorkloadIdentity)
    updateWorkloadIdentity() {
        return procedure(identityInternalContract.updateWorkloadIdentity)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* WorkloadIdentityRepository
                return yield* repository.update(input)
            })
    }

    @Implement(identityInternalContract.touchWorkloadIdentityExchange)
    touchWorkloadIdentityExchange() {
        return procedure(identityInternalContract.touchWorkloadIdentityExchange)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* WorkloadIdentityRepository
                return yield* repository.touchExchange(input)
            })
    }
}
