/**
 * Container Registry Controller (CLUSTER-050)
 *
 * CRUD for the registry credentials deployments pull from and push to. Reads return no secret: the
 * contract's read model has no password field, so a credential cannot leak through this surface.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { providersContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Registry } from '@/core/access/fleet.resources'

import { RegistriesService } from '../services/registries.service'

/** A registry carries a token: creating, patching or deleting one is an operational act. */
const REGISTRY_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class RegistriesController {
    @Implement(providersContract.registry.list)
    list() {
        return procedure(providersContract.registry.list)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* () {
                const registries = yield* RegistriesService
                return { registries: yield* registries.list() }
            })
    }

    @Implement(providersContract.registry.create)
    create() {
        return procedure(providersContract.registry.create)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.create(input)
            })
    }

    @Implement(providersContract.registry.update)
    update() {
        return procedure(providersContract.registry.update)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.update(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(providersContract.registry.delete)
    delete() {
        return procedure(providersContract.registry.delete)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.remove(input.params.id)
            })
    }

    @Implement(providersContract.registry.checkConnection)
    checkConnection() {
        return procedure(providersContract.registry.checkConnection)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.checkConnection(input.params.id)
            })
    }

    @Implement(providersContract.registry.repositories)
    repositories() {
        return procedure(providersContract.registry.repositories)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.repositories(input.query.id, {
                    q: input.query.q,
                    cursor: input.query.cursor,
                    limit: input.query.limit,
                })
            })
    }

    @Implement(providersContract.registry.tags)
    tags() {
        return procedure(providersContract.registry.tags)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.tags(input.query.id, {
                    repository: input.query.repository,
                    cursor: input.query.cursor,
                    limit: input.query.limit,
                })
            })
    }

    @Implement(providersContract.registry.manifest)
    manifest() {
        return procedure(providersContract.registry.manifest)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.manifest(input.query.id, {
                    repository: input.query.repository,
                    reference: input.query.reference,
                })
            })
    }
}
