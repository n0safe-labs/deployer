import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { commentsContract } from '@deployer/project-contracts/modules/comments/index'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { CommentsService } from '../services/comments.service'

const THREAD_REASON =
    'projectId is optional (a project-less incident thread has no project scope to check a grant on); when present the handler proves project read access in assertProjectAccessWithRole'

const ROW_REASON =
    'the comment row carries its project; the handler loads it and proves read access plus authorship (or authorship-or-admin on remove) before any write'

/**
 * Resource comments (D05).
 *
 * Every procedure defers to the handler (`accessDeferred`, the config-repo
 * precedent): `list`/`create` may name no project at all, and
 * `update`/`remove`/`history` name only a comment id — the project scope
 * does not exist in the input, it exists on the loaded row. The service
 * proves it (`assertProjectAccessWithRole`, authorship, admin level) before
 * any read or write beyond the load itself.
 */
@Controller()
export class CommentsController {
    @Implement(commentsContract.list)
    list() {
        return procedure(commentsContract.list)
            .use(requireAuth())
            .use(accessDeferred(THREAD_REASON))
            .effect(function* ({ input, context }) {
                const comments = yield* CommentsService
                return yield* comments.list(
                    input.query,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(commentsContract.create)
    create() {
        return procedure(commentsContract.create)
            .use(requireAuth())
            .use(accessDeferred(THREAD_REASON))
            .effect(function* ({ input, context }) {
                const comments = yield* CommentsService
                return yield* comments.create(
                    input,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(commentsContract.update)
    update() {
        return procedure(commentsContract.update)
            .use(requireAuth())
            .use(accessDeferred(ROW_REASON))
            .effect(function* ({ input, context }) {
                const comments = yield* CommentsService
                return yield* comments.update(
                    input.params.commentId,
                    input.body,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(commentsContract.remove)
    remove() {
        return procedure(commentsContract.remove)
            .use(requireAuth())
            .use(accessDeferred(ROW_REASON))
            .effect(function* ({ input, context }) {
                const comments = yield* CommentsService
                return yield* comments.remove(
                    input.params.commentId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(commentsContract.history)
    history() {
        return procedure(commentsContract.history)
            .use(requireAuth())
            .use(accessDeferred(ROW_REASON))
            .effect(function* ({ input, context }) {
                const comments = yield* CommentsService
                return yield* comments.history(
                    input.params.commentId,
                    actorFromContext(context).userId
                )
            })
    }
}
