import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffCommentsContract } from '@deployer/bff-contracts/modules/comments'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BffCommentsService } from '../services/comments.service'

const DELEGATED =
    'the project service decides who may read or change a comment; the BFF forwards the caller claim and gates only project-less incident visibility, which it alone can see'

/**
 * Comments at the edge (D05). The project tier owns every rule; this surface
 * forwards the caller and adds `canEdit`/`canDelete` (see the service docs).
 */
@Controller()
export class BffCommentsController {
    @Implement(bffCommentsContract.list)
    list() {
        return procedure(bffCommentsContract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const comments = yield* BffCommentsService
                return yield* comments.list(
                    input.query,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffCommentsContract.create)
    create() {
        return procedure(bffCommentsContract.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const comments = yield* BffCommentsService
                return yield* comments.create(
                    input,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffCommentsContract.update)
    update() {
        return procedure(bffCommentsContract.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const comments = yield* BffCommentsService
                return yield* comments.update(
                    input.params.commentId,
                    input.body,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffCommentsContract.remove)
    remove() {
        return procedure(bffCommentsContract.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const comments = yield* BffCommentsService
                return yield* comments.remove(
                    input.params.commentId,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffCommentsContract.history)
    history() {
        return procedure(bffCommentsContract.history)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const comments = yield* BffCommentsService
                return yield* comments.history(
                    input.params.commentId,
                    context.auth.requireAuth().user.id
                )
            })
    }
}
