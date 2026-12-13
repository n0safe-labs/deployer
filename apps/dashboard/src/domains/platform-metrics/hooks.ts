'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    MetricSeriesQuery,
    TraceSearchQuery,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { platformMetricsEndpoints } from './endpoints'
import { platformMetricsInvalidations } from './invalidations'

/**
 * The operational summary.
 *
 * A durable snapshot: read when the page opens, or when the operator asks for
 * Refresh. There is no stream for this surface, and the page never rereads it on
 * a timer or in a background tab.
 */
export function usePlatformMetrics() {
    return useQuery({
        ...platformMetricsEndpoints.summary.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

/**
 * The platform roll-up.
 *
 * The public readiness answer every edge and the CLI already read. The health
 * screen is a view over it; the query is read when the page opens or when the
 * operator asks for Refresh, never on a timer.
 */
export function usePlatformHealth() {
    return useQuery({
        ...platformMetricsEndpoints.platformHealth.queryOptions({
            input: {},
        }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

/**
 * The metrics and services the history pickers offer.
 *
 * A durable list: read when the screen opens, refreshed explicitly. It is also
 * the only place a blank dashboard panel gets its first metric from.
 */
export function useMetricCatalog() {
    return useQuery({
        ...platformMetricsEndpoints.catalog.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

/**
 * One stored series, already bucketed by the store.
 *
 * `null` means "no metric or no window yet": the query stays idle instead of
 * asking for an empty name. A gap in the answer stays a gap — the chart splits
 * the line rather than filling the missing bucket with a zero.
 */
export function useMetricSeries(input: MetricSeriesQuery | null) {
    return useQuery({
        ...platformMetricsEndpoints.series.queryOptions({
            input: input ?? noSeries,
        }),
        enabled: input !== null,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

/** The sentinel behind a disabled series read; it is never sent. */
const noSeries: MetricSeriesQuery = {
    metric: '',
    serviceId: null,
    from: new Date(0).toISOString(),
    to: new Date(0).toISOString(),
    stepSeconds: null,
}

/**
 * The sampler's heartbeat. This is the ONLY read that separates "no samples"
 * from "the collector is down"; it is read on open and refreshed explicitly.
 */
export function useMetricStoreStatus() {
    return useQuery({
        ...platformMetricsEndpoints.storeStatus.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
    })
}

// ─── Dashboards ───────────────────────────────────────────────────────────

/**
 * Writes refresh the whole dashboards list: a save changes both the row and the
 * panel set, so a per-id cache would be a second answer to the same question.
 */
export function useObservabilityDashboards() {
    return useQuery({
        ...platformMetricsEndpoints.dashboards.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

export function useCreateDashboard() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformMetricsEndpoints,
        platformMetricsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.dashboardCreate.mutationOptions(),
        label: 'Create dashboard',
        success: 'Dashboard created',
    })
}

export function useUpdateDashboard() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformMetricsEndpoints,
        platformMetricsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.dashboardUpdate.mutationOptions(),
        label: 'Save dashboard',
        success: 'Dashboard saved',
    })
}

export function useDeleteDashboard() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformMetricsEndpoints,
        platformMetricsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.dashboardDelete.mutationOptions(),
        label: 'Delete dashboard',
        success: 'Dashboard deleted',
    })
}

// ─── Traces ───────────────────────────────────────────────────────────────

/**
 * The trace store's reachability. Checked when the screen opens — never on a
 * timer and never on tab focus: the answer only changes when an operator
 * configures or fixes the store, and Refresh is the explicit way to re-read it.
 */
export function useTraceStatus() {
    return useQuery({
        ...platformMetricsEndpoints.traceStatus.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
    })
}

/** Tempo search. Disabled until the page knows the store is configured and reachable. */
export function useTraceSearch(input: TraceSearchQuery | null) {
    return useQuery({
        ...platformMetricsEndpoints.traceSearch.queryOptions({
            input: input ?? noTraceSearch,
        }),
        enabled: input !== null,
        placeholderData: keepPreviousData,
    })
}

const noTraceSearch: TraceSearchQuery = {
    service: null,
    operation: null,
    minDurationMs: null,
    from: null,
    to: null,
    limit: 50,
}

/** One trace's spans; idle until a row is selected. */
export function useTraceDetail(traceId: string | null) {
    return useQuery({
        ...platformMetricsEndpoints.traceGet.queryOptions({
            input: { params: { traceId: traceId ?? '' } },
        }),
        enabled: traceId !== null && traceId !== '',
        placeholderData: keepPreviousData,
    })
}
