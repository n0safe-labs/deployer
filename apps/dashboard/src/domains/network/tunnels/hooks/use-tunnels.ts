'use client'

import { useMemo } from 'react'

import type {
    NetworkLane,
    NetworkLaneRecord,
    NetworkTunnelAccount,
    NetworkTunnels,
} from '@deployer/bff-contracts'

import { rootGroup } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'
import {
    generatedRoutes,
    type GeneratedRoute,
} from '@/domains/tree/routing-policy/traefik'

import { useNetworkOverview, useNetworkTunnels } from '../../hooks'

export interface ProviderTunnels {
    /** The account this page is about; null while loading, when it cannot run tunnels or does not exist. */
    account: NetworkTunnelAccount | null
    /** Why the account cannot run tunnels, when the API says so. */
    excluded: NetworkTunnels['excluded'][number] | null
    /** Sources that could not be read (the DNS accounts, the lanes). */
    notChecked: NetworkTunnels['notChecked']
    isPending: boolean
    /** The tunnels read failed and there is nothing earlier to show. */
    failed: boolean
    /** The last refresh failed but earlier data is on screen. */
    stale: boolean
    refetch: () => void
    /** The public lane; null when the lanes could not be read or there is none. */
    lane: NetworkLane | null
    /** The lanes could not be read, so what each tunnel carries is not known. */
    lanesNotChecked: boolean
    laneRecords: NetworkLaneRecord[]
    /** The public routes the tree generates, across every group. */
    routes: GeneratedRoute[]
}

/** The tunnels of ONE provider, with the public lane and the routes that explain what they carry. */
export function useProviderTunnels(providerId: string): ProviderTunnels {
    const tunnels = useNetworkTunnels()
    const overview = useNetworkOverview()
    const { state } = useTree()

    const data = tunnels.data
    const account =
        data?.accounts.find((entry) => entry.providerId === providerId) ?? null
    const excluded =
        data?.excluded.find((entry) => entry.providerId === providerId) ?? null

    const root = rootGroup(state)
    const routes = useMemo(
        () => (root === undefined ? [] : generatedRoutes(state, root.id)),
        [state, root]
    )

    const lanesNotChecked =
        overview.data === undefined
            ? !overview.isPending
            : overview.data.notChecked.includes('ingress')

    return {
        account,
        excluded,
        notChecked: data?.notChecked ?? [],
        isPending: tunnels.isPending,
        failed: tunnels.isError && data === undefined,
        stale: tunnels.isError && data !== undefined,
        refetch: () => {
            void tunnels.refetch()
            void overview.refetch()
        },
        lane:
            overview.data?.lanes.find((entry) => entry.key === 'public') ??
            null,
        lanesNotChecked:
            lanesNotChecked || (data?.notChecked.includes('ingress') ?? false),
        laneRecords: overview.data?.laneRecords ?? [],
        routes,
    }
}
