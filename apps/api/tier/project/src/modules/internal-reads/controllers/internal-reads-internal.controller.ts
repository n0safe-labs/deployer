import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { projectInternalReadsContract } from '@deployer/project-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { InternalReadsRepository } from '../repositories/internal-reads.repository'

/**
 * Project owns services, projects, environments, groups, domains and templates.
 * Peers read those project-owned rows through this peer contract instead of
 * opening the tables directly; the signed system actor is scoped to audience
 * `project`.
 */
const DELEGATED_REASON =
    'project owns services, projects, environments, groups, domains and templates; peers read these project-owned rows through this peer contract, and the system actor is scoped to audience project'

@Controller()
export class InternalReadsInternalController {
    @Implement(projectInternalReadsContract.serviceRefs)
    serviceRefs() {
        return procedure(projectInternalReadsContract.serviceRefs)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.serviceRefs(input)
            })
    }

    @Implement(projectInternalReadsContract.projectRefs)
    projectRefs() {
        return procedure(projectInternalReadsContract.projectRefs)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.projectRefs(input)
            })
    }

    @Implement(projectInternalReadsContract.runtimeDeploymentSeed)
    runtimeDeploymentSeed() {
        return procedure(projectInternalReadsContract.runtimeDeploymentSeed)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.runtimeDeploymentSeed(input)
            })
    }

    @Implement(projectInternalReadsContract.runtimeEnvironmentContext)
    runtimeEnvironmentContext() {
        return procedure(
            projectInternalReadsContract.runtimeEnvironmentContext
        )
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.runtimeEnvironmentContext(input)
            })
    }

    @Implement(projectInternalReadsContract.runtimeEnvironmentTriggers)
    runtimeEnvironmentTriggers() {
        return procedure(
            projectInternalReadsContract.runtimeEnvironmentTriggers
        )
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.runtimeEnvironmentTriggers(input)
            })
    }

    @Implement(projectInternalReadsContract.runtimeEnvironmentVariables)
    runtimeEnvironmentVariables() {
        return procedure(
            projectInternalReadsContract.runtimeEnvironmentVariables
        )
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.runtimeEnvironmentVariables(input)
            })
    }

    @Implement(projectInternalReadsContract.runtimeServiceDependencies)
    runtimeServiceDependencies() {
        return procedure(
            projectInternalReadsContract.runtimeServiceDependencies
        )
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.runtimeServiceDependencies(input)
            })
    }

    @Implement(projectInternalReadsContract.projectServices)
    projectServices() {
        return procedure(projectInternalReadsContract.projectServices)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.projectServices(input)
            })
    }

    @Implement(projectInternalReadsContract.serviceComposeReview)
    serviceComposeReview() {
        return procedure(projectInternalReadsContract.serviceComposeReview)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.serviceComposeReview(input)
            })
    }

    @Implement(projectInternalReadsContract.serviceEnvironmentApproval)
    serviceEnvironmentApproval() {
        return procedure(
            projectInternalReadsContract.serviceEnvironmentApproval
        )
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.serviceEnvironmentApproval(input)
            })
    }

    @Implement(projectInternalReadsContract.projectAccess)
    projectAccess() {
        return procedure(projectInternalReadsContract.projectAccess)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.projectAccess(input)
            })
    }

    @Implement(projectInternalReadsContract.environmentProjectId)
    environmentProjectId() {
        return procedure(projectInternalReadsContract.environmentProjectId)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.environmentProjectId(input)
            })
    }

    @Implement(projectInternalReadsContract.userOwnedResources)
    userOwnedResources() {
        return procedure(projectInternalReadsContract.userOwnedResources)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.userOwnedResources(input)
            })
    }

    @Implement(projectInternalReadsContract.userExportMemberships)
    userExportMemberships() {
        return procedure(projectInternalReadsContract.userExportMemberships)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.userExportMemberships(input)
            })
    }

    @Implement(projectInternalReadsContract.serviceHealthRefs)
    serviceHealthRefs() {
        return procedure(projectInternalReadsContract.serviceHealthRefs)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.serviceHealthRefs(input)
            })
    }

    @Implement(projectInternalReadsContract.fleetRoutingPolicies)
    fleetRoutingPolicies() {
        return procedure(projectInternalReadsContract.fleetRoutingPolicies)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.fleetRoutingPolicies(input)
            })
    }

    @Implement(projectInternalReadsContract.previewGraph)
    previewGraph() {
        return procedure(projectInternalReadsContract.previewGraph)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.previewGraph(input)
            })
    }

    @Implement(projectInternalReadsContract.verifiedDomains)
    verifiedDomains() {
        return procedure(projectInternalReadsContract.verifiedDomains)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalReadsRepository
                return yield* repository.verifiedDomains()
            })
    }

    @Implement(projectInternalReadsContract.verifiedDomainMappings)
    verifiedDomainMappings() {
        return procedure(projectInternalReadsContract.verifiedDomainMappings)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalReadsRepository
                return yield* repository.verifiedDomainMappings()
            })
    }

    @Implement(projectInternalReadsContract.serviceDomainUrls)
    serviceDomainUrls() {
        return procedure(projectInternalReadsContract.serviceDomainUrls)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.serviceDomainUrls(input)
            })
    }

    @Implement(projectInternalReadsContract.environmentRefs)
    environmentRefs() {
        return procedure(projectInternalReadsContract.environmentRefs)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.environmentRefs(input)
            })
    }

    @Implement(projectInternalReadsContract.serviceCatalog)
    serviceCatalog() {
        return procedure(projectInternalReadsContract.serviceCatalog)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.serviceCatalog(input)
            })
    }

    @Implement(projectInternalReadsContract.secretReferenceFacts)
    secretReferenceFacts() {
        return procedure(projectInternalReadsContract.secretReferenceFacts)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.secretReferenceFacts(input)
            })
    }

    @Implement(projectInternalReadsContract.serviceDeployHook)
    serviceDeployHook() {
        return procedure(projectInternalReadsContract.serviceDeployHook)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.serviceDeployHook(input)
            })
    }

    @Implement(projectInternalReadsContract.projectMembers)
    projectMembers() {
        return procedure(projectInternalReadsContract.projectMembers)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository.projectMembers(input)
            })
    }

    @Implement(projectInternalReadsContract.encryptedColumnKeyCounts)
    encryptedColumnKeyCounts() {
        return procedure(projectInternalReadsContract.encryptedColumnKeyCounts)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalReadsRepository
                return yield* repository.encryptedColumnKeyCounts()
            })
    }
}
