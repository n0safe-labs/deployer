'use client'

import { useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query'

import type { SwarmConfigView } from '@deployer/contracts-entities'
import type { SwarmParticipationInput } from '@deployer/contracts-entities'

import { wrapWithInvalidations } from '@/domains/shared/helpers'

import { clusterEndpoints } from './endpoints'
import { clusterInvalidations } from './invalidations'

const enhancedCluster = wrapWithInvalidations(
    clusterEndpoints,
    clusterInvalidations
)

/**
 * Cluster hooks — query the Swarm cluster state (snapshot, fleet
 * inventory, elected master) and drive node role/ingress updates.
 */
export function useClusterSnapshot(options?: { enabled?: boolean }) {
    const enabled = options?.enabled ?? true

    // Initial REST fetch for immediate data
    const queryResult = useQuery(
        enhancedCluster.getSnapshot.queryOptions({
            input: {},
            enabled,
            refetchInterval: false,
        })
    )

    // SSE stream for real-time updates (30s interval from server)
    const streamResult = useQuery(
        clusterEndpoints.streamSnapshot.experimental_liveObservableOptions({
            input: {},
            enabled,
        })
    )

    // Use stream data when available, fall back to REST query data
    const streamData = streamResult.data
    const data = streamData ?? queryResult.data

    return {
        ...queryResult,
        data,
        // The stream refreshes the data without touching the REST query's
        // timestamp, so a freshness chip read from `dataUpdatedAt` alone would
        // go stale while the live data keeps arriving.
        dataUpdatedAt: Math.max(
            queryResult.dataUpdatedAt,
            streamResult.dataUpdatedAt
        ),
        isPending: queryResult.isPending && !streamData,
        isError: queryResult.isError && !streamData,
    }
}

/**
 * The same read, SUSPENDING instead of returning `isPending`. The REST snapshot is
 * the streamed primary read; the live stream still overlays it when it arrives.
 */
export function useClusterSnapshotSuspense() {
    const queryResult = useSuspenseQuery(
        enhancedCluster.getSnapshot.queryOptions({
            input: {},
            refetchInterval: false,
        })
    )

    const streamResult = useQuery(
        clusterEndpoints.streamSnapshot.experimental_liveObservableOptions({
            input: {},
        })
    )

    const streamData = streamResult.data

    return {
        ...queryResult,
        data: streamData ?? queryResult.data,
        dataUpdatedAt: Math.max(
            queryResult.dataUpdatedAt,
            streamResult.dataUpdatedAt
        ),
    }
}

export function useClusterNodes(
    input?: { includeDown?: boolean },
    options?: { enabled?: boolean }
) {
    const enabled = options?.enabled ?? true
    const includeDown = input?.includeDown ?? false

    const queryResult = useQuery(
        enhancedCluster.listNodes.queryOptions({
            input: { includeDown },
            enabled,
            refetchInterval: false,
        })
    )

    const streamResult = useQuery(
        clusterEndpoints.streamNodes.experimental_liveObservableOptions({
            input: { includeDown },
            enabled,
        })
    )

    const streamData = streamResult.data
    const data = streamData ?? queryResult.data

    return {
        ...queryResult,
        data,
        dataUpdatedAt: Math.max(
            queryResult.dataUpdatedAt,
            streamResult.dataUpdatedAt
        ),
        isPending: queryResult.isPending && !streamData,
        isError: queryResult.isError && !streamData,
    }
}

export function useClusterMaster(options?: { enabled?: boolean }) {
    const enabled = options?.enabled ?? true

    const queryResult = useQuery(
        enhancedCluster.getMaster.queryOptions({
            input: {},
            enabled,
            refetchInterval: false,
        })
    )

    const streamResult = useQuery(
        clusterEndpoints.streamMaster.experimental_liveObservableOptions({
            input: {},
            enabled,
        })
    )

    const streamData = streamResult.data
    const data = streamData ?? queryResult.data

    return {
        ...queryResult,
        data,
        isPending: queryResult.isPending && !streamData,
        isError: queryResult.isError && !streamData,
    }
}

export function useUpdateClusterNode() {
    return useMutation(
        enhancedCluster.updateNode.mutationOptions({
            onSuccess: enhancedCluster.updateNode.withInvalidationOnSuccess(),
        })
    )
}

/**
 * Node lifecycle writes (CLUSTER-016/017). The API owns the quorum guard; the UI
 * asks first, shows the manager count before/after, and refuses the last
 * manager's demotion/removal without a round trip.
 */
export function useDrainClusterNode() {
    return useMutation(
        enhancedCluster.drainNode.mutationOptions({
            onSuccess: enhancedCluster.drainNode.withInvalidationOnSuccess(),
        })
    )
}

export function useActivateClusterNode() {
    return useMutation(
        enhancedCluster.activateNode.mutationOptions({
            onSuccess: enhancedCluster.activateNode.withInvalidationOnSuccess(),
        })
    )
}

export function usePauseClusterNode() {
    return useMutation(
        enhancedCluster.pauseNode.mutationOptions({
            onSuccess: enhancedCluster.pauseNode.withInvalidationOnSuccess(),
        })
    )
}

export function usePromoteClusterNode() {
    return useMutation(
        enhancedCluster.promoteNode.mutationOptions({
            onSuccess: enhancedCluster.promoteNode.withInvalidationOnSuccess(),
        })
    )
}

export function useDemoteClusterNode() {
    return useMutation(
        enhancedCluster.demoteNode.mutationOptions({
            onSuccess: enhancedCluster.demoteNode.withInvalidationOnSuccess(),
        })
    )
}

export function useRemoveClusterNode() {
    return useMutation(
        enhancedCluster.removeNode.mutationOptions({
            onSuccess: enhancedCluster.removeNode.withInvalidationOnSuccess(),
        })
    )
}

/**
 * Remove dangling images on this engine (`CLUSTER-057`).
 *
 * `all: false` keeps every tagged, unreferenced image (rollback targets); the
 * caller refetches the disk snapshot because that read is its own cache entry.
 */
export function usePruneImages() {
    return useMutation(clusterEndpoints.pruneImages.mutationOptions({}))
}

export type ClusterNodeLifecycleAction =
    | 'drain'
    | 'activate'
    | 'pause'
    | 'promote'
    | 'demote'

const lifecycleEndpoint = {
    drain: clusterEndpoints.drainNode,
    activate: clusterEndpoints.activateNode,
    pause: clusterEndpoints.pauseNode,
    promote: clusterEndpoints.promoteNode,
    demote: clusterEndpoints.demoteNode,
} as const

/**
 * Drain / activate / pause / promote / demote.
 *
 * The node streams (`streamNodes`/`streamMaster`) carry the resulting state, so
 * this does not need a query invalidation entry in `invalidations.ts`.
 */
export function useUpdateClusterNodeLifecycle() {
    return useMutation({
        mutationFn: ({
            nodeId,
            action,
        }: {
            nodeId: string
            action: ClusterNodeLifecycleAction
        }) =>
            lifecycleEndpoint[action].call({ params: { nodeId } }),
    })
}

// ─── Swarm participation (mode + policy + join) ────────────────────────────

/**
 * Current swarm participation view (mode/policy/engine state/join tokens).
 *
 * Live over SSE: the server re-evaluates and pushes only when the participation
 * view changes, replacing the 15 s refetch this used to run in every tab.
 */
export function useSwarmConfig(options?: { enabled?: boolean }) {
    const enabled = options?.enabled ?? true
    return useQuery(
        clusterEndpoints.swarmConfig.stream.experimental_liveObservableOptions({
            input: {},
            enabled,
        })
    )
}

/** Persist + converge the participation config (invalidated via the panel). */
export function useSetSwarmConfig() {
    return useMutation(clusterEndpoints.swarmConfig.set.mutationOptions())
}

export type { SwarmParticipationInput, SwarmConfigView }

// ─── Fleet workload surface ────────────────────────────────────────────────

/** Mesh-wide swarm services (mode + desired/running task counts). */
export function useClusterServices(options?: { enabled?: boolean }) {
    const enabled = options?.enabled ?? true

    const queryResult = useQuery({
        ...enhancedCluster.services.list.queryOptions({ input: {} }),
        enabled,
        refetchInterval: false,
    })

    const streamResult = useQuery(
        clusterEndpoints.services.stream.experimental_liveObservableOptions({
            input: {},
            enabled,
        })
    )

    const streamData = streamResult.data
    const data = streamData ?? queryResult.data

    return {
        ...queryResult,
        data,
        isPending: queryResult.isPending && !streamData,
        isError: queryResult.isError && !streamData,
    }
}

/** Swarm tasks, optionally filtered by service and/or node. */
export function useClusterTasks(
    input?: { serviceId?: string; nodeId?: string },
    options?: { enabled?: boolean }
) {
    const enabled = options?.enabled ?? true

    const queryResult = useQuery(
        enhancedCluster.tasks.list.queryOptions({
            input: {
                query: {
                    serviceId: input?.serviceId,
                    nodeId: input?.nodeId,
                },
            },
            enabled,
            refetchInterval: false,
        })
    )

    const streamResult = useQuery(
        clusterEndpoints.tasks.stream.experimental_liveObservableOptions({
            input: {
                query: {
                    serviceId: input?.serviceId,
                    nodeId: input?.nodeId,
                },
            },
            enabled,
        })
    )

    const streamData = streamResult.data
    const data = streamData ?? queryResult.data

    return {
        ...queryResult,
        data,
        isPending: queryResult.isPending && !streamData,
        isError: queryResult.isError && !streamData,
    }
}

/** Per-node resource aggregation (swarm view + local engine artifacts). */
export function useNodeResources(
    nodeId: string,
    options?: { enabled?: boolean }
) {
    const enabled = options?.enabled ?? true

    const queryResult = useQuery(
        enhancedCluster.nodeResources.get.queryOptions({
            input: { query: { nodeId } },
            enabled,
            refetchInterval: false,
        })
    )

    const streamResult = useQuery(
        clusterEndpoints.nodeResources.stream.experimental_liveObservableOptions(
            {
                input: { query: { nodeId } },
                enabled,
            }
        )
    )

    const streamData = streamResult.data
    const data = streamData ?? queryResult.data

    return {
        ...queryResult,
        data,
        /*
      All three flags are adjusted for the live stream, so a consumer gets the
      same answer whichever name it reads.

      `isLoading` used to leak through the spread untouched, while only
      `isPending` and `isError` were corrected. Every consumer of this hook reads
      `isLoading` — so the careful adjustment below was dead code, and a node
      page whose REST call kept failing rendered a loading skeleton forever
      instead of the error state the hook had already computed.
    */
        isLoading: queryResult.isLoading && !streamData,
        isPending: queryResult.isPending && !streamData,
        isError: queryResult.isError && !streamData,
        error: streamData ? null : queryResult.error,
    }
}
