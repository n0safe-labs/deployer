'use client'

import { orpc } from '@/lib/orpc'

/**
 * The one operation the insights hooks write. The reads stay with their
 * owning domains (`releases`, `service-settings`) and are not re-aliased here.
 */
export const insightsEndpoints = {
    promote: orpc.releases.promote,
} as const

export type InsightsEndpoints = typeof insightsEndpoints
