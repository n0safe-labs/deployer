'use client'

import { orpc } from '@/lib/orpc'

/** The runtime-app health domain's oRPC endpoints, flat-aliased. */
export const healthEndpoints = {
    runtimeAppHealthHistory: orpc.runtimeApp.health.history,
} as const

export type HealthEndpoints = typeof healthEndpoints
