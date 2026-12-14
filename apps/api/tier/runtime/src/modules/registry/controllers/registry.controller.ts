import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { embeddedRegistryContract } from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Registry } from '../registry.resources'
import { EmbeddedRegistry } from '../services/embedded-registry.service'
import { RegistryGarbageCollection } from '../services/registry-gc.service'

/** A registry carries credentials and schedules platform infrastructure: operators only. */
const REGISTRY_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

/**
 * FEAT-043 — the embedded OCI registry control surface.
 *
 * The status and probe are reads, but both still need the platform role: this endpoint answers for
 * a platform service and its mesh address, not for a tenant resource. Mutations name their write
 * capability explicitly; the password never crosses this boundary in either direction.
 */
@Controller()
export class RegistryController {
    @Implement(embeddedRegistryContract.status)
    status() {
        return procedure(embeddedRegistryContract.status)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* () {
                const registry = yield* EmbeddedRegistry
                return yield* registry.status()
            })
    }

    @Implement(embeddedRegistryContract.enable)
    enable() {
        return procedure(embeddedRegistryContract.enable)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* () {
                const registry = yield* EmbeddedRegistry
                return yield* registry.enable()
            })
    }

    @Implement(embeddedRegistryContract.disable)
    disable() {
        return procedure(embeddedRegistryContract.disable)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* () {
                const registry = yield* EmbeddedRegistry
                return yield* registry.disable()
            })
    }

    @Implement(embeddedRegistryContract.rotate)
    rotate() {
        return procedure(embeddedRegistryContract.rotate)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* () {
                const registry = yield* EmbeddedRegistry
                return yield* registry.rotateCredentials()
            })
    }

    @Implement(embeddedRegistryContract.test)
    test() {
        return procedure(embeddedRegistryContract.test)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* () {
                const registry = yield* EmbeddedRegistry
                return yield* registry.testConnection()
            })
    }

    @Implement(embeddedRegistryContract.gc)
    gc() {
        return procedure(embeddedRegistryContract.gc)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(REGISTRY_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const gc = yield* RegistryGarbageCollection
                return yield* gc.run(input)
            })
    }
}
