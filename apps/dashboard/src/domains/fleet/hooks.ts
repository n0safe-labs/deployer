'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    ClusterTriggerNodeEvacuationInput,
    FleetContainerAction,
    FleetNodeAction,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { evacuationReason, evacuationSummarySentence } from './evacuation-model'
import { CONTAINER_ACTION_COPY, NODE_ACTION_COPY } from './labels'

/**
 * Data hooks for the Fleet section. Every list keeps its rows on screen while it refetches
 * (`keepPreviousData`). Node and container actions refetch the whole section (`orpc.fleet.key()`);
 * the evacuation sweep refreshes only its own status, because its decisions come from the fleet
 * service rather than the node inventory.
 */

const FLEET = [orpc.fleet.key()] as const

// ─── Reads ──────────────────────────────────────────────────────────────────

export function useFleetOverview() {
    return useQuery({
        ...orpc.fleet.overview.queryOptions(),
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })
}

export function useFleetNode(nodeId: string) {
    return useQuery({
        ...orpc.fleet.node.queryOptions({ input: { query: { nodeId } } }),
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })
}

export function useFleetAdmissions(
    status: 'pending' | 'approved' | 'rejected' | 'cancelled' | undefined
) {
    return useQuery({
        ...orpc.fleet.admissions.queryOptions({
            input: { query: status === undefined ? {} : { status } },
        }),
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })
}

export function useFleetMembership() {
    return useQuery({
        ...orpc.fleet.membership.queryOptions(),
        // A join token flips to expired on the clock, with no write to refetch it.
        refetchInterval: 30_000,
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
        ...orpc.fleet.containers.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    direction: args.direction,
                    ...(args.q === '' ? {} : { q: args.q }),
                    ...(status === undefined ? {} : { status }),
                    ...(sort === undefined ? {} : { sort }),
                },
            },
        }),
        enabled: args.enabled ?? true,
        refetchInterval: 10_000,
        placeholderData: keepPreviousData,
    })
}

export function useFleetContainerLogs(
    containerId: string | null,
    tail: number
) {
    return useQuery({
        ...orpc.fleet.containerLogs.queryOptions({
            input: { query: { containerId: containerId ?? '-', tail } },
        }),
        enabled: containerId !== null,
        refetchInterval: 3_000,
        placeholderData: keepPreviousData,
    })
}

export function useFleetImages(args: {
    q: string
    limit: number
    offset: number
}) {
    return useQuery({
        ...orpc.fleet.images.queryOptions({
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
}) {
    return useQuery({
        ...orpc.fleet.volumes.queryOptions({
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
        ...orpc.fleet.activity.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(status === undefined ? {} : { status }),
                    ...(args.source === '' ? {} : { source: args.source }),
                },
            },
        }),
        refetchInterval: 10_000,
        placeholderData: keepPreviousData,
    })
}

/**
 * The evacuation reconciler's configuration and last sweep. No interval: the reconciler records
 * a pass on its own schedule, and the panel reads it when the page opens or after a manual run.
 */
export function useNodeEvacuation() {
    return useQuery({
        ...orpc.fleet.nodeEvacuation.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

// ─── Mutations ──────────────────────────────────────────────────────────────

/** One node lifecycle action. Mount it per action so the toast says the dialog's own verb. */
export function useChangeNode(action: FleetNodeAction) {
    const copy = NODE_ACTION_COPY[action]
    return useMutationToast({
        label: copy.button,
        success: (data) =>
            data.failedSteps.length > 0
                ? `${copy.done}, but these steps did not finish: ${data.failedSteps.join(', ')}`
                : copy.done,
        mutationFn: (nodeId: string) =>
            orpcClient.fleet.changeNode({ nodeId, action }),
        invalidate: FLEET,
    })
}

export function useUpdateNode() {
    return useMutationToast({
        label: 'Save node settings',
        success: 'Node settings saved',
        mutationFn: (body: {
            nodeId: string
            platformRole?: 'both' | 'control' | 'worker'
            ingress?: boolean
            labels?: Record<string, string | null>
        }) => orpcClient.fleet.updateNode(body),
        invalidate: FLEET,
    })
}

export function useSetCapacity() {
    return useMutationToast({
        label: 'Save ceiling',
        success: 'Ceiling saved',
        mutationFn: (body: {
            serverNodeId: string
            maxCpuMillicores: number | null
            maxMemoryMb: number | null
        }) => orpcClient.fleet.setCapacity(body),
        invalidate: FLEET,
    })
}

export function useSaveAllocation() {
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
        }) => orpcClient.fleet.saveAllocation(body),
        invalidate: FLEET,
    })
}

export function useDeleteAllocation() {
    return useMutationToast({
        label: 'Remove budget',
        success: 'Budget removed',
        mutationFn: (serverNodeId: string) =>
            orpcClient.fleet.deleteAllocation({ serverNodeId }),
        invalidate: FLEET,
    })
}

export function useResolveAdmission(decision: 'approved' | 'rejected') {
    return useMutationToast({
        label: decision === 'approved' ? 'Approve request' : 'Reject request',
        success:
            decision === 'approved' ? 'Request approved' : 'Request rejected',
        mutationFn: (input: {
            requestId: string
            reviewerNote?: string | null
            nodeId?: string | null
        }) => orpcClient.fleet.resolveAdmission({ ...input, decision }),
        invalidate: FLEET,
    })
}

export function useIssueJoinToken() {
    return useMutationToast({
        label: 'Issue join token',
        success: 'Join token issued',
        mutationFn: (body: { ttlMinutes?: number; nodeId?: string }) =>
            orpcClient.fleet.issueJoinToken(body),
        invalidate: FLEET,
    })
}

export function useRevokeJoinToken() {
    return useMutationToast({
        label: 'Revoke token',
        success: (data) =>
            data.ok ? 'Token revoked' : 'This node never issued that token',
        mutationFn: (id: string) => orpcClient.fleet.revokeJoinToken({ id }),
        invalidate: FLEET,
    })
}

export function useIssueGuest() {
    return useMutationToast({
        label: 'Issue guest admission',
        success: 'Guest admission issued',
        mutationFn: (body: { ttlHours?: number; nodeId?: string }) =>
            orpcClient.fleet.issueGuest(body),
        invalidate: FLEET,
    })
}

export function useRevokeGuest() {
    return useMutationToast({
        label: 'Revoke guest',
        success: 'Guest revoked',
        mutationFn: (nodeId: string) =>
            orpcClient.fleet.revokeGuest({ nodeId }),
        invalidate: FLEET,
    })
}

export function useRetryOverlay() {
    return useMutationToast({
        label: 'Retry address',
        success: (data) =>
            data.ok
                ? 'Address settled'
                : 'Address retried, but another member still holds it',
        mutationFn: () => orpcClient.fleet.retryOverlay(),
        invalidate: FLEET,
    })
}

/** One container action. Mount it per action so the toast says the dialog's own verb. */
export function useContainerAction(action: FleetContainerAction) {
    const copy = CONTAINER_ACTION_COPY[action]
    return useMutationToast({
        label: copy.button,
        success: copy.done,
        mutationFn: (containerId: string) =>
            orpcClient.fleet.containerAction({ containerId, action }),
        invalidate: FLEET,
    })
}

export function useRemoveVolume() {
    return useMutationToast({
        label: 'Remove volume',
        success: (data) => `Removed ${data.name}`,
        mutationFn: (name: string) => orpcClient.fleet.removeVolume({ name }),
        invalidate: FLEET,
    })
}

export function usePullImage() {
    return useMutationToast({
        label: 'Pull image',
        success: (data) => `Pulled ${data.reference}`,
        mutationFn: (reference: string) =>
            orpcClient.fleet.pullImage({ reference }),
        invalidate: FLEET,
    })
}

export function usePruneImages() {
    return useMutationToast({
        label: 'Remove unused images',
        success: (data) =>
            `Removed ${String(data.deleted)} ${data.deleted === 1 ? 'image' : 'images'}`,
        mutationFn: (all: boolean) => orpcClient.fleet.pruneImages({ all }),
        invalidate: FLEET,
    })
}

/** One manual reconciliation pass; the fleet service applies the same policy and audit. */
export function useTriggerNodeEvacuation() {
    return useMutationToast({
        label: 'Run evacuation sweep',
        success: (sweep) =>
            sweep.skippedReason === null
                ? `${sweep.dryRun ? 'Dry run finished' : 'Sweep finished'}: ${evacuationSummarySentence(sweep.summary)}`
                : `Sweep skipped: ${evacuationReason(sweep.skippedReason) ?? sweep.skippedReason}`,
        mutationFn: (input: ClusterTriggerNodeEvacuationInput) =>
            orpcClient.fleet.triggerNodeEvacuation(input),
        invalidate: [orpc.fleet.nodeEvacuation.key()],
    })
}
