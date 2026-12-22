'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
    RetentionPolicyInput,
    RetentionRunListQuery,
    RetentionSelection,
} from '@deployer/bff-contracts/modules/retention/retention'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { retentionEndpoints } from './endpoints'
import { retentionInvalidations } from './invalidations'

/** Explicit one-shot reads; the screen never polls. */
export function useRetentionPolicies() {
    return useQuery({
        ...retentionEndpoints.policiesList.queryOptions({ input: {} }),
    })
}

export function useRetentionStatus() {
    return useQuery({
        ...retentionEndpoints.status.queryOptions({ input: {} }),
    })
}

export function useRetentionRuns(query: Partial<RetentionRunListQuery> = {}) {
    return useQuery({
        ...retentionEndpoints.runsList.queryOptions({
            input: {
                query: {
                    ...(query.policyId === undefined
                        ? {}
                        : { policyId: query.policyId }),
                    limit: query.limit ?? 50,
                },
            },
        }),
    })
}

function useInvalidated() {
    const queryClient = useQueryClient()
    return wrapWithInvalidations(
        retentionEndpoints,
        retentionInvalidations,
        queryClient
    )
}

export function useUpsertRetentionPolicy() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: RetentionPolicyInput) =>
            retentionEndpoints.policiesUpsert.call(input),
        onSuccess: enhanced.policiesUpsert.withInvalidationOnSuccess(),
    })
}

export function useDeleteRetentionPolicy() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (id: string) =>
            retentionEndpoints.policiesDelete.call({ params: { id } }),
        onSuccess: enhanced.policiesDelete.withInvalidationOnSuccess(),
    })
}

export function useEnforceRetention() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: RetentionSelection) =>
            retentionEndpoints.enforce.call(input),
        onSuccess: enhanced.enforce.withInvalidationOnSuccess(),
    })
}

export function useDryRunRetention() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: RetentionSelection) =>
            retentionEndpoints.dryRun.call(input),
        onSuccess: enhanced.dryRun.withInvalidationOnSuccess(),
    })
}
