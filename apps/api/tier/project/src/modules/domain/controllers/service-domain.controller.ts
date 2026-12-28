import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessRequired,
    accessSelf,
    procedure,
} from '@deployer/nest-effect'
import { domainContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'

import { Project, ServiceDomain } from '@project/core/access/project.resources'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { DomainServiceService } from '../services/domain-service/domain-service.service'

/** Service-domain mapping procedures. Rules live in the service. */
@Controller()
export class ServiceDomainController {
    @Implement(domainContract.checkSubdomainAvailability)
    checkSubdomainAvailability() {
        return procedure(domainContract.checkSubdomainAvailability)
            .use(requireAuth())
            .use(
                accessSelf(
                    'the project is known only after loading the project domain; the handler requires read membership on the loaded domain project when the domain exists',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const domains = yield* ProjectDomainRepository
                const domain = yield* domains.findById(input.projectDomainId)
                if (domain) yield* Project.require('read', domain.projectId)
                const service = yield* DomainServiceService
                return yield* service.checkSubdomainAvailability(input)
            })
    }

    @Implement(domainContract.listServiceDomains)
    listServiceDomains() {
        return procedure(domainContract.listServiceDomains)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ServiceDomain.can('read').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input }) {
                const domains = yield* DomainServiceService
                return yield* domains.listServiceDomains(input.params)
            })
    }

    @Implement(domainContract.addServiceDomain)
    addServiceDomain() {
        return procedure(domainContract.addServiceDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ServiceDomain.can('write').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainServiceService
                return yield* domains.addServiceDomain(
                    { ...input.params, ...input.body },
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(domainContract.updateServiceDomain)
    updateServiceDomain() {
        return procedure(domainContract.updateServiceDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ServiceDomain.can('write').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainServiceService
                return yield* domains.updateServiceDomain(
                    { ...input.params, ...input.body },
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(domainContract.setPrimaryServiceDomain)
    setPrimaryServiceDomain() {
        return procedure(domainContract.setPrimaryServiceDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ServiceDomain.can('write').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainServiceService
                return yield* domains.setPrimaryServiceDomain({
                    ...input.params,
                    requesterId: actorFromContext(context).userId,
                })
            })
    }

    @Implement(domainContract.removeServiceDomain)
    removeServiceDomain() {
        return procedure(domainContract.removeServiceDomain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    ServiceDomain.can('write').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const domains = yield* DomainServiceService
                return yield* domains.removeServiceDomain({
                    ...input.params,
                    requesterId: actorFromContext(context).userId,
                })
            })
    }
}
