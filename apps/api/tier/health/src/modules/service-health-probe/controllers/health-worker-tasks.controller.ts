import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { healthWorkerTasksContract } from '@deployer/health-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { SERVICE_HEALTH_SWEEP_LEASE } from '../service-health.model'
import { ServiceHealthService } from '../services/service-health/service-health.service'

/**
 * The maintenance worker delegates the health sweep to the health owner, which
 * still decides the leader lease and what one sweep does.
 */
const DELEGATED_REASON =
    'the maintenance worker signs a system-actor request to run the health sweep; health owns the lease and sweep semantics'

/**
 * Internal worker task surface.
 *
 * Not part of `healthContract`: every procedure requires a signed system-actor
 * claim, so publishing it on the public router would advertise an endpoint no
 * session can reach.
 */
@Controller()
export class HealthWorkerTasksController {
    @Implement(healthWorkerTasksContract.run)
    run() {
        return procedure(healthWorkerTasksContract.run)
            .use(requireSystemActor('health'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                switch (input.task) {
                    case 'service-health-sweep': {
                        // Mirrors `serviceHealthSweep()`: acquire the leader
                        // lease, then run one sweep only on the leader.
                        const leader = yield* ControlPlaneLeaderService
                        const leading = yield* leader
                            .tryAcquire(SERVICE_HEALTH_SWEEP_LEASE)
                            .pipe(Effect.orElseSucceed(() => false))
                        if (!leading) return { result: null }
                        const service = yield* ServiceHealthService
                        yield* service.runOnce()
                        return { result: null }
                    }
                }
            })
    }
}
