import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { briefContract } from '@deployer/bff-contracts/modules/brief'
import { accessSelf, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BriefService } from '../services/brief.service'

const SELF_REASON =
    "the brief and its last-seen mark are per operator: keyed by the caller's own id, taken from the session and never from the request"

/**
 * The operator brief (E05): the deltas since the caller's last visit, and
 * the ack that advances the mark.
 *
 * Both procedures are self-scoped — the mark belongs to the caller and the
 * id comes from the session, never from the request. `ack` takes no client
 * time: the server stamps the mark, so a stale client can neither rewind
 * nor fast-forward it.
 */
@Controller()
export class BriefController {
    @Implement(briefContract.get)
    get() {
        return procedure(briefContract.get)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const brief = yield* BriefService
                return yield* brief.get(context.auth.requireAuth().user.id)
            })
    }

    @Implement(briefContract.ack)
    ack() {
        return procedure(briefContract.ack)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const brief = yield* BriefService
                return yield* brief.ack(context.auth.requireAuth().user.id)
            })
    }
}
