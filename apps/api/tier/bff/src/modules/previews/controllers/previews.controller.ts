import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { previewsBffContract } from '@deployer/bff-contracts/modules/previews'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PreviewsService } from '../services/previews.service'

const DELEGATED =
    'fleet decides who may read or tear down a pull-request preview; the BFF forwards the caller credentials'

/**
 * Pull-request previews for `/previews`.
 *
 * The list and the detail are fleet's read model; the teardown is a delegated
 * destructive action. The BFF adds no rule, so a refusal reaches the person
 * unchanged.
 */
@Controller()
export class PreviewsController {
    @Implement(previewsBffContract.list)
    list() {
        return procedure(previewsBffContract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.list(input.query)
            })
    }

    @Implement(previewsBffContract.get)
    get() {
        return procedure(previewsBffContract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.get(input.params.id)
            })
    }

    @Implement(previewsBffContract.remove)
    remove() {
        return procedure(previewsBffContract.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.remove(input.params.id, input.body)
            })
    }
}
