import { Context, Effect } from 'effect'

import { analyticsContract } from '@deployer/identity-contracts'

import { ServiceClientRegistry } from '../../../clients/service-registry'

/**
 * Reads a service's own contract, so the BFF never re-implements a query it can call.
 *
 * Kept beside the composer because the two are one unit: the composer decides WHICH
 * sources a screen needs, this decides HOW each is reached. A composer that owned
 * its own clients would put the `clientFor(name, contract)` pairing in every screen,
 * and with it the chance of naming the wrong contract for a service.
 */
class AnalyticsReadServiceImpl {
    constructor(private readonly clients: ServiceClientRegistry) {}

    /**
     * The eight metric families the analytics page charts, read in parallel.
     *
     * ── WHY THE WINDOW IS NOT APPLIED TO EVERY READ ────────────────────────
     * `getActivitySummary` buckets by period (hour/day/week/month), not by a
     * `timeRange` string, and `getRealTimeMetrics` is a snapshot with no window at
     * all. Passing `timeRange` to them would be a parameter their schema does not
     * declare, so each call carries the window its own contract accepts.
     */
    overview(timeRange: string) {
        return Effect.gen({ self: this }, function* () {
            const analytics = this.clients.effectFor(
                'identity',
                analyticsContract
            )
            const window = { timeRange: timeRange as never }

            const [
                activity,
                apiUsage,
                application,
                database,
                deployments,
                deploymentUsage,
                realtime,
                resources,
            ] = yield* Effect.all([
                analytics.getActivitySummary({ query: {} }),
                analytics.getApiUsage({ query: window }),
                analytics.getApplicationMetrics({ query: window }),
                analytics.getDatabaseMetrics({ query: window }),
                analytics.getDeploymentMetrics({ query: window }),
                analytics.getDeploymentUsage({ query: window }),
                analytics.getRealTimeMetrics({ query: {} }),
                analytics.getResourceMetrics({ query: window }),
            ])

            return {
                activity,
                apiUsage,
                application,
                database,
                deployments,
                deploymentUsage,
                realtime,
                resources,
            }
        })
    }
}

/**
 * The shape IS the implementation, derived rather than restated.
 *
 * A hand-written shape would have to re-type eight contract outputs, and the first
 * one to drift would silently widen to `unknown` — which is exactly how the callers
 * lost `realtime.system` when this was declared as `Record<string, unknown>`.
 */
export type AnalyticsReadServiceShape = AnalyticsReadServiceImpl

/**
 * A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor.
 *
 * The eight reads were `await Promise.all([...])`; they are now `Effect.all`, which keeps the same
 * parallelism and adds interruption — a cancelled request stops all eight instead of letting them finish
 * into a dropped response.
 */
export class AnalyticsReadService extends Context.Service<
    AnalyticsReadService,
    AnalyticsReadServiceShape
>()('bff/AnalyticsReadService') {
    static readonly live = AnalyticsReadServiceImpl
}
