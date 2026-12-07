'use client'

import type { NetworkDnsRecord } from '@deployer/bff-contracts'
import { errorMessage } from '@deployer/ui/dashboard'

import { useTree } from '@/domains/tree/store'
import { orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

import {
    useNetworkDnsProviders,
    useNetworkDnsZones,
    useNetworkOverview,
} from '../hooks'
import { kindOf } from '../provider-model'

import { groupsUsingZone, type ZoneUse } from './zone-model'

/**
 * What the zone screens read besides the zone and its records: the account (for its words), the
 * platform's own public domain and lane records (to mark what the platform uses), and the tree of
 * groups (to say which group uses a zone). Each wraps an existing procedure; none writes.
 */

/** One zone of an account, found in the account's zone list. */
export function useZone(providerId: string, zoneId: string) {
    const query = useNetworkDnsZones(providerId)
    const zone = query.data?.zones.find((entry) => entry.id === zoneId)
    return { query, zone }
}

/** The account itself and the name of its kind, `Cloudflare`. */
export function useZoneProvider(providerId: string) {
    const query = useNetworkDnsProviders()
    const provider = query.data?.providers.find(
        (entry) => entry.id === providerId
    )
    return {
        provider,
        label: provider === undefined ? 'the provider' : kindOf(provider).label,
    }
}

/**
 * The platform's public domain and the DNS records its lanes plan. `readable` is false while the
 * lanes could not be read: then "no lane uses this record" is not a fact that can be stated.
 */
export function usePlatformNetwork() {
    const query = useNetworkOverview()
    const data = query.data
    return {
        publicDomain: data?.settings?.publicDomain ?? null,
        laneRecords: data?.laneRecords ?? [],
        readable: data !== undefined && !data.notChecked.includes('ingress'),
    }
}

export interface ZoneUsage {
    /** `loading` and `error` mean the groups are not known, which is not the same as "no group". */
    status: 'loading' | 'error' | 'ready'
    usesOf: (zoneName: string) => ZoneUse[]
}

/** Which groups use a zone, read from the tree of groups. */
export function useZoneUsage(): ZoneUsage {
    const { state, restored, isError } = useTree()
    return {
        status: restored ? 'ready' : isError ? 'error' : 'loading',
        usesOf: (zoneName) => groupsUsingZone(state, zoneName),
    }
}

/** The most pages walked in one read: 200 records each, so 20 000 records. */
const MAX_PAGES = 100

export interface AllZoneRecords {
    records: NetworkDnsRecord[]
    /** What the provider says the zone holds, which can be more than was read. */
    total: number
    /** Every page was read. */
    complete: boolean
    /** Why the read stopped short, in a sentence. Null when it reached the end. */
    failure: string | null
}

/**
 * Every record of a zone, page by page, in one cached read. The table, the type counts, the export
 * and the import's duplicate check all need the whole zone, not one page. A read that stops short
 * keeps what it has and says so; it never passes a partial list off as the whole zone.
 */
export function useAllZoneRecords(
    providerId: string,
    zoneId: string,
    enabled = true
) {
    return useQuery({
        queryKey: ['network', 'dnsRecordsAll', providerId, zoneId],
        enabled: enabled && providerId !== '' && zoneId !== '',
        queryFn: async (): Promise<AllZoneRecords> => {
            const records: NetworkDnsRecord[] = []
            let total = 0
            let page = 1
            try {
                for (;;) {
                    const read = await orpcClient.network.dnsRecords({
                        query: {
                            providerId,
                            zoneId,
                            page,
                            pageSize: 200,
                        },
                    })
                    total = read.total
                    records.push(...read.records)
                    if (read.records.length === 0 || records.length >= total) {
                        return { records, total, complete: true, failure: null }
                    }
                    if (page >= MAX_PAGES) {
                        return {
                            records,
                            total,
                            complete: false,
                            failure: `Only the first ${String(records.length)} of ${String(read.total)} records were read.`,
                        }
                    }
                    page += 1
                }
            } catch (error) {
                if (records.length === 0) throw error
                return {
                    records,
                    total,
                    complete: false,
                    failure: errorMessage(error),
                }
            }
        },
    })
}
