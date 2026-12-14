import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { metricsContract } from '@deployer/bff-contracts/modules/platform-metrics'
import { accessRequired, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PlatformAnalytics } from '../domain/platform-metrics.access'
import { TraceQueryService } from '../services/trace-query/trace-query.service'

/**
 * The trace explorer.
 *
 * ── WHY AN UNCONFIGURED STORE IS NOT AN ERROR ──────────────────────────────
 * Every answer carries the store's status. `configured: false` means this
 * install keeps no traces — the console says so instead of showing an empty
 * table that looks like "nothing happened". A reachable store with zero matches
 * is the other, different answer.
 */
@Controller()
export class TraceExplorerController {
    @Implement(metricsContract.traceSearch)
    traceSearch() {
        return procedure(metricsContract.traceSearch)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ input }) {
                const traces = yield* TraceQueryService
                return yield* traces.search(input)
            })
    }

    @Implement(metricsContract.traceGet)
    traceGet() {
        return procedure(metricsContract.traceGet)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ input }) {
                const traces = yield* TraceQueryService
                return yield* traces.get(input.params.traceId)
            })
    }

    @Implement(metricsContract.traceStatus)
    traceStatus() {
        return procedure(metricsContract.traceStatus)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* () {
                const traces = yield* TraceQueryService
                return yield* traces.status()
            })
    }
}
