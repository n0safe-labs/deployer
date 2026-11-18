'use client'

import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { analyticsEndpoints } from './endpoints'

import type {
    TimeRange,
    Granularity,
    ResourceKind,
    AggregationKind,
    CompareMode,
} from './types'

type DeploymentTimeRange = '1d' | '3d' | '7d' | '30d' | '90d'
type StorageTimeRange = '1d' | '7d' | '30d' | '90d'
type StorageBreakdown = 'project' | 'service' | 'type' | 'user'

// ─── Real-time Metrics ───────────────────────────────────────────────

/**
 * Live metrics — SSE, not polling.
 *
 * The `…Stream` sibling takes the same input and pushes only when the payload
 * changes, so the tab holds one connection instead of refetching every 10 s
 * whether or not anything moved. No `refetchInterval`: the transport reconnects
 * and replays on its own.
 */
export function useRealTimeMetrics(services?: string[]) {
    return useQuery({
        ...analyticsEndpoints.getRealTimeMetricsStream.experimental_liveObservableOptions(
            {
                input: { query: services ? { services } : undefined },
            }
        ),
    })
}

// ─── Resource Metrics ────────────────────────────────────────────────

export function useResourceMetrics(
    timeRange: TimeRange,
    granularity: Granularity
) {
    return useQuery({
        ...analyticsEndpoints.getResourceMetricsStream.experimental_liveObservableOptions(
            {
                input: { query: { timeRange, granularity } },
            }
        ),
    })
}

export function useResourceUsage(
    timeRange: TimeRange,
    resource: ResourceKind,
    aggregation: AggregationKind
) {
    return useQuery({
        ...analyticsEndpoints.getResourceUsageStream.experimental_liveObservableOptions(
            {
                input: { query: { timeRange, resource, aggregation } },
            }
        ),
    })
}

// ─── Deployment Metrics ──────────────────────────────────────────────

export function useDeploymentMetrics(
    timeRange: TimeRange,
    granularity: Granularity,
    services?: string[],
    /** `previous` asks the producer for the preceding window's totals. */
    compare?: CompareMode,
    /** `service`/`project` asks for the per-key breakdown. */
    groupBy?: 'service' | 'project'
) {
    return useQuery({
        ...analyticsEndpoints.getDeploymentMetricsStream.experimental_liveObservableOptions(
            {
                input: {
                    query: {
                        timeRange,
                        granularity,
                        services,
                        compare,
                        groupBy,
                    },
                },
            }
        ),
        // `?range=` / `?compare=` keeps the chart on screen and dims it while
        // the next window streams, instead of dropping back to a reserve.
        placeholderData: keepPreviousData,
    })
}

export function useDeploymentUsage(
    timeRange: DeploymentTimeRange,
    projectId?: string
) {
    return useQuery({
        ...analyticsEndpoints.getDeploymentUsageStream.experimental_liveObservableOptions(
            {
                input: { query: { timeRange, projectId } },
            }
        ),
    })
}

// ─── Service Health ──────────────────────────────────────────────────

export function useServiceHealth(services?: string[]) {
    return useQuery({
        ...analyticsEndpoints.getServiceHealthStream.experimental_liveObservableOptions(
            {
                input: { query: { services } },
            }
        ),
        placeholderData: keepPreviousData,
    })
}

// ─── Application / Database (honest empty until wired) ───────────────

export function useApplicationMetrics(
    timeRange: TimeRange,
    granularity: Granularity
) {
    return useQuery({
        ...analyticsEndpoints.getApplicationMetrics.queryOptions({
            input: { query: { timeRange, granularity } },
        }),
    })
}

export function useDatabaseMetrics(
    timeRange: TimeRange,
    granularity: Granularity
) {
    return useQuery({
        ...analyticsEndpoints.getDatabaseMetrics.queryOptions({
            input: { query: { timeRange, granularity } },
        }),
    })
}

// ─── Storage ─────────────────────────────────────────────────────────

export function useStorageUsage(
    timeRange: StorageTimeRange,
    breakdown: StorageBreakdown
) {
    return useQuery({
        ...analyticsEndpoints.getStorageUsage.queryOptions({
            input: { query: { timeRange, breakdown } },
        }),
    })
}
