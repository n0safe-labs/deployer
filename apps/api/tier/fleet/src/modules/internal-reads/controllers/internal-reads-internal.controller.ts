import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    fleetInternalReadsContract,
    type FleetInternalReadsDeploymentRule,
} from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { TraefikIngressConfigService } from '@deployer/shared/core/modules/traefik/services/traefik-ingress-config/traefik-ingress-config.service'

import { InternalReadsRepository } from '../repositories/internal-reads.repository'

/**
 * Fleet owns these tables; peer tiers read them through this contract with a
 * signed system actor scoped to audience `fleet`.
 */
const DELEGATED_REASON =
    'fleet owns these tables; peer tiers read bounded projections through this system-actor contract scoped to audience fleet'

type DeploymentRule = FleetInternalReadsDeploymentRule

/**
 * Peer-only bounded reads over fleet-owned tables.
 */
@Controller()
export class InternalReadsInternalController {
    @Implement(fleetInternalReadsContract.deploymentRulesByProject)
    deploymentRulesByProject() {
        return procedure(fleetInternalReadsContract.deploymentRulesByProject)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                const rules = yield* reads.deploymentRulesByProject(
                    input.projectId
                )
                return {
                    rules: rules.map(
                        (rule): DeploymentRule => ({
                            ...rule,
                            event: rule.event as DeploymentRule['event'],
                            action: rule.action as DeploymentRule['action'],
                        })
                    ),
                }
            })
    }

    @Implement(fleetInternalReadsContract.deploymentRulesByIds)
    deploymentRulesByIds() {
        return procedure(fleetInternalReadsContract.deploymentRulesByIds)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                const rules = yield* reads.deploymentRulesByIds(input.ids)
                return {
                    rules: rules.map(
                        (rule): DeploymentRule => ({
                            ...rule,
                            event: rule.event as DeploymentRule['event'],
                            action: rule.action as DeploymentRule['action'],
                        })
                    ),
                }
            })
    }

    @Implement(fleetInternalReadsContract.activeLanePublications)
    activeLanePublications() {
        return procedure(fleetInternalReadsContract.activeLanePublications)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const reads = yield* InternalReadsRepository
                const publications = yield* reads.activeLanePublications()
                return { publications }
            })
    }

    @Implement(fleetInternalReadsContract.nodePublicAddress)
    nodePublicAddress() {
        return procedure(fleetInternalReadsContract.nodePublicAddress)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const reads = yield* InternalReadsRepository
                return { publicAddress: yield* reads.nodePublicAddress() }
            })
    }

    @Implement(fleetInternalReadsContract.activePreviews)
    activePreviews() {
        return procedure(fleetInternalReadsContract.activePreviews)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const reads = yield* InternalReadsRepository
                return { previews: yield* reads.activePreviews() }
            })
    }

    @Implement(fleetInternalReadsContract.previewsByDeploymentIds)
    previewsByDeploymentIds() {
        return procedure(fleetInternalReadsContract.previewsByDeploymentIds)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                return {
                    previews: yield* reads.previewsByDeploymentIds(
                        input.deploymentIds
                    ),
                }
            })
    }

    @Implement(fleetInternalReadsContract.resourceOwnership)
    resourceOwnership() {
        return procedure(fleetInternalReadsContract.resourceOwnership)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                return {
                    rows: yield* reads.resourceOwnership(
                        input.resourceKind,
                        input.resourceKeys
                    ),
                }
            })
    }

    @Implement(fleetInternalReadsContract.registryCredentials)
    registryCredentials() {
        return procedure(fleetInternalReadsContract.registryCredentials)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                return { rows: yield* reads.registryCredentials(input) }
            })
    }

    @Implement(fleetInternalReadsContract.githubApps)
    githubApps() {
        return procedure(fleetInternalReadsContract.githubApps)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                const apps = yield* reads.githubApps(input)
                return {
                    apps: apps.map((app) => ({
                        ...app,
                        providerAppId: app.id,
                    })),
                }
            })
    }

    @Implement(fleetInternalReadsContract.gitlabApps)
    gitlabApps() {
        return procedure(fleetInternalReadsContract.gitlabApps)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                return { apps: yield* reads.gitlabApps(input) }
            })
    }

    @Implement(fleetInternalReadsContract.giteaApps)
    giteaApps() {
        return procedure(fleetInternalReadsContract.giteaApps)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                return { apps: yield* reads.giteaApps(input) }
            })
    }

    @Implement(fleetInternalReadsContract.ingressDynamicConfig)
    ingressDynamicConfig() {
        return procedure(fleetInternalReadsContract.ingressDynamicConfig)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const config = yield* TraefikIngressConfigService
                return { config: yield* config.buildDynamicConfig() }
            })
    }

    @Implement(fleetInternalReadsContract.bitbucketApps)
    bitbucketApps() {
        return procedure(fleetInternalReadsContract.bitbucketApps)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const reads = yield* InternalReadsRepository
                const apps = yield* reads.bitbucketApps(input)
                return {
                    apps: apps.map((app) => ({
                        ...app,
                        authType: app.authType as
                            | 'app_password'
                            | 'access_token',
                    })),
                }
            })
    }
}
