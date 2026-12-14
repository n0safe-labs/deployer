import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BoardService } from '../services/board.service'

/**
 * `GET /v2/board` — the dashboard's home screen.
 *
 * The contract's router already carries the `/v2` prefix and the `/board` path, so
 * the decorator names the procedure and nothing else: the URL is written once.
 *
 * Access is delegated: the BFF composes the runtime's deployments and the inbox's
 * derived rows, and each of those enforces what this caller may see. The per-user
 * state in the inbox is keyed by the session's own id, never taken from the request.
 */
@Controller()
export class BoardController {
    @Implement(bffContract.board.get)
    get() {
        return procedure(bffContract.board.get)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ context }) {
                const board = yield* BoardService
                return yield* board.compose(context.auth.requireAuth().user.id)
            })
    }
}
