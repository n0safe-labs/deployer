'use client'

import { errorMessage } from '@deployer/ui/dashboard'

import {
    useNetworkDnsZones,
    useNetworkOverview,
    useNetworkTunnels,
} from '../../hooks'

import {
    capabilityChecks,
    findingsOf,
    type CapabilityCheck,
    type Finding,
    type ProviderFacts,
    type Source,
} from '../models/provider-findings'

interface QueryLike<T> {
    data: T | undefined
    isError: boolean
    error: unknown
}

/** A query as a source: data when there is data (even stale), an error when there is none and it failed. */
export function toSource<T>(query: QueryLike<T>): Source<T> {
    if (query.data !== undefined) return { state: 'ready', data: query.data }
    if (query.isError)
        return { state: 'error', message: errorMessage(query.error) }
    return { state: 'loading' }
}

export interface ProviderHealth {
    findings: Finding[]
    checks: CapabilityCheck[]
    /** Every source has answered, one way or the other. */
    settled: boolean
    refetch: () => void
}

/**
 * What the other pages' reads say about one account: its tunnels, its zones and the lane records.
 * Reads are shared with those pages through the query cache, so an open tab adds no extra request.
 */
export function useProviderHealth(provider: ProviderFacts): ProviderHealth {
    const tunnelsQuery = useNetworkTunnels()
    const zonesQuery = useNetworkDnsZones(provider.id)
    const overviewQuery = useNetworkOverview()

    const tunnels = toSource(tunnelsQuery)
    const zones = toSource(zonesQuery)
    const overview = toSource(overviewQuery)

    return {
        findings: findingsOf({ provider, tunnels, zones, overview }),
        checks: capabilityChecks({ provider, tunnels, zones }),
        settled:
            tunnels.state !== 'loading' &&
            zones.state !== 'loading' &&
            overview.state !== 'loading',
        refetch: () => {
            void tunnelsQuery.refetch()
            void zonesQuery.refetch()
            void overviewQuery.refetch()
        },
    }
}
