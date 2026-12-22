'use client'

import { orpc } from '@/lib/orpc'

/**
 * Persisted trace explorer endpoints.
 *
 * Assumes the primary wires the BFF traces contract into the root `bffContract`
 * namespace `traces`, so `orpc.traces.{search,status,get}` exist with the input
 * shapes from `@deployer/bff-contracts/modules/traces/traces`:
 *   search(input: TracesSearchQuery)  -> TracesSearchResult
 *   status()                          -> TracesStoreStatus
 *   get({ params: { traceId } })      -> TracesDetail
 */
export const tracesEndpoints = {
    search: orpc.traces.search,
    status: orpc.traces.status,
    get: orpc.traces.get,
} as const

export type TracesEndpoints = typeof tracesEndpoints
