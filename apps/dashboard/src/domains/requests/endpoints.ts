'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for the two durable `requests.*` reads. The live tail
 * (`requests.stream`) is a manual observable subscription with its own
 * reconnect loop in `hooks.ts`, not a query/mutation procedure, so it is
 * deliberately not aliased here and has no invalidations entry — this
 * domain has no mutations at all.
 */
export const requestsEndpoints = {
    get: orpc.requests.get,
    detail: orpc.requests.detail,
} as const

export type RequestsEndpoints = typeof requestsEndpoints
