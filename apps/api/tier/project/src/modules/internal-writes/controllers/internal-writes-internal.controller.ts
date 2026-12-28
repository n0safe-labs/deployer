import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { projectInternalContract } from '@deployer/project-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { InternalWritesRepository } from '../repositories/internal-writes.repository'

/**
 * Project owns domain certificates, project domains and service domain
 * mappings. Peers write or read those rows through this peer contract instead
 * of opening project's tables; the signed system actor is scoped to audience
 * `project`.
 */
const DELEGATED_REASON =
    'project owns domain certificates, project domains and service domain mappings; peers read and write these project-owned rows through this peer contract, and the system actor is scoped to audience project'

@Controller()
export class InternalWritesInternalController {
    @Implement(projectInternalContract.listDomainCertificates)
    listDomainCertificates() {
        return procedure(projectInternalContract.listDomainCertificates)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalWritesRepository
                return yield* repository.listDomainCertificates()
            })
    }

    @Implement(projectInternalContract.findDomainCertificate)
    findDomainCertificate() {
        return procedure(projectInternalContract.findDomainCertificate)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalWritesRepository
                return yield* repository.findDomainCertificate(input)
            })
    }

    @Implement(projectInternalContract.upsertDomainCertificate)
    upsertDomainCertificate() {
        return procedure(projectInternalContract.upsertDomainCertificate)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalWritesRepository
                return yield* repository.upsertDomainCertificate(input)
            })
    }

    @Implement(projectInternalContract.domainCertificatesByDomainId)
    domainCertificatesByDomainId() {
        return procedure(projectInternalContract.domainCertificatesByDomainId)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalWritesRepository
                return yield* repository.domainCertificatesByDomainId(input)
            })
    }

    @Implement(projectInternalContract.promotePreviewMapping)
    promotePreviewMapping() {
        return procedure(projectInternalContract.promotePreviewMapping)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalWritesRepository
                return yield* repository.promotePreviewMapping(input)
            })
    }
}
