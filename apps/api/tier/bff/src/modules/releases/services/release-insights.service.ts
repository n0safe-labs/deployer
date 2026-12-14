import { Context, Effect } from 'effect'

import type {
    ReleaseInsightGrouping,
    ReleaseInsights,
} from '@deployer/bff-contracts'
import { analyticsContract } from '@deployer/identity-contracts'
import { deploymentContract } from '@deployer/runtime-contracts/modules/deployment'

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
import {
    identityGroupingFor,
    insightWindow,
    toInsightEvents,
    toRuntimeBreakdown,
    windowGroupingFor,
} from '../release-insights.mapper'
import { ReleasesClientsPort } from '../releases.clients.port'

import { releaseInsightsCsvOf } from './release-insights-csv'

/** The services a breakdown names at most; the long tail is the caller's to fold. */
const BREAKDOWN_LIMIT = 10

/** Newest markers the runtime returns; the lane says when it was cut short. */
const MARKER_LIMIT = 300

type Range = '1d' | '3d' | '7d' | '30d' | '90d'

/**
 * Release insights: how often releases ran, how many held, and why the others did not.
 *
 * ── WHY TWO SOURCES, ONE WINDOW ─────────────────────────────────────────────
 * Identity owns the series and the totals; the runtime's window summary owns the marker
 * lane and the environment/status/day fold. Both get the SAME `from`/`to`, computed once
 * by `insightWindow`, so a marker can never sit outside the bars above it. The runtime is
 * read for every grouping because the markers are shown for every grouping.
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
    get(range: Range, grouping: ReleaseInsightGrouping) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const analytics = clients.effectFor('identity', analyticsContract)
            const deployments = clients.effectFor('runtime', deploymentContract)
            const sections: Section[] = []
            const granularity = granularityFor(range)
            const window = insightWindow(range)

            const [metrics, summary] = yield* Effect.all([
                optional(
                    sections,
                    'analytics',
                    analytics.getDeploymentMetrics({
                        query: {
                            timeRange: range,
                            granularity,
                            compare: 'previous' as const,
                            groupBy: identityGroupingFor(grouping),
                        },
                    })
                ),
                optional(
                    sections,
                    'events',
                    deployments.windowSummary({
                        query: {
                            from: window.from,
                            to: window.to,
                            groupBy: windowGroupingFor(grouping),
                            markerLimit: MARKER_LIMIT,
                        },
                    })
                ),
            ])

            const notChecked: ReleaseInsights['notChecked'] = [
                ...(metrics === null || metrics.dataSource === 'unavailable'
                    ? (['analytics'] as const)
                    : []),
                ...(summary === null ? (['events'] as const) : []),
            ]

            if (metrics === null || metrics.dataSource === 'unavailable') {
                const unread: ReleaseInsights = {
                    range,
                    granularity,
                    grouping,
                    totals: null,
                    previous: null,
                    series: [],
                    breakdown: [],
                    events: [],
                    eventsTruncated: false,
                    failureReasons: [],
                    notChecked,
                    generatedAt: new Date().toISOString(),
                }
                return unread
            }

            let breakdown: ReleaseInsights['breakdown']
            if (grouping === 'service' || grouping === 'project') {
                const folded = [...(metrics.breakdown ?? [])]
                    .sort((a, b) => b.deploymentsCount - a.deploymentsCount)
                    .slice(0, BREAKDOWN_LIMIT)
                const named = yield* resolveEach(
                    folded.map((entry) => entry.key).filter(looksLikeId),
                    (id) => reads.findService(id)
                )
                breakdown = folded.map((entry) => ({
                    key: entry.key,
                    label: named.records.get(entry.key)?.name ?? entry.key,
                    releases: entry.deploymentsCount,
                    rollbacks: entry.rollbackCount,
                }))
            } else {
                breakdown = toRuntimeBreakdown(summary?.breakdown ?? [])
            }

            const windowEvents = summary?.events ?? []
            const namedServices = yield* resolveEach(
                windowEvents.map((event) => event.serviceId),
                (id) => reads.findService(id)
            )
            const events = toInsightEvents(
                windowEvents,
                (id) => namedServices.records.get(id)?.name ?? id
            )

            const previous = metrics.previous
            const insights: ReleaseInsights = {
                range,
                granularity,
                grouping,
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
                breakdown,
                events,
                eventsTruncated: summary?.eventsTruncated ?? false,
                failureReasons: topFailureReasons(metrics.data),
                notChecked,
                generatedAt: new Date().toISOString(),
            }
            return insights
        })
    }

    /**
     * The CSV of the screen's answer.
     *
     * The export endpoint names a range, not a grouping, so it reads the default
     * `service` fold — the same answer the page shows before the caller changes it —
     * and formats THAT object. It never asks the sources a second question.
     */
    insightsCsv(range: Range) {
        return this.get(range, 'service').pipe(Effect.map(releaseInsightsCsvOf))
    }
}

export type ReleaseInsightsServiceShape = ReleaseInsightsServiceImpl

export class ReleaseInsightsService extends Context.Service<
    ReleaseInsightsService,
    ReleaseInsightsServiceShape
>()('bff/ReleaseInsightsService') {
    static readonly live = ReleaseInsightsServiceImpl
}
