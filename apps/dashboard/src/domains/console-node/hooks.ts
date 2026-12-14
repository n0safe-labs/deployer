'use client'

import { useQuery } from '@/lib/query/tanstack'
import { FleetNodesNodeId } from '@/routes'

import { consoleNodeEndpoints } from './endpoints'
import { resolveConsoleNode } from './model'

import type { ConsoleNodeResolution } from './model'

/** Which read did not answer: the fleet inventory or the node's own settings. */
export type ConsoleNodeSource = 'fleet' | 'settings'

export interface ConsoleNodeState {
    resolution: ConsoleNodeResolution
    /** The node's display name when known, null otherwise. */
    name: string | null
    /** The node's page under Fleet, when known. */
    href: string | null
    /** True while either read has not answered yet. */
    pending: boolean
    /** The reads that failed, for the chip's tooltip. */
    unread: readonly ConsoleNodeSource[]
}

/**
 * The node this console talks to, read in one place because the shell header renders on every
 * page.
 *
 * The two reads are slow to go stale and are never retried on mount, so moving between pages does
 * not refetch the fleet: the answer changes when a settings or fleet mutation invalidates its key,
 * not when the route does.
 */
const READ = {
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
} as const

export function useConsoleNode(): ConsoleNodeState {
    const fleet = useQuery({
        ...consoleNodeEndpoints.fleetOverview.queryOptions(),
        ...READ,
    })
    const settings = useQuery({
        ...consoleNodeEndpoints.nodeGet.queryOptions(),
        ...READ,
    })

    const resolution = resolveConsoleNode(
        fleet.data?.nodes ?? [],
        settings.data?.config?.nodeId
    )
    const unread: ConsoleNodeSource[] = []
    if (fleet.isError) unread.push('fleet')
    if (settings.isError) unread.push('settings')

    return {
        resolution,
        name: resolution.kind === 'known' ? resolution.node.name : null,
        href:
            resolution.kind === 'known'
                ? FleetNodesNodeId({ nodeId: resolution.node.id })
                : null,
        pending: fleet.isPending || settings.isPending,
        unread,
    }
}
