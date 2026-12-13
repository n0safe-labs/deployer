'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type { MeshTopology } from '@deployer/bff-contracts'
import type {
    NodeAgentLookupInput,
    NodeAgentLookupResult,
} from '@deployer/contracts-entities'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { liveOrpc } from '@/lib/query/live-orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { fleetEndpoints } from '../endpoints'
import { fleetInvalidations } from '../invalidations'

/**
 * Data hooks for the Mesh screen. Peers and this node are durable reads; the topology is
 * followed as an observable stream rather than polled; the lookup is submit-once and shows
 * its answer in place, so it has no toast.
 */

export function useMeshPeers() {
    return useQuery({
        ...fleetEndpoints.meshPeers.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

export function useMeshLocal() {
    return useQuery({
        ...fleetEndpoints.meshLocal.queryOptions({ input: {} }),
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
        ...fleetEndpoints.meshLookup.mutationOptions(),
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

// ─── Reachability ──────────────────────────────────────────────────────────

/**
 * The node's reachability console: configured address, live public access point
 * and every mesh peer.
 *
 * A read runs the fleet's live access-point check, which is why it is allowed to
 * take a little longer than an ordinary screen read.
 */
export function useFleetReachability() {
    return useQuery({
        ...fleetEndpoints.networkReachability.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** Probe now: asks the fleet to re-check the public access point and returns the fresh state. */
export function useProbeFleetReachability() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        ...fleetEndpoints.networkProbeReachability.mutationOptions(),
        label: 'Probe reachability',
        success: 'Reachability probe finished',
        onSuccess:
            enhanced.networkProbeReachability.withInvalidationOnSuccess(),
    })
}

/** Set or clear the node's configured public address; the fleet verifies a new one first. */
export function useSetReachabilityConfig() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        ...fleetEndpoints.networkSetReachabilityConfig.mutationOptions(),
        label: 'Save public address',
        success: (state) => {
            const address = state.config?.publicAddress ?? null
            return address === null
                ? 'Public address cleared'
                : `Public address set to ${address}`
        },
        onSuccess:
            enhanced.networkSetReachabilityConfig.withInvalidationOnSuccess(),
    })
}
