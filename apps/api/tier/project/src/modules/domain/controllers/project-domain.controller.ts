import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { domainContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { ProjectDomain } from '@project/core/access/project.resources'

import { DomainProjectService } from '../services/domain-project/domain-project.service'

/**
 * Project-domain procedures.
 *
 * Each method binds a contract procedure, takes the actor from the context and
 * delegates to `DomainProjectService` resolved from the module's Effect
 * context. Rules live in the service; the `.effect()` boundary is the request boundary that maps failures.
 */
@Controller()
export class ProjectDomainController {
    @Implement(domainContract.listProjectDomains)
    listProjectDomains() {
        return procedure(domainContract.listProjectDomains)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ProjectDomain.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const domains = yield* DomainProjectService
                return yield* domains.listProjectDomains(input.params)
            })
    }

    @Implement(domainContract.getAvailableDomains)
    getAvailableDomains() {
        return procedure(domainContract.getAvailableDomains)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ProjectDomain.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const domains = yield* DomainProjectService
                return yield* domains.getAvailableDomains(input.params)
            })
    }

    @Implement(domainContract.getAvailableDomainsForService)
    getAvailableDomainsForService() {
        return procedure(domainContract.getAvailableDomainsForService)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ProjectDomain.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const domains = yield* DomainProjectService
                return yield* domains.getAvailableDomainsForService({
                    ...input.params,
                    serviceId: undefined,
                })
            })
    }

    @Implement(domainContract.addProjectDomain)
    addProjectDomain() {
        return procedure(domainContract.addProjectDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ProjectDomain.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainProjectService
                return yield* domains.addProjectDomain(
                    { ...input.params, ...input.body },
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(domainContract.updateProjectDomain)
    updateProjectDomain() {
        return procedure(domainContract.updateProjectDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ProjectDomain.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainProjectService
                return yield* domains.updateProjectDomain(
                    { ...input.params, ...input.body },
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(domainContract.removeProjectDomain)
    removeProjectDomain() {
        return procedure(domainContract.removeProjectDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ProjectDomain.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainProjectService
                return yield* domains.removeProjectDomain({
                    ...input.params,
                    requesterId: actorFromContext(context).userId,
                })
            })
    }

    @Implement(domainContract.verifyProjectDomain)
    verifyProjectDomain() {
        return procedure(domainContract.verifyProjectDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ProjectDomain.can('verify').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainProjectService
                return yield* domains.verifyProjectDomain({
                    ...input.params,
                    requesterId: actorFromContext(context).userId,
                })
            })
    }
}
