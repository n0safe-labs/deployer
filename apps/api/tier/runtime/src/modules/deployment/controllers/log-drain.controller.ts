import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { logDrainContract } from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { LogDrainService } from '../log-drains/log-drain/log-drain.service'

/** Outbound log drains are platform configuration: only a platform administrator may see or change them. */
const LOG_DRAIN_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the runtime owns the drain rows, the encrypted headers/token, the delivery queue and the live test; the BFF forwards the caller and re-checks the platform role'

/**
 * `/settings/log-drains` — only a platform administrator.
 *
 * Every procedure is gated here AND in the BFF: a BFF mistake cannot widen the runtime
 * surface, and a runtime mistake cannot be reached without a session. The runtime
 * re-validates the URL, headers and filters; the controller adds no rule.
 */
@Controller()
export class LogDrainController {
    @Implement(logDrainContract.list)
    list() {
        return procedure(logDrainContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const drains = yield* LogDrainService
                return yield* drains.list()
            })
    }

    @Implement(logDrainContract.status)
    status() {
        return procedure(logDrainContract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const drains = yield* LogDrainService
                return yield* drains.status()
            })
    }

    @Implement(logDrainContract.create)
    create() {
        return procedure(logDrainContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainService
                return yield* drains.create(input)
            })
    }

    @Implement(logDrainContract.update)
    update() {
        return procedure(logDrainContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainService
                return yield* drains.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(logDrainContract.delete)
    delete() {
        return procedure(logDrainContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainService
                return yield* drains.remove(input.params.id)
            })
    }

    @Implement(logDrainContract.test)
    test() {
        return procedure(logDrainContract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainService
                return yield* drains.test(input.params.id)
            })
    }

    @Implement(logDrainContract.flush)
    flush() {
        return procedure(logDrainContract.flush)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const drains = yield* LogDrainService
                return yield* drains.flush()
            })
    }

    @Implement(logDrainContract.deliveries)
    deliveries() {
        return procedure(logDrainContract.deliveries)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainService
                return yield* drains.deliveries(input.query)
            })
    }
}
