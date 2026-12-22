import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    bffLogsExplorerContract,
    bffLogsStreamContract,
} from '@deployer/bff-contracts/modules/logs'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { LogsService } from '../services/logs.service'

const DELEGATED =
    'the project service decides which services the caller can see and the runtime service returns only the lines of the service ids the BFF resolved; the BFF forwards the caller credentials'

/**
 * `/logs` — the cross-service log explorer.
 *
 * The handler resolves visibility through the project tier first; the runtime is
 * only asked about services that survived that check. Nothing here re-implements
 * a membership rule.
 */
@Controller()
export class LogsController {
    @Implement(bffLogsExplorerContract)
    explore() {
        return procedure(bffLogsExplorerContract)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const logs = yield* LogsService
                return yield* logs.explore(input.query)
            })
    }

    @Implement(bffLogsStreamContract)
    stream() {
        return procedure(bffLogsStreamContract)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const logs = yield* LogsService
                return yield* logs.stream(input.query)
            })
    }
}
