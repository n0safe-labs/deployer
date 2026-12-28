import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { fleetInternalContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { InternalWritesRepository } from '../repositories/internal-writes.repository'
import { IngressInternalWritesService } from '../services/ingress-internal-writes.service'

const DELEGATED_REASON =
    'fleet owns deployment rules, preview environments, registries and Traefik route config; peer tiers write them through this system-actor contract scoped to audience fleet'

/**
 * Peer-only internal writes over fleet-owned aggregates.
 *
 * ── WHY THESE HANDLERS ARE NOT ON `fleetServiceContract` ────────────────────
 * They write tables and ingress files fleet owns, or orchestrate fleet's
 * Traefik sync, and require a signed system-actor claim with audience `fleet`.
 */
@Controller()
export class InternalWritesInternalController {
    @Implement(fleetInternalContract.createDeploymentRule)
    createDeploymentRule() {
        return procedure(fleetInternalContract.createDeploymentRule)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.createDeploymentRule(input)
            })
    }

    @Implement(fleetInternalContract.updateDeploymentRule)
    updateDeploymentRule() {
        return procedure(fleetInternalContract.updateDeploymentRule)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.updateDeploymentRule(input)
            })
    }

    @Implement(fleetInternalContract.deleteDeploymentRule)
    deleteDeploymentRule() {
        return procedure(fleetInternalContract.deleteDeploymentRule)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.deleteDeploymentRule(input)
            })
    }

    @Implement(fleetInternalContract.previewReattachDeployments)
    previewReattachDeployments() {
        return procedure(fleetInternalContract.previewReattachDeployments)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.previewReattachDeployments(input)
            })
    }

    @Implement(fleetInternalContract.previewTouchAccess)
    previewTouchAccess() {
        return procedure(fleetInternalContract.previewTouchAccess)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.previewTouchAccess(input)
            })
    }

    @Implement(fleetInternalContract.previewDeactivateByFullDomain)
    previewDeactivateByFullDomain() {
        return procedure(
            fleetInternalContract.previewDeactivateByFullDomain
        )
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.previewDeactivateByFullDomain(input)
            })
    }

    @Implement(fleetInternalContract.createRegistryCredential)
    createRegistryCredential() {
        return procedure(fleetInternalContract.createRegistryCredential)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.createRegistryCredential(input)
            })
    }

    @Implement(fleetInternalContract.updateRegistryCredential)
    updateRegistryCredential() {
        return procedure(fleetInternalContract.updateRegistryCredential)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const writes = yield* InternalWritesRepository
                return yield* writes.updateRegistryCredential(input)
            })
    }

    @Implement(fleetInternalContract.ingressSyncServiceRoutes)
    ingressSyncServiceRoutes() {
        return procedure(fleetInternalContract.ingressSyncServiceRoutes)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const ingress = yield* IngressInternalWritesService
                return yield* ingress.syncServiceRoutes(input)
            })
    }

    @Implement(fleetInternalContract.ingressProvisionTlsCertificate)
    ingressProvisionTlsCertificate() {
        return procedure(
            fleetInternalContract.ingressProvisionTlsCertificate
        )
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const ingress = yield* IngressInternalWritesService
                return yield* ingress.provisionTlsCertificate(input)
            })
    }

    @Implement(fleetInternalContract.ingressCreateServiceConfiguration)
    ingressCreateServiceConfiguration() {
        return procedure(
            fleetInternalContract.ingressCreateServiceConfiguration
        )
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const ingress = yield* IngressInternalWritesService
                return yield* ingress.createServiceConfiguration(input)
            })
    }

    @Implement(fleetInternalContract.ingressSyncServiceConfiguration)
    ingressSyncServiceConfiguration() {
        return procedure(
            fleetInternalContract.ingressSyncServiceConfiguration
        )
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const ingress = yield* IngressInternalWritesService
                return yield* ingress.syncServiceConfiguration(input)
            })
    }

    @Implement(fleetInternalContract.ingressHealthStatus)
    ingressHealthStatus() {
        return procedure(fleetInternalContract.ingressHealthStatus)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const ingress = yield* IngressInternalWritesService
                return yield* ingress.healthStatus()
            })
    }

    @Implement(fleetInternalContract.ingressDeleteServiceConfigs)
    ingressDeleteServiceConfigs() {
        return procedure(fleetInternalContract.ingressDeleteServiceConfigs)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const ingress = yield* IngressInternalWritesService
                return yield* ingress.deleteServiceConfigs(input)
            })
    }
}
