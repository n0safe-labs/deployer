import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffActivityContract } from '@deployer/bff-contracts/modules/activity'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BffActivityService } from '../services/activity.service'

const DELEGATED =
    'the project service decides who may read the feed and watch a resource; the BFF forwards the caller claim and adds only display enrichment'

/**
 * Activity and watches at the edge (D05). No `record` procedure exists here
 * by design — see the service docs.
 */
@Controller()
export class BffActivityController {
    @Implement(bffActivityContract.list)
    list() {
        return procedure(bffActivityContract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const activity = yield* BffActivityService
                return yield* activity.list(
                    input.query,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffActivityContract.watches.list)
    watchesList() {
        return procedure(bffActivityContract.watches.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const activity = yield* BffActivityService
                return yield* activity.watchesList(
                    input.query ?? {},
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffActivityContract.watches.watch)
    watchesWatch() {
        return procedure(bffActivityContract.watches.watch)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const activity = yield* BffActivityService
                return yield* activity.watch(
                    input,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffActivityContract.watches.unwatch)
    watchesUnwatch() {
        return procedure(bffActivityContract.watches.unwatch)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const activity = yield* BffActivityService
                return yield* activity.unwatch(
                    input,
                    context.auth.requireAuth().user.id
                )
            })
    }
}
