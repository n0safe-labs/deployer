'use client'

import { useParams } from 'next/navigation'
import { useMemo } from 'react'

import { useTree } from '@/domains/tree/core/store'

import { useNetworkTunnels } from '../../hooks'

import {
    carriesPublicEdge,
    providerUsage,
    type ProviderUsage,
} from '../models/provider-usage'

/**
 * Which groups and services use each account, from the tree. `null` until the tree has been read:
 * an empty tree that has not loaded must not be shown as "not used by any group".
 */
export function useProviderUsages(
    providerIds: readonly string[]
): Map<string, ProviderUsage> | null {
    const { state, ready } = useTree()
    const key = providerIds.join('\u0000')
    return useMemo(() => {
        if (!ready) return null
        const out = new Map<string, ProviderUsage>()
        for (const id of key === '' ? [] : key.split('\u0000'))
            out.set(id, providerUsage(state, id))
        return out
    }, [state, ready, key])
}

export function useProviderUsage(providerId: string): ProviderUsage | null {
    const usages = useProviderUsages([providerId])
    return usages?.get(providerId) ?? null
}

/** Whether the public lane runs on a tunnel of this account; `null` while unread or when it cannot be told. */
export function useCarriesPublicEdge(
    providerId: string,
    enabled = true
): boolean | null {
    const query = useNetworkTunnels(enabled)
    return query.data === undefined
        ? null
        : carriesPublicEdge(query.data, providerId)
}

/** The account id in the address, decoded. */
export function useProviderRouteId(): string {
    const params = useParams<{ providerId: string }>()
    const raw = params.providerId
    try {
        return decodeURIComponent(raw)
    } catch {
        return raw
    }
}
