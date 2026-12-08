'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import type { MeshTopology } from '@deployer/bff-contracts'
import type {
    NodeAgentLookupInput,
    NodeAgentLookupResult,
} from '@deployer/contracts-entities'

import { liveOrpc } from '@/lib/live-orpc'
import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * Data hooks for the Mesh screen. Peers and this node are durable reads; the topology is
 * followed as an observable stream rather than polled; the lookup is submit-once and shows
 * its answer in place, so it has no toast.
 */

export function useMeshPeers() {
    return useQuery({
        ...orpc.mesh.peers.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

export function useMeshLocal() {
    return useQuery({
        ...orpc.mesh.local.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The live topology: the server emits a snapshot whenever the agents' view changes, so the
 * page holds one connection and never polls. `snapshot` stays null until the first emission.
 */
export function useMeshTopology(): {
    snapshot: MeshTopology | null
    streaming: boolean
    failed: boolean
} {
    const query = useQuery<MeshTopology[], Error, MeshTopology | null>({
        ...liveOrpc.mesh.topologyStream.experimental_streamedObservableOptions({
            input: { query: {} },
            enabled: true,
            initialData: [],
            // The topology is endless while the page is open: a clean end is a drop, so
            // TanStack retries and the connection resumes.
            isComplete: () => false,
            retry: 3,
            refetchOnWindowFocus: false,
        }),
        select: (snapshots) => snapshots.at(-1) ?? null,
    })

    return {
        snapshot: query.data ?? null,
        streaming: query.fetchStatus === 'fetching',
        failed: query.isError,
    }
}

/** Ask which replica a call about `service` (and optionally `key`) would reach. */
export function useMeshLookup(): {
    result: NodeAgentLookupResult | null
    pending: boolean
    error: Error | null
    lookup: (input: NodeAgentLookupInput) => void
} {
    const mutation = useMutation<
        NodeAgentLookupResult,
        Error,
        NodeAgentLookupInput
    >({
        ...orpc.mesh.lookup.mutationOptions(),
    })

    return {
        result: mutation.data ?? null,
        pending: mutation.isPending,
        error: mutation.error,
        lookup: (input) => {
            // A new question starts clean: the previous answer must not sit beside a failure.
            mutation.reset()
            mutation.mutate(input)
        },
    }
}
