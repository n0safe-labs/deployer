import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { LogDrainsService } from '../services/log-drains.service'

/** Log-drain configuration is platform-administrator only. */
const LOG_DRAIN_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the runtime owns the drain rows, the encrypted headers/token, the queue and the live test; the BFF forwards the caller credentials and re-checks the platform role'

const contract = bffContract.logDrains

/**
 * `/settings/log-drains`.
 *
 * The runtime is the authority for every rule and re-checks the platform role on the
 * leg it receives. The BFF gates first so a non-admin cannot even reach the service,
 * and then forwards the caller unchanged.
 */
@Controller()
export class LogDrainsController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const drains = yield* LogDrainsService
                return yield* drains.list()
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const drains = yield* LogDrainsService
                return yield* drains.status()
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainsService
                return yield* drains.create(input)
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainsService
                return yield* drains.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainsService
                return yield* drains.remove(input.params.id)
            })
    }

    @Implement(contract.test)
    test() {
        return procedure(contract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainsService
                return yield* drains.test(input.params.id)
            })
    }

    @Implement(contract.flush)
    flush() {
        return procedure(contract.flush)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const drains = yield* LogDrainsService
                return yield* drains.flush()
            })
    }

    @Implement(contract.deliveries)
    deliveries() {
        return procedure(contract.deliveries)
            .use(requireAuth())
            .use(requirePlatformRole([...LOG_DRAIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const drains = yield* LogDrainsService
                return yield* drains.deliveries(input.query)
            })
    }
}
