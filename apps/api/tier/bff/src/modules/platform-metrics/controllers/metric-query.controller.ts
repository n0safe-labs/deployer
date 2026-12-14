import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { metricsContract } from '@deployer/bff-contracts/modules/platform-metrics'
import { accessRequired, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PlatformAnalytics } from '../domain/platform-metrics.access'
import { MetricStoreService } from '../services/metric-store/metric-store.service'

/**
 * Metric history, the metric catalogue and the sampler's heartbeat.
 *
 * ── WHY ONE CAPABILITY FOR ALL THREE ───────────────────────────────────────
 * `analytics:read` is the platform-read capability for metrics, usage and
 * activity. A chart, its picker and its "collector is down" banner are one
 * screen; splitting the gate would just let a caller see half a diagnosis.
 *
 * ── WHY THE READ IS NOT A PASS-THROUGH ─────────────────────────────────────
 * The store repository returns buckets; this controller returns the series the
 * console draws — resolution, retention and coverage already decided — so the
 * screen never re-derives time arithmetic.
 */
@Controller()
export class MetricQueryController {
    @Implement(metricsContract.series)
    series() {
        return procedure(metricsContract.series)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ input }) {
                const store = yield* MetricStoreService
                return yield* store.querySeries(input)
            })
    }

    @Implement(metricsContract.catalog)
    catalog() {
        return procedure(metricsContract.catalog)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* () {
                const store = yield* MetricStoreService
                return yield* store.catalog()
            })
    }

    /**
     * The sampler's heartbeat. This is the read that distinguishes "no data for
     * this series" from "the collector is down"; a chart must render the two
     * differently, which is why it is a separate procedure.
     */
    @Implement(metricsContract.storeStatus)
    storeStatus() {
        return procedure(metricsContract.storeStatus)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* () {
                const store = yield* MetricStoreService
                return yield* store.status()
            })
    }
}
