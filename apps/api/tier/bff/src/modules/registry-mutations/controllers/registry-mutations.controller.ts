import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffRegistryMutationsContract } from '@deployer/bff-contracts/modules/registry-mutations/registry-mutations'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RegistryMutationsService } from '../services/registry-mutations.service'

const DELEGATED =
    'fleet decides who may read or mutate external registry tags/manifests and protection policies (Registry read/write capability plus operator role ceiling), enforces digest/referrer/shared-tag safety, persists the operation ledger and redacts failures; the BFF forwards the caller credentials and exact input and never turns a refusal into success'

/**
 * External registry tag/manifest mutations for `/settings/registries`.
 *
 * Access is delegated like the existing registries BFF controller: fleet's
 * answer (including role, capability, protected-tag and dependency refusals)
 * reaches the caller unchanged.
 */
@Controller()
export class RegistryMutationsController {
    @Implement(bffRegistryMutationsContract.listTags)
    listTags() {
        return procedure(bffRegistryMutationsContract.listTags)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.listTags(input.query)
            })
    }

    @Implement(bffRegistryMutationsContract.listManifests)
    listManifests() {
        return procedure(bffRegistryMutationsContract.listManifests)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.listManifests(input.query)
            })
    }

    @Implement(bffRegistryMutationsContract.getManifest)
    getManifest() {
        return procedure(bffRegistryMutationsContract.getManifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.getManifest(input.query)
            })
    }

    @Implement(bffRegistryMutationsContract.deleteTag)
    deleteTag() {
        return procedure(bffRegistryMutationsContract.deleteTag)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.deleteTag(input)
            })
    }

    @Implement(bffRegistryMutationsContract.deleteManifest)
    deleteManifest() {
        return procedure(bffRegistryMutationsContract.deleteManifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.deleteManifest(input)
            })
    }

    @Implement(bffRegistryMutationsContract.retag)
    retag() {
        return procedure(bffRegistryMutationsContract.retag)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.retag(input)
            })
    }

    @Implement(bffRegistryMutationsContract.copy)
    copy() {
        return procedure(bffRegistryMutationsContract.copy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.copy(input)
            })
    }

    @Implement(bffRegistryMutationsContract.listOperations)
    listOperations() {
        return procedure(bffRegistryMutationsContract.listOperations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.listOperations(input.query ?? {})
            })
    }

    @Implement(bffRegistryMutationsContract.getOperation)
    getOperation() {
        return procedure(bffRegistryMutationsContract.getOperation)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.getOperation(input.params.id)
            })
    }

    @Implement(bffRegistryMutationsContract.listPolicies)
    listPolicies() {
        return procedure(bffRegistryMutationsContract.listPolicies)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.listPolicies(input.query ?? {})
            })
    }

    @Implement(bffRegistryMutationsContract.createPolicy)
    createPolicy() {
        return procedure(bffRegistryMutationsContract.createPolicy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.createPolicy(input)
            })
    }

    @Implement(bffRegistryMutationsContract.updatePolicy)
    updatePolicy() {
        return procedure(bffRegistryMutationsContract.updatePolicy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.updatePolicy(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffRegistryMutationsContract.deletePolicy)
    deletePolicy() {
        return procedure(bffRegistryMutationsContract.deletePolicy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const mutations = yield* RegistryMutationsService
                return yield* mutations.deletePolicy(input.params.id)
            })
    }
}
