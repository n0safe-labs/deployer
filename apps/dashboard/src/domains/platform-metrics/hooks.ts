'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    MetricSeriesQuery,
    TraceSearchQuery,
} from '@deployer/bff-contracts'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * The operational summary.
 *
 * A durable snapshot: read when the page opens, or when the operator asks for
 * Refresh. There is no stream for this surface, and the page never rereads it on
 * a timer or in a background tab.
 */
export function usePlatformMetrics() {
    return useQuery({
        ...orpc.metrics.summary.queryOptions({ input: {} }),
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
        ...orpc.platform.health.queryOptions({ input: {} }),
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
        ...orpc.metrics.catalog.queryOptions({ input: {} }),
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
        ...orpc.metrics.series.queryOptions({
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
        ...orpc.metrics.storeStatus.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
    })
}

// ─── Dashboards ───────────────────────────────────────────────────────────

const dashboardsKey = () => [orpc.metrics.dashboards.key()]

export function useObservabilityDashboards() {
    return useQuery({
        ...orpc.metrics.dashboards.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

/**
 * Writes refresh the whole dashboards list: a save changes both the row and the
 * panel set, so a per-id cache would be a second answer to the same question.
 */
export function useCreateDashboard() {
    return useMutationToast({
        ...orpc.metrics.dashboardCreate.mutationOptions(),
        label: 'Create dashboard',
        success: 'Dashboard created',
        invalidate: dashboardsKey(),
    })
}

export function useUpdateDashboard() {
    return useMutationToast({
        ...orpc.metrics.dashboardUpdate.mutationOptions(),
        label: 'Save dashboard',
        success: 'Dashboard saved',
        invalidate: dashboardsKey(),
    })
}

export function useDeleteDashboard() {
    return useMutationToast({
        ...orpc.metrics.dashboardDelete.mutationOptions(),
        label: 'Delete dashboard',
        success: 'Dashboard deleted',
        invalidate: dashboardsKey(),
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
        ...orpc.metrics.traceStatus.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
    })
}

/** Tempo search. Disabled until the page knows the store is configured and reachable. */
export function useTraceSearch(input: TraceSearchQuery | null) {
    return useQuery({
        ...orpc.metrics.traceSearch.queryOptions({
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
        ...orpc.metrics.traceGet.queryOptions({
            input: { params: { traceId: traceId ?? '' } },
        }),
        enabled: traceId !== null && traceId !== '',
        placeholderData: keepPreviousData,
    })
}
