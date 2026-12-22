import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { projectTimeMachineContract } from '@deployer/project-contracts/modules/config-history'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { ProjectTimeMachineService } from '../services/project-time-machine.service'

const DEFERRED =
    'the time machine is project-scoped; its handlers prove project membership on the authenticated projectId and never trust a caller-supplied organization'

/**
 * The project-wide time machine surface (I05-5).
 *
 * Every procedure authenticates with `requireAuth()` and declares exactly ONE
 * access middleware (`accessDeferred`). The service proves the project grant
 * (read for list/get/diff/preview, admin for capture/restore) with the same
 * `assertProjectAccess` policy the rest of svc-project uses, and the tenant is
 * taken from the request context, never from input.
 */
@Controller()
export class ProjectTimeMachineController {
    @Implement(projectTimeMachineContract.capture)
    capture() {
        return procedure(projectTimeMachineContract.capture)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const service = yield* ProjectTimeMachineService
                return yield* service.captureSnapshot(
                    input.projectId,
                    actor.userId,
                    { source: input.source, note: input.note ?? null }
                )
            })
    }

    @Implement(projectTimeMachineContract.list)
    list() {
        return procedure(projectTimeMachineContract.list)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const service = yield* ProjectTimeMachineService
                return yield* service.listSnapshots(
                    input.projectId,
                    actor.userId,
                    input.limit
                )
            })
    }

    @Implement(projectTimeMachineContract.get)
    get() {
        return procedure(projectTimeMachineContract.get)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const service = yield* ProjectTimeMachineService
                return yield* service.getSnapshot(
                    input.projectId,
                    input.snapshotId,
                    actor.userId
                )
            })
    }

    @Implement(projectTimeMachineContract.diff)
    diff() {
        return procedure(projectTimeMachineContract.diff)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const service = yield* ProjectTimeMachineService
                return yield* service.diffAt(
                    input.projectId,
                    {
                        snapshotId: input.snapshotId,
                        at: input.at,
                    },
                    actor.userId
                )
            })
    }

    @Implement(projectTimeMachineContract.previewRestore)
    previewRestore() {
        return procedure(projectTimeMachineContract.previewRestore)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const service = yield* ProjectTimeMachineService
                return yield* service.previewRestore(
                    input.projectId,
                    input.snapshotId,
                    actor.userId
                )
            })
    }

    @Implement(projectTimeMachineContract.restore)
    restore() {
        return procedure(projectTimeMachineContract.restore)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const service = yield* ProjectTimeMachineService
                return yield* service.restore(
                    input.projectId,
                    input.snapshotId,
                    { confirm: input.confirm },
                    actor.userId
                )
            })
    }

    @Implement(projectTimeMachineContract.restorePoints)
    restorePoints() {
        return procedure(projectTimeMachineContract.restorePoints)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const service = yield* ProjectTimeMachineService
                return yield* service.listRestorePoints(
                    input.projectId,
                    actor.userId,
                    input.limit
                )
            })
    }
}
