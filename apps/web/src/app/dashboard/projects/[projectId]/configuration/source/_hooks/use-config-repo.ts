'use client'

import { useMutation, useQuery } from '@tanstack/react-query'

import { configRepoEndpoints } from '../_utils/config-repo-client'

/** Repository head, dirty state and trust policy. */
export function useConfigRepoStatus() {
    return useQuery(
        configRepoEndpoints.configRepo.status.queryOptions({ input: {} })
    )
}

/** The applied-revision ledger, newest first. */
export function useConfigRepoHistory(limit = 25) {
    return useQuery(
        configRepoEndpoints.configRepo.history.queryOptions({
            input: { limit },
        })
    )
}

/** Diff of `commit` (default: the last applied revision) against live state. */
export function useConfigRepoDrift(commit: string | null) {
    return useQuery(
        configRepoEndpoints.configRepo.drift.queryOptions({
            input: commit ? { commit } : {},
        })
    )
}

/** Dry run for `commit`; null plans the last applied revision. */
export function useConfigRepoPlan(commit: string | null) {
    return useQuery(
        configRepoEndpoints.configRepo.plan.queryOptions({
            input: commit ? { commit } : {},
        })
    )
}

/** Fields the applied files own — the UI write lock. */
export function useConfigRepoManaged() {
    return useQuery(
        configRepoEndpoints.configRepo.managed.queryOptions({ input: {} })
    )
}

export function useApplyConfigCommit() {
    return useMutation(
        configRepoEndpoints.configRepo.apply.mutationOptions({})
    )
}

export function useRollbackConfigCommit() {
    return useMutation(
        configRepoEndpoints.configRepo.rollback.mutationOptions({})
    )
}
