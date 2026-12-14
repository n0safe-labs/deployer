import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PlatformAnalytics } from '../domain/platform-metrics.access'
import { PlatformMetricsService } from '../services/platform-metrics/platform-metrics.service'

/**
 * The console's operational summary.
 *
 * `analytics:read` is the platform-read capability for metrics, usage and
 * activity. The individual service legs enforce their own capabilities too:
 * a caller that may see nodes but not backups gets `denied: ['backups']` and a
 * null backup block, never a healthy-looking zero.
 */
@Controller()
export class PlatformMetricsSummaryController {
    @Implement(bffContract.metrics.summary)
    summary() {
        return procedure(bffContract.metrics.summary)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* () {
                const metrics = yield* PlatformMetricsService
                return yield* metrics.snapshot()
            })
    }
}
