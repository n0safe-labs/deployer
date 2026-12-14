import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { projectTransferContract } from '@deployer/project-contracts/modules/project-transfer/index'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { ProjectTransferService } from './service'

const DELEGATED =
    'the transfer service proves project access for whichever projects the document names: read for export/preview, manage for import/clone/move, and manage on BOTH projects for a move'

/**
 * FEAT-089's oRPC surface.
 *
 * Every procedure is delegated: the target can be a body-supplied project, and
 * the read/manage decision depends on whether it is an existing project or a
 * new one. The service makes that decision against the real rows and the
 * caller's collaborator record; the controller only forwards the actor.
 */
@Controller()
export class ProjectTransferController {
    @Implement(projectTransferContract.exportProject)
    exportProject() {
        return procedure(projectTransferContract.exportProject)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* ProjectTransferService
                return yield* service.exportProject(
                    input.params.projectId,
                    actorFromContext(context).userId,
                    input.query.format
                )
            })
    }

    @Implement(projectTransferContract.previewImport)
    previewImport() {
        return procedure(projectTransferContract.previewImport)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* ProjectTransferService
                return yield* service.previewImport(
                    input,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectTransferContract.importProject)
    importProject() {
        return procedure(projectTransferContract.importProject)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* ProjectTransferService
                return yield* service.importProject(
                    input,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectTransferContract.cloneProject)
    cloneProject() {
        return procedure(projectTransferContract.cloneProject)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* ProjectTransferService
                return yield* service.cloneProject(
                    input.params.projectId,
                    input.body,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectTransferContract.moveService)
    moveService() {
        return procedure(projectTransferContract.moveService)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* ProjectTransferService
                return yield* service.moveService(
                    input.params.serviceId,
                    input.body,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectTransferContract.moveGroup)
    moveGroup() {
        return procedure(projectTransferContract.moveGroup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* ProjectTransferService
                return yield* service.moveGroup(
                    input.params.groupId,
                    input.body,
                    actorFromContext(context).userId
                )
            })
    }
}
