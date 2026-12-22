/**
 * External registry tag/manifest mutations (H09 feature 5).
 *
 * Same access ceiling as the existing fleet registry controller: authenticated
 * caller + Registry capability (`read`/`write`) + operator platform role. The
 * service re-checks the operator role and derives organization/actor from the
 * verified principal; no input carries an organization, actor or credential.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { registryMutationsContract } from '@deployer/fleet-contracts/modules/registry-mutations/index'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Registry } from '@/core/access/fleet.resources'

import { REGISTRY_MUTATION_OPERATOR_ROLES } from '../registry-mutations.rules'
import { RegistryMutationsService } from '../services/registry-mutations.service'

const OPERATOR_ROLES = [...REGISTRY_MUTATION_OPERATOR_ROLES]

@Controller()
export class RegistryMutationsController {
    @Implement(registryMutationsContract.listTags)
    listTags() {
        return procedure(registryMutationsContract.listTags)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.listTags(input.query)
            })
    }

    @Implement(registryMutationsContract.listManifests)
    listManifests() {
        return procedure(registryMutationsContract.listManifests)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.listManifests(input.query)
            })
    }

    @Implement(registryMutationsContract.getManifest)
    getManifest() {
        return procedure(registryMutationsContract.getManifest)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.getManifest(input.query)
            })
    }

    @Implement(registryMutationsContract.deleteTag)
    deleteTag() {
        return procedure(registryMutationsContract.deleteTag)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.deleteTag(input)
            })
    }

    @Implement(registryMutationsContract.deleteManifest)
    deleteManifest() {
        return procedure(registryMutationsContract.deleteManifest)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.deleteManifest(input)
            })
    }

    @Implement(registryMutationsContract.retag)
    retag() {
        return procedure(registryMutationsContract.retag)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.retag(input)
            })
    }

    @Implement(registryMutationsContract.copy)
    copy() {
        return procedure(registryMutationsContract.copy)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.copy(input)
            })
    }

    @Implement(registryMutationsContract.listOperations)
    listOperations() {
        return procedure(registryMutationsContract.listOperations)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.listOperations(input.query ?? {})
            })
    }

    @Implement(registryMutationsContract.getOperation)
    getOperation() {
        return procedure(registryMutationsContract.getOperation)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.getOperation(input.params.id)
            })
    }

    @Implement(registryMutationsContract.listPolicies)
    listPolicies() {
        return procedure(registryMutationsContract.listPolicies)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.listPolicies(input.query ?? {})
            })
    }

    @Implement(registryMutationsContract.createPolicy)
    createPolicy() {
        return procedure(registryMutationsContract.createPolicy)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.createPolicy(input)
            })
    }

    @Implement(registryMutationsContract.updatePolicy)
    updatePolicy() {
        return procedure(registryMutationsContract.updatePolicy)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.updatePolicy(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(registryMutationsContract.deletePolicy)
    deletePolicy() {
        return procedure(registryMutationsContract.deletePolicy)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const service = yield* RegistryMutationsService
                return yield* service.deletePolicy(input.params.id)
            })
    }
}
