'use client'

import { useMemo } from 'react'

import { useSchemaContext } from '@/domains/tree/schema'

import {
    networkSummary,
    type NetworkSummary,
} from '../../network/network-summary'
import { useTree } from '../../core/store'

/**
 * The network summary of a group, recomputed when the tree or the connected DNS providers change.
 * While the providers are still being read, DNS is "unknown", which never claims a route is
 * impossible.
 */
export function useNetworkSummary(groupId: string): NetworkSummary {
    const { state } = useTree()
    const { context, isPending } = useSchemaContext()
    const dnsProviderConnected = isPending
        ? undefined
        : context.providers.dns.length > 0
    return useMemo(
        () => networkSummary(state, groupId, { dnsProviderConnected }),
        [state, groupId, dnsProviderConnected]
    )
}
