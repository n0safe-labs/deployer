import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffStacksContract } from '@deployer/bff-contracts/modules/containers/stacks'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { StacksService } from '../services/stacks.service'

/**
 * Compose stack lifecycle screen surface (`/stacks`).
 *
 * Access is delegated for every procedure: the runtime service owns tenant and
 * project membership checks and decides what this caller may read or change.
 * The BFF forwards the caller's credentials, the exact validated input and any
 * Idempotency-Key header; typed runtime refusals propagate untouched.
 */
const DELEGATED =
    'the runtime service proves project membership and owns the compose stack lifecycle, idempotency and runtime dep checks; the BFF forwards the credentials and exact input'

@Controller()
export class StacksController {
    @Implement(bffStacksContract.list)
    list() {
        return procedure(bffStacksContract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.list(input)
            })
    }

    @Implement(bffStacksContract.get)
    get() {
        return procedure(bffStacksContract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.get(input)
            })
    }

    @Implement(bffStacksContract.create)
    create() {
        return procedure(bffStacksContract.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.create(input)
            })
    }

    @Implement(bffStacksContract.adopt)
    adopt() {
        return procedure(bffStacksContract.adopt)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.adopt(input)
            })
    }

    @Implement(bffStacksContract.update)
    update() {
        return procedure(bffStacksContract.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.update(input)
            })
    }

    @Implement(bffStacksContract.up)
    up() {
        return procedure(bffStacksContract.up)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.up(input)
            })
    }

    @Implement(bffStacksContract.down)
    down() {
        return procedure(bffStacksContract.down)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.down(input)
            })
    }

    @Implement(bffStacksContract.redeploy)
    redeploy() {
        return procedure(bffStacksContract.redeploy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.redeploy(input)
            })
    }

    @Implement(bffStacksContract.status)
    status() {
        return procedure(bffStacksContract.status)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.status(input)
            })
    }

    @Implement(bffStacksContract.logs)
    logs() {
        return procedure(bffStacksContract.logs)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.logs(input)
            })
    }

    @Implement(bffStacksContract.operations)
    operations() {
        return procedure(bffStacksContract.operations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.operations(input)
            })
    }

    @Implement(bffStacksContract.gitSync)
    gitSync() {
        return procedure(bffStacksContract.gitSync)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const stacks = yield* StacksService
                return yield* stacks.gitSync(input)
            })
    }
}
