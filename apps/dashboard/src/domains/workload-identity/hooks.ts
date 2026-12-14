'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    WorkloadIdentity,
    WorkloadIdentityPatchInput,
} from '@deployer/bff-contracts/modules/workload-identity'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { workloadIdentityEndpoints } from './endpoints'
import { workloadIdentityInvalidations } from './invalidations'

/**
 * Workload-identity hooks for Settings → Workload identity.
 *
 * The list answers an `{ items }` wrapper; every write refreshes the
 * workload-identity scope through the trio in `./invalidations`.
 */

export function useWorkloadIdentities() {
    return useQuery({
        ...workloadIdentityEndpoints.list.queryOptions({ input: {} }),
        select: (data) => data.items,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

export function useCreateWorkloadIdentity() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        workloadIdentityEndpoints,
        workloadIdentityInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.create.mutationOptions(),
        label: 'Add identity',
        success: (identity: WorkloadIdentity) =>
            `Identity “${identity.name}” added`,
    })
}

export function useUpdateWorkloadIdentity(id: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        workloadIdentityEndpoints,
        workloadIdentityInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save identity',
        success: 'Identity saved',
        // The id stays in the closure, so the variables remain the patch
        // input (as before); invalidation rides onSuccess.
        mutationFn: (input: WorkloadIdentityPatchInput) =>
            workloadIdentityEndpoints.update.call({
                params: { id },
                body: input,
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() => undefined),
    })
}

export function useRevokeWorkloadIdentity() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        workloadIdentityEndpoints,
        workloadIdentityInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Revoke identity',
        success: (identity: WorkloadIdentity) =>
            `Identity “${identity.name}” revoked`,
        // The variables remain the bare id (as before); invalidation rides
        // onSuccess.
        mutationFn: (id: string) =>
            workloadIdentityEndpoints.revoke.call({ params: { id } }),
        onSuccess: enhanced.revoke.withInvalidationOnSuccess(() => undefined),
    })
}
