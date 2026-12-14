import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { metricsContract } from '@deployer/bff-contracts/modules/platform-metrics'
import { accessRequired, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PlatformAnalytics } from '../domain/platform-metrics.access'
import { MetricDashboardService } from '../services/metric-dashboard.service'

/**
 * Saved observability views.
 *
 * ── WHY WRITES USE `analytics:read` TOO ────────────────────────────────────
 * A dashboard is operator CONFIGURATION, not tenant data: it names metrics and
 * services an `analytics:read` holder can already see, and it is shared platform
 * tooling rather than a customer's row. Until a dedicated `analytics:manage`
 * capability exists, the read capability gates the writes as well — documented
 * here so the day it is split is a one-line change, not a surprise.
 *
 * The creator id is a label, not an ownership rule: any analytics reader may
 * edit any view, which is what makes a shared on-call dashboard possible.
 */
@Controller()
export class MetricDashboardsController {
    @Implement(metricsContract.dashboards)
    dashboards() {
        return procedure(metricsContract.dashboards)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* () {
                const dashboards = yield* MetricDashboardService
                return [...(yield* dashboards.list())]
            })
    }

    @Implement(metricsContract.dashboardCreate)
    createDashboard() {
        return procedure(metricsContract.dashboardCreate)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ context, input }) {
                const dashboards = yield* MetricDashboardService
                return yield* dashboards.create(
                    input,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(metricsContract.dashboardUpdate)
    updateDashboard() {
        return procedure(metricsContract.dashboardUpdate)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ input }) {
                const dashboards = yield* MetricDashboardService
                return yield* dashboards.update(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(metricsContract.dashboardDelete)
    deleteDashboard() {
        return procedure(metricsContract.dashboardDelete)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ input }) {
                const dashboards = yield* MetricDashboardService
                return yield* dashboards.delete(input.params.id)
            })
    }
}
