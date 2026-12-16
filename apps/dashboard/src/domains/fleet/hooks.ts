'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    ClusterTriggerNodeEvacuationInput,
    FleetActivityItem,
    FleetContainerAction,
    FleetNodeAction,
    FleetNodeLifecycleAction,
} from '@deployer/bff-contracts'

import { useConsoleNode } from '@/domains/console-node/hooks'
import { requireConsoleNodeId } from '@/domains/console-node/model'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { liveOrpc } from '@/lib/query/live-orpc'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { mergeActivityItems } from './models/activity-model'
import { fleetEndpoints } from './endpoints'
import {
    evacuationReason,
    evacuationSummarySentence,
} from './models/evacuation-model'
import { fleetInvalidations } from './invalidations'
import { CONTAINER_ACTION_COPY, NODE_ACTION_COPY } from './models/labels'

/**
 * Data hooks for the Fleet section. Every list keeps its rows on screen while it refetches
 * (`keepPreviousData`). Node and container actions refetch the whole section (the declared
 * key set lives in `invalidations.ts`); the evacuation sweep refreshes only its own status,
 * because its decisions come from the fleet service rather than the node inventory.
 */

// ─── Reads ──────────────────────────────────────────────────────────────────

export function useFleetOverview() {
    return useQuery({
        ...fleetEndpoints.overview.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useFleetNode(nodeId: string) {
    return useQuery({
        ...fleetEndpoints.node.queryOptions({ input: { query: { nodeId } } }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetAdmissions(
    status: 'pending' | 'approved' | 'rejected' | 'cancelled' | undefined
) {
    return useQuery({
        ...fleetEndpoints.admissions.queryOptions({
            input: { query: status === undefined ? {} : { status } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetMembership() {
    return useQuery({
        // No node selection: the contract keeps the whole input optional (scope/nodeIds empty).
        ...fleetEndpoints.membership.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetContainers(args: {
    q: string
    status: string
    sort: string
    direction: 'asc' | 'desc'
    limit: number
    offset: number
    nodeId?: string | undefined
    /** Defaults to true; false keeps the query idle (the platform-services fallback). */
    enabled?: boolean
}) {
    const sort =
        args.sort === 'name' ||
        args.sort === 'status' ||
        args.sort === 'createdAt' ||
        args.sort === 'updatedAt'
            ? args.sort
            : undefined
    const status =
        args.status === 'created' ||
        args.status === 'running' ||
        args.status === 'paused' ||
        args.status === 'restarting' ||
        args.status === 'exited' ||
        args.status === 'dead' ||
        args.status === 'unknown'
            ? args.status
            : undefined
    return useQuery({
        ...fleetEndpoints.containers.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    direction: args.direction,
                    ...(args.q === '' ? {} : { q: args.q }),
                    ...(status === undefined ? {} : { status }),
                    ...(sort === undefined ? {} : { sort }),
                    ...(args.nodeId === undefined || args.nodeId === ''
                        ? {}
                        : { nodeId: args.nodeId }),
                },
            },
        }),
        enabled: args.enabled ?? true,
        placeholderData: keepPreviousData,
    })
}

export function useFleetContainerLogs(
    containerId: string | null,
    tail: number
) {
    return useQuery({
        ...fleetEndpoints.containerLogs.queryOptions({
            input: { query: { containerId: containerId ?? '-', tail } },
        }),
        enabled: containerId !== null,
        placeholderData: keepPreviousData,
    })
}

export function useFleetImages(args: {
    q: string
    limit: number
    offset: number
}) {
    return useQuery({
        ...fleetEndpoints.images.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(args.q === '' ? {} : { q: args.q }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetVolumes(args: {
    q: string
    limit: number
    offset: number
    nodeId?: string | undefined
}) {
    return useQuery({
        ...fleetEndpoints.volumes.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(args.q === '' ? {} : { q: args.q }),
                    ...(args.nodeId === undefined || args.nodeId === ''
                        ? {}
                        : { nodeId: args.nodeId }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetActivity(args: {
    status: string
    source: string
    limit: number
    offset: number
}) {
    const status =
        args.status === 'queued' ||
        args.status === 'running' ||
        args.status === 'completed' ||
        args.status === 'error' ||
        args.status === 'info'
            ? args.status
            : undefined
    return useQuery({
        ...fleetEndpoints.activity.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(status === undefined ? {} : { status }),
                    ...(args.source === '' ? {} : { source: args.source }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The engine's activity feed, followed instead of polled.
 *
 * `fleet.activityStream` is the oRPC observable sibling of the paged read: the server
 * re-evaluates the engine's activity list, emits only rows the connection has not
 * delivered, and stops when the last subscriber leaves. The stream has no offset, so it
 * is used for the live first page; older pages stay a one-shot read behind Refresh.
 */
export function useFleetActivityStream(
    args: { status: string; source: string },
    enabled: boolean
): {
    items: readonly FleetActivityItem[]
    streaming: boolean
    failed: boolean
} {
    const status =
        args.status === 'queued' ||
        args.status === 'running' ||
        args.status === 'completed' ||
        args.status === 'error' ||
        args.status === 'info'
            ? args.status
            : undefined

    const query = useQuery<FleetActivityItem[], Error, FleetActivityItem[]>({
        ...liveOrpc.fleet.activityStream.experimental_streamedObservableOptions(
            {
                input: {
                    query: {
                        ...(status === undefined ? {} : { status }),
                        ...(args.source === '' ? {} : { source: args.source }),
                    },
                },
                enabled,
                initialData: [],
                // The feed is endless while the page is open: a clean end is a drop,
                // not completion, so TanStack retries and the connection resumes.
                isComplete: () => false,
                retry: 3,
                refetchOnWindowFocus: false,
            }
        ),
        select: (items) => mergeActivityItems([], items),
    })

    return {
        items: query.data ?? [],
        streaming: enabled && query.fetchStatus === 'fetching',
        failed: enabled && query.isError,
    }
}

/**
 * The evacuation reconciler's configuration and last sweep. No interval: the reconciler records
 * a pass on its own schedule, and the panel reads it when the page opens or after a manual run.
 */
export function useNodeEvacuation() {
    return useQuery({
        ...fleetEndpoints.nodeEvacuation.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

// ─── Mutations ──────────────────────────────────────────────────────────────

/** One node lifecycle action. Mount it per action so the toast says the dialog's own verb. */
export function useChangeNode(action: FleetNodeAction) {
    const copy = NODE_ACTION_COPY[action]
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: copy.button,
        success: (data) =>
            data.failedSteps.length > 0
                ? `${copy.done}, but these steps did not finish: ${data.failedSteps.join(', ')}`
                : copy.done,
        mutationFn: (nodeId: string) =>
            fleetEndpoints.changeNode.call({ nodeId, action }),
        onSuccess: enhanced.changeNode.withInvalidationOnSuccess(),
    })
}

/**
 * The consequence preview for a drain/pause/activate. A plain mutation (no
 * toast): a refusal is data the dialog renders verbatim, and the confirm
 * token it returns is the only thing apply accepts — never invented here.
 */
export function usePreviewNodeLifecycle() {
    return useMutation({
        mutationFn: (input: {
            nodeId: string
            action: FleetNodeLifecycleAction
        }) => fleetEndpoints.previewNodeLifecycle.call(input),
    })
}

/** Apply a previewed lifecycle action with the preview's single-use token. */
export function useApplyNodeLifecycle(action: FleetNodeLifecycleAction) {
    const copy = NODE_ACTION_COPY[action]
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: copy.button,
        success: copy.done,
        mutationFn: (input: { nodeId: string; confirmToken: string }) =>
            fleetEndpoints.applyNodeLifecycle.call({
                nodeId: input.nodeId,
                action,
                confirmToken: input.confirmToken,
            }),
        onSuccess: enhanced.applyNodeLifecycle.withInvalidationOnSuccess(),
    })
}

export function useUpdateNode() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save node settings',
        success: 'Node settings saved',
        mutationFn: (body: {
            nodeId: string
            platformRole?: 'both' | 'control' | 'worker'
            ingress?: boolean
            labels?: Record<string, string | null>
        }) => fleetEndpoints.updateNode.call(body),
        onSuccess: enhanced.updateNode.withInvalidationOnSuccess(),
    })
}

export function useSetCapacity() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save ceiling',
        success: 'Ceiling saved',
        mutationFn: (body: {
            serverNodeId: string
            maxCpuMillicores: number | null
            maxMemoryMb: number | null
        }) => fleetEndpoints.setCapacity.call(body),
        onSuccess: enhanced.setCapacity.withInvalidationOnSuccess(),
    })
}

export function useSaveAllocation() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save budget',
        success: 'Budget saved',
        mutationFn: (body: {
            serverNodeId: string
            mode: 'dedicated_full' | 'dedicated_slice' | 'shared_slice'
            cpuMillicores: number
            memoryMb: number
            maxServices: number | null
            isEnabled: boolean
        }) => fleetEndpoints.saveAllocation.call(body),
        onSuccess: enhanced.saveAllocation.withInvalidationOnSuccess(),
    })
}

export function useDeleteAllocation() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Remove budget',
        success: 'Budget removed',
        mutationFn: (serverNodeId: string) =>
            fleetEndpoints.deleteAllocation.call({ serverNodeId }),
        onSuccess: enhanced.deleteAllocation.withInvalidationOnSuccess(),
    })
}

export function useResolveAdmission(decision: 'approved' | 'rejected') {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: decision === 'approved' ? 'Approve request' : 'Reject request',
        success: (_data, variables) =>
            decision === 'approved'
                ? `Request approved for ${variables.nodeId ?? 'the chosen node'}`
                : 'Request rejected',
        mutationFn: (input: {
            requestId: string
            reviewerNote?: string | null
            nodeId?: string | null
        }) => fleetEndpoints.resolveAdmission.call({ ...input, decision }),
        onSuccess: enhanced.resolveAdmission.withInvalidationOnSuccess(),
    })
}

export function useIssueJoinToken() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Issue join token',
        success: 'Join token issued',
        mutationFn: (body: { ttlMinutes?: number; nodeId?: string }) =>
            fleetEndpoints.issueJoinToken.call(body),
        onSuccess: enhanced.issueJoinToken.withInvalidationOnSuccess(),
    })
}

export function useRevokeJoinToken() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Revoke token',
        success: (data) =>
            data.ok ? 'Token revoked' : 'This node never issued that token',
        mutationFn: (id: string) => fleetEndpoints.revokeJoinToken.call({ id }),
        onSuccess: enhanced.revokeJoinToken.withInvalidationOnSuccess(),
    })
}

export function useIssueGuest() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Issue guest admission',
        success: 'Guest admission issued',
        mutationFn: (body: { ttlMinutes?: number; nodeId?: string }) =>
            fleetEndpoints.issueGuest.call(body),
        onSuccess: enhanced.issueGuest.withInvalidationOnSuccess(),
    })
}

export function useRevokeGuest() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Revoke guest',
        success: 'Guest revoked',
        mutationFn: (nodeId: string) =>
            fleetEndpoints.revokeGuest.call({ nodeId }),
        onSuccess: enhanced.revokeGuest.withInvalidationOnSuccess(),
    })
}

export function useRetryOverlay() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Retry address',
        success: (data) =>
            data.ok
                ? 'Address settled'
                : 'Address retried, but another member still holds it',
        mutationFn: () => fleetEndpoints.retryOverlay.call(),
        onSuccess: enhanced.retryOverlay.withInvalidationOnSuccess(),
    })
}

/** One container action. Mount it per action so the toast says the dialog's own verb. */
export function useContainerAction(action: FleetContainerAction) {
    const copy = CONTAINER_ACTION_COPY[action]
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: copy.button,
        success: copy.done,
        mutationFn: (containerId: string) =>
            fleetEndpoints.containerAction.call({ containerId, action }),
        onSuccess: enhanced.containerAction.withInvalidationOnSuccess(),
    })
}

export function useRemoveVolume() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Remove volume',
        success: (data) => `Removed ${data.name}`,
        mutationFn: (input: {
            nodeId: string
            name: string
            createdAt: string
        }) => fleetEndpoints.removeVolume.call(input),
        onSuccess: enhanced.removeVolume.withInvalidationOnSuccess(),
    })
}

export function usePullImage() {
    const consoleNode = useConsoleNode()
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Pull image',
        success: (data) => `Pulled ${data.reference}`,
        mutationFn: (reference: string) =>
            fleetEndpoints.pullImage.call({
                reference,
                nodeId: requireConsoleNodeId(consoleNode.resolution),
            }),
        onSuccess: enhanced.pullImage.withInvalidationOnSuccess(),
    })
}

export function usePruneImages() {
    const consoleNode = useConsoleNode()
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Remove unused images',
        success: (data) =>
            `Removed ${String(data.deleted)} ${data.deleted === 1 ? 'image' : 'images'}`,
        mutationFn: (all: boolean) =>
            fleetEndpoints.pruneImages.call({
                all,
                nodeId: requireConsoleNodeId(consoleNode.resolution),
            }),
        onSuccess: enhanced.pruneImages.withInvalidationOnSuccess(),
    })
}

/** One manual reconciliation pass; the fleet service applies the same policy and audit. */
export function useTriggerNodeEvacuation() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Run evacuation sweep',
        success: (sweep) =>
            sweep.skippedReason === null
                ? `${sweep.dryRun ? 'Dry run finished' : 'Sweep finished'}: ${evacuationSummarySentence(sweep.summary)}`
                : `Sweep skipped: ${evacuationReason(sweep.skippedReason) ?? sweep.skippedReason}`,
        mutationFn: (input: ClusterTriggerNodeEvacuationInput) =>
            fleetEndpoints.triggerNodeEvacuation.call(input),
        onSuccess: enhanced.triggerNodeEvacuation.withInvalidationOnSuccess(),
    })
}
