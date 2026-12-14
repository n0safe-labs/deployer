'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { platformMetricsEndpoints } from './endpoints'

/**
 * Writes refresh the dashboards list only: a save changes both the row and
 * the panel set, so a per-id cache would be a second answer (the old
 * `dashboardsKey()` was exactly `[orpc.metrics.dashboards.key()]`).
 */
export const platformMetricsInvalidations = defineInvalidations(
    platformMetricsEndpoints,
    {
        dashboardCreate: ({ keys }) => [keys.dashboards.key()],
        dashboardUpdate: ({ keys }) => [keys.dashboards.key()],
        dashboardDelete: ({ keys }) => [keys.dashboards.key()],
    }
)
