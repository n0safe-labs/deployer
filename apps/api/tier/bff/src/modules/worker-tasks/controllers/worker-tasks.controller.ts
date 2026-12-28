import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffWorkerTasksContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { AlertEvaluationService } from '../../alerts/services/alert-evaluation.service'
import { PlatformBackupScheduler } from '../../backups/services/platform-backup-scheduler/platform-backup-scheduler.service'
import { MetricSamplerService } from '../../platform-metrics/services/metric-sampler/metric-sampler.service'
import { PlatformAuditRetentionEnforcement } from '../../platform-audit/services/platform-audit-retention-enforcement.service'

/**
 * The worker calls one named task per tick. The owner services keep the actual
 * schedule and lease semantics; this surface only lets the signed worker
 * process run them without a browser session.
 */
const DELEGATED_REASON =
    'the standalone worker signs a system-actor request to run one scheduled task; the owner services decide the schedule, lease and effect of each tick'

/**
 * Internal worker task surface.
 *
 * Not part of `bffContract`: every procedure requires a signed system-actor
 * claim, so publishing it on the dashboard router would advertise an endpoint
 * no session can reach.
 */
@Controller()
export class WorkerTasksController {
    @Implement(bffWorkerTasksContract.run)
    run() {
        return procedure(bffWorkerTasksContract.run)
            .use(requireSystemActor('bff'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                switch (input.task) {
                    case 'backups-tick': {
                        const scheduler = yield* PlatformBackupScheduler
                        return { result: yield* scheduler.tick() }
                    }
                    case 'platform-audit-retention-run': {
                        const enforcement =
                            yield* PlatformAuditRetentionEnforcement
                        yield* enforcement.enforceOnce()
                        return { result: null }
                    }
                    case 'metrics-sample': {
                        const sampler = yield* MetricSamplerService
                        yield* sampler.sampleOnce()
                        return { result: null }
                    }
                    case 'alerts-evaluate': {
                        const alerts = yield* AlertEvaluationService
                        return { result: yield* alerts.evaluateOnce() }
                    }
                }
            })
    }
}
