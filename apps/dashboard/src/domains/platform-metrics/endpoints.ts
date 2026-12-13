'use client'

import { orpc } from '@/lib/orpc'

/**
 * The platform-metrics domain's oRPC endpoints, flat-aliased.
 * `platformHealth` is `orpc.platform.health`; the rest are `orpc.metrics.*`.
 */
export const platformMetricsEndpoints = {
    summary: orpc.metrics.summary,
    platformHealth: orpc.platform.health,
    catalog: orpc.metrics.catalog,
    series: orpc.metrics.series,
    storeStatus: orpc.metrics.storeStatus,
    dashboards: orpc.metrics.dashboards,
    dashboardCreate: orpc.metrics.dashboardCreate,
    dashboardUpdate: orpc.metrics.dashboardUpdate,
    dashboardDelete: orpc.metrics.dashboardDelete,
    traceStatus: orpc.metrics.traceStatus,
    traceSearch: orpc.metrics.traceSearch,
    traceGet: orpc.metrics.traceGet,
} as const

export type PlatformMetricsEndpoints = typeof platformMetricsEndpoints
