'use client'

import { useQuery } from '@/lib/query'

import { fleetEndpoints } from '../endpoints'

/**
 * One-shot node hardware telemetry reads; the node page refreshes explicitly
 * and never polls. No previous-node placeholder: another node's snapshot must
 * never paint under this URL while the read is in flight.
 */
export function useNodeTelemetry(nodeId: string) {
    return useQuery({
        ...fleetEndpoints.nodeTelemetryInventory.queryOptions({
            input: { params: { nodeId } },
        }),
        enabled: nodeId.trim() !== '',
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useNodeTelemetrySnapshots(nodeId: string, limit = 20) {
    return useQuery({
        ...fleetEndpoints.nodeTelemetrySnapshots.queryOptions({
            input: { params: { nodeId }, query: { limit } },
        }),
        enabled: nodeId.trim() !== '',
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}
