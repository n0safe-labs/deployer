'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useQuery } from '@/lib/query'
import { orpc } from '@/lib/orpc'

import { clusterSetupEndpoints } from './endpoints'

import type { ClusterSetupIssueInput, ClusterSetupReviseInput } from './model'

/**
 * Reads are explicit and refetchable; nothing polls. Revise/issue/revoke
 * invalidate only the clusterSetup namespace after the server answers, and
 * preview is a read-only mutation that invalidates nothing.
 */
function invalidateClusterSetup(
    queryClient: ReturnType<typeof useQueryClient>
) {
    void queryClient.invalidateQueries({ queryKey: orpc.clusterSetup.key() })
}

export function useClusterSetupSpec() {
    return useQuery(
        clusterSetupEndpoints.getSpec.queryOptions({
            input: { query: {} },
        })
    )
}

export function useClusterSetupRevisions(limit?: number) {
    return useQuery(
        clusterSetupEndpoints.listRevisions.queryOptions({
            input: {
                query: limit === undefined ? {} : { limit },
            },
        })
    )
}

export function useReviseClusterSetupSpec() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: ClusterSetupReviseInput) =>
            clusterSetupEndpoints.reviseSpec.call(input),
        onSuccess: () => {
            invalidateClusterSetup(queryClient)
        },
    })
}

export function useIssueClusterJoinCode() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: ClusterSetupIssueInput) =>
            clusterSetupEndpoints.issueJoinCode.call(input),
        onSuccess: () => {
            invalidateClusterSetup(queryClient)
        },
    })
}

export function usePreviewClusterJoinCode() {
    return useMutation({
        mutationFn: (input: { code: string }) =>
            clusterSetupEndpoints.previewJoinCode.call(input),
    })
}

export function useRevokeClusterJoinCode() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: { jti: string }) =>
            clusterSetupEndpoints.revokeJoinCode.call(input),
        onSuccess: () => {
            invalidateClusterSetup(queryClient)
        },
    })
}
