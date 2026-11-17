'use client'

import { useMutation, useQuery } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/domains/shared/helpers'

import { configSourceEndpoints } from './endpoints'
import { configSourceInvalidations } from './invalidations'

const enhancedConfigSource = wrapWithInvalidations(
    configSourceEndpoints,
    configSourceInvalidations
)

/** Repository, head commit, drift and the fields the file owns. */
export function useConfigSourceStatus(projectId: string) {
    return useQuery(
        configSourceEndpoints.status.queryOptions({
            input: { projectId },
        })
    )
}

/** Commit history, newest first. */
export function useConfigSourceHistory(projectId: string, limit = 25) {
    return useQuery(
        configSourceEndpoints.history.queryOptions({
            input: { projectId, limit },
        })
    )
}

/** Diff of `target` (default: head) against the live state. */
export function useConfigSourceDiff(projectId: string, target: string | null) {
    return useQuery(
        configSourceEndpoints.diff.queryOptions({
            input: { projectId, target: target ?? undefined },
        })
    )
}

/**
 * Plan preview. `commit` null plans the synced head, so the surface can show
 * what the review would do before anyone picks a commit.
 */
export function useConfigSourcePlan(projectId: string, commit: string | null) {
    return useQuery(
        configSourceEndpoints.plan.queryOptions({
            input: { projectId, commit: commit ?? undefined },
        })
    )
}

export function useApplyConfigCommit() {
    return useMutation(
        configSourceEndpoints.apply.mutationOptions({
            onSuccess: enhancedConfigSource.apply.withInvalidationOnSuccess(),
        })
    )
}

export function useRollbackConfigCommit() {
    return useMutation(
        configSourceEndpoints.rollback.mutationOptions({
            onSuccess:
                enhancedConfigSource.rollback.withInvalidationOnSuccess(),
        })
    )
}
