import { Context, Effect } from 'effect'

import {
    PROJECT_TRANSFER_LIMITS,
    projectTransferContract as projectServiceTransferContract,
    type ProjectTransferCloneInput,
    type ProjectTransferFormat,
    type ProjectTransferImportInput,
    type ProjectTransferMoveGroupInput,
    type ProjectTransferMoveServiceInput,
} from '@deployer/project-contracts/modules/project-transfer/index'
import { ServiceClients } from '@deployer/shared/server'

import { ProjectTransferOversizeError } from '../projects.errors'

/**
 * FEAT-089 at the edge.
 *
 * The project service owns the document, the checksum, the transaction and every
 * access decision. The BFF bounds the upload before it crosses the network and
 * forwards the caller's credentials onto the owner's procedure. It holds no rule
 * of its own about what an import may contain.
 */
class ProjectsTransferServiceImpl {
    exportProject(projectId: string, format: ProjectTransferFormat) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.bindEffect(
                'project',
                projectServiceTransferContract
            )
            return yield* project.exportProject({
                params: { projectId },
                query: { format },
            })
        })
    }

    previewImport(input: ProjectTransferImportInput) {
        return Effect.gen({ self: this }, function* () {
            yield* assertUploadSize(input.content)
            const clients = yield* ServiceClients
            const project = clients.bindEffect(
                'project',
                projectServiceTransferContract
            )
            return yield* project.previewImport(input)
        })
    }

    importProject(input: ProjectTransferImportInput) {
        return Effect.gen({ self: this }, function* () {
            yield* assertUploadSize(input.content)
            const clients = yield* ServiceClients
            const project = clients.bindEffect(
                'project',
                projectServiceTransferContract
            )
            return yield* project.importProject(input)
        })
    }

    cloneProject(projectId: string, input: ProjectTransferCloneInput) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.bindEffect(
                'project',
                projectServiceTransferContract
            )
            return yield* project.cloneProject({
                params: { projectId },
                body: input,
            })
        })
    }

    moveService(serviceId: string, input: ProjectTransferMoveServiceInput) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.bindEffect(
                'project',
                projectServiceTransferContract
            )
            return yield* project.moveService({
                params: { serviceId },
                body: input,
            })
        })
    }

    moveGroup(groupId: string, input: ProjectTransferMoveGroupInput) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.bindEffect(
                'project',
                projectServiceTransferContract
            )
            return yield* project.moveGroup({
                params: { groupId },
                body: input,
            })
        })
    }
}

/** A body that has already crossed the edge is too late to bound. */
function assertUploadSize(
    content: string
): Effect.Effect<void, ProjectTransferOversizeError> {
    const bytes = Buffer.byteLength(content, 'utf8')
    return bytes > PROJECT_TRANSFER_LIMITS.maxBytes
        ? Effect.fail(
              new ProjectTransferOversizeError({
                  bytes,
                  limit: PROJECT_TRANSFER_LIMITS.maxBytes,
              })
          )
        : Effect.void
}

export type ProjectsTransferServiceShape = ProjectsTransferServiceImpl

export class ProjectsTransferService extends Context.Service<
    ProjectsTransferService,
    ProjectsTransferServiceShape
>()('bff/ProjectsTransferService') {
    static readonly live = ProjectsTransferServiceImpl
}
