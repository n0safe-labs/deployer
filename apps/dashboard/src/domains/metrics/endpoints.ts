'use client'

import { orpc } from '@/lib/orpc'

export const metricsHistoryEndpoints = {
    metricsHistory: orpc.serviceObservability.metricsHistory,
    traceQuery: orpc.serviceObservability.traceQuery,
} as const
