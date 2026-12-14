import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ProjectsTransferService } from '../services/projects-transfer.service'

const DELEGATED =
    'the project service decides who may export, import, clone or move: it proves read on the source and manage on the target after resolving the ids from the body'

/** FEAT-089's console surface. Every rule is the project service's. */
@Controller()
export class ProjectsTransferController {
    @Implement(bffContract.projects.transfer.export)
    exportProject() {
        return procedure(bffContract.projects.transfer.export)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const transfer = yield* ProjectsTransferService
                return yield* transfer.exportProject(
                    input.params.projectId,
                    input.query.format
                )
            })
    }

    @Implement(bffContract.projects.transfer.previewImport)
    previewImport() {
        return procedure(bffContract.projects.transfer.previewImport)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const transfer = yield* ProjectsTransferService
                return yield* transfer.previewImport(input)
            })
    }

    @Implement(bffContract.projects.transfer.import)
    importProject() {
        return procedure(bffContract.projects.transfer.import)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const transfer = yield* ProjectsTransferService
                return yield* transfer.importProject(input)
            })
    }

    @Implement(bffContract.projects.transfer.clone)
    cloneProject() {
        return procedure(bffContract.projects.transfer.clone)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const transfer = yield* ProjectsTransferService
                return yield* transfer.cloneProject(
                    input.params.projectId,
                    input.body
                )
            })
    }

    @Implement(bffContract.projects.transfer.moveService)
    moveService() {
        return procedure(bffContract.projects.transfer.moveService)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const transfer = yield* ProjectsTransferService
                return yield* transfer.moveService(
                    input.params.serviceId,
                    input.body
                )
            })
    }

    @Implement(bffContract.projects.transfer.moveGroup)
    moveGroup() {
        return procedure(bffContract.projects.transfer.moveGroup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const transfer = yield* ProjectsTransferService
                return yield* transfer.moveGroup(
                    input.params.groupId,
                    input.body
                )
            })
    }
}
