'use client'

import { orpc } from '@/lib/orpc'

/** The logs domain's oRPC endpoints, flat-aliased. Read-only: no mutations. */
export const logsEndpoints = {
    explore: orpc.logs.explore,
} as const

export type LogsEndpoints = typeof logsEndpoints
