'use client'

import { useTree } from '@/domains/tree/store'
import type { TreeState } from '@/domains/tree/types'
import { orpc } from '@/lib/orpc'
import { useQueries } from '@/lib/query'

/**
 * The status page preview's service reads.
 *
 * The tree owns identity, groups, ports and bindings, but it does not carry a service's
 * lifecycle flag. That flag lives on the service row (`services.get`), so one read per stored
 * service supplies it; a browser-only draft has no row and is reported as a draft, never as
 * active or paused. Nothing here writes, and nothing falls back to sample data.
 */

export interface StatusServiceReads {
    tree: TreeState
    treeError: boolean
    /** The service's own `active` flag, keyed by service id. */
    activeById: ReadonlyMap<string, boolean>
    /** Service ids whose state was asked for and did not answer. */
    unreadIds: ReadonlySet<string>
    /** At least one service-state read is still in flight. */
    pending: boolean
    refetch: () => void
}

export function useStatusServiceReads(): StatusServiceReads {
    const { state, restored, isError, refetch } = useTree()
    const stored = state.services.filter(
        (service) => service.projectId !== null
    )
    const details = useQueries({
        queries: stored.map((service) => ({
            ...orpc.services.get.queryOptions({
                input: { params: { serviceId: service.id } },
            }),
            staleTime: 15_000,
        })),
    })

    const activeById = new Map<string, boolean>()
    const unreadIds = new Set<string>()
    details.forEach((detail, index) => {
        const service = stored[index]
        if (service === undefined) return
        if (detail.data !== undefined) {
            activeById.set(service.id, detail.data.service.active)
            return
        }
        if (detail.isError) unreadIds.add(service.id)
    })

    return {
        tree: state,
        treeError: isError,
        activeById,
        unreadIds,
        pending:
            (!restored && !isError) ||
            details.some((detail) => detail.isPending),
        refetch: () => {
            void refetch()
            for (const detail of details) void detail.refetch()
        },
    }
}
