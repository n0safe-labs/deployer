import { Context, Effect } from 'effect'

import type { ReleaseInsights } from '@deployer/bff-contracts'
import { analyticsContract } from '@deployer/identity-contracts'

import {
    optional,
    ScreenReadService,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import {
    granularityFor,
    looksLikeId,
    summarizeBuckets,
    topFailureReasons,
} from '../release-mappers/release-mappers'
import { resolveEach } from '../release-names'
import { ReleasesClientsPort } from '../releases.clients.port'

/** The services a breakdown names at most; the long tail is the caller's to fold. */
const BREAKDOWN_LIMIT = 10

type Range = '1d' | '3d' | '7d' | '30d' | '90d'

/**
 * Release insights: how often releases ran, how many held, and why the others did not.
 *
 * ── WHY "NOT CHECKED" COVERS "NO SOURCE" ────────────────────────────────────
 * Identity answers `dataSource: 'unavailable'` with an empty payload when nothing feeds the
 * numbers. That is not "zero releases": it is a source that is not connected, so it is reported
 * the same way as a failed read, and no total is drawn from it.
 *
 * ── WHY THE PRIOR WINDOW IS ITS OWN FACT ────────────────────────────────────
 * `previous` is absent when identity cannot read the window before; the screen then says "no
 * earlier data" instead of comparing against a zero that never happened.
 */
class ReleaseInsightsServiceImpl {
    get(range: Range) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const analytics = clients.bindEffect('identity', analyticsContract)
            const sections: Section[] = []
            const granularity = granularityFor(range)

            const metrics = yield* optional(
                sections,
                'analytics',
                analytics.getDeploymentMetrics({
                    query: {
                        timeRange: range,
                        granularity,
                        compare: 'previous' as const,
                        groupBy: 'service' as const,
                    },
                })
            )

            if (metrics === null || metrics.dataSource === 'unavailable') {
                const unread: ReleaseInsights = {
                    range,
                    granularity,
                    totals: null,
                    previous: null,
                    series: [],
                    byService: [],
                    failureReasons: [],
                    notChecked: ['analytics'],
                    generatedAt: new Date().toISOString(),
                }
                return unread
            }

            const breakdown = [...(metrics.breakdown ?? [])]
                .sort((a, b) => b.deploymentsCount - a.deploymentsCount)
                .slice(0, BREAKDOWN_LIMIT)
            const named = yield* resolveEach(
                breakdown.map((entry) => entry.key).filter(looksLikeId),
                (id) => reads.findService(id)
            )

            const previous = metrics.previous
            const insights: ReleaseInsights = {
                range,
                granularity,
                totals: summarizeBuckets(metrics.data),
                previous:
                    previous === undefined
                        ? null
                        : {
                              releases: previous.deploymentsCount,
                              rollbacks: previous.rollbackCount,
                              successRate: previous.successRate,
                              averageDurationMs: null,
                          },
                series: metrics.data.map((bucket) => ({
                    at: new Date(bucket.timestamp).toISOString(),
                    releases: bucket.deploymentsCount,
                    rollbacks: bucket.rollbackCount,
                    successRate:
                        bucket.deploymentsCount === 0
                            ? null
                            : bucket.successRate,
                })),
                byService: breakdown.map((entry) => ({
                    label: named.records.get(entry.key)?.name ?? entry.key,
                    releases: entry.deploymentsCount,
                    rollbacks: entry.rollbackCount,
                })),
                failureReasons: topFailureReasons(metrics.data),
                notChecked: [],
                generatedAt: new Date().toISOString(),
            }
            return insights
        })
    }
}

export type ReleaseInsightsServiceShape = ReleaseInsightsServiceImpl

export class ReleaseInsightsService extends Context.Service<
    ReleaseInsightsService,
    ReleaseInsightsServiceShape
>()('bff/ReleaseInsightsService') {
    static readonly live = ReleaseInsightsServiceImpl
}
