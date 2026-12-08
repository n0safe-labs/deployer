'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { DockerCleanupPolicy } from '@deployer/bff-contracts'
import { formatBytes, formatNumber } from '@deployer/ui/dashboard'

import { useConsoleNode } from '@/domains/console-node/hooks'
import { requireConsoleNodeId } from '@/domains/console-node/model'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { cleanupPlanned, cleanupReason, cleanupRemoved } from './model'

/**
 * Data hooks for the Docker cleanup screen. The runtime keeps one policy and one bounded run
 * history per node; nothing here polls. A mutation invalidates the whole cleanup scope so the
 * status card, the policy and the history agree after a save or a run.
 */

const CLEANUP = [orpc.dockerCleanup.key()] as const

export function useDockerCleanupStatus() {
    return useQuery({
        ...orpc.dockerCleanup.status.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useDockerCleanupRuns(limit: number) {
    return useQuery({
        ...orpc.dockerCleanup.runs.queryOptions({
            input: { query: { limit } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** One run, read again when its sheet opens. The list row is complete, so this is a refresh. */
export function useDockerCleanupRun(id: string | null) {
    return useQuery({
        ...orpc.dockerCleanup.runDetail.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null && id !== '',
    })
}

export function useUpdateDockerCleanupPolicy() {
    const consoleNode = useConsoleNode()
    return useMutationToast({
        label: 'Save cleanup policy',
        success: 'Cleanup policy saved',
        // The policy is per node and the BFF checks the named one (409 NODE_SCOPE_UNSUPPORTED).
        mutationFn: (policy: DockerCleanupPolicy) =>
            orpcClient.dockerCleanup.updatePolicy({
                ...policy,
                nodeId: requireConsoleNodeId(consoleNode.resolution),
            }),
        invalidate: CLEANUP,
    })
}

export function useRunDockerCleanup() {
    const consoleNode = useConsoleNode()
    return useMutationToast({
        label: 'Run cleanup',
        success: (result) => {
            if (!result.accepted) {
                return `Cleanup did not start: ${cleanupReason(result.reason) ?? 'the runtime declined it'}`
            }
            const run = result.run
            if (run === null) return 'Cleanup started'
            if (run.dryRun) {
                return `Dry run finished: ${formatNumber(cleanupPlanned(run.counts))} targets planned`
            }
            return `Cleanup finished: ${formatBytes(run.reclaimedBytes)} reclaimed, ${formatNumber(cleanupRemoved(run.counts))} targets removed`
        },
        mutationFn: (input: { dryRun?: boolean }) =>
            orpcClient.dockerCleanup.run({
                ...input,
                nodeId: requireConsoleNodeId(consoleNode.resolution),
            }),
        invalidate: CLEANUP,
    })
}
