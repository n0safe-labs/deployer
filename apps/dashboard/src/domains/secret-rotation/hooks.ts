'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    SecretRotationPolicy,
    SecretRotationPolicyCreate,
    SecretRotationPolicyStatus,
    SecretRotationPolicyUpdate,
    SecretRotationReveal,
    SecretRotationRun,
    SecretRotationTargetKind,
} from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { copy } from './copy'
import { secretRotationEndpoints } from './endpoints'
import { secretRotationInvalidations } from './invalidations'

export type SecretRotationTargetKindFilter = SecretRotationTargetKind | 'all'
export type SecretRotationStatusFilter = SecretRotationPolicyStatus | 'all'

export interface SecretRotationPolicyFilters {
    readonly targetKind: SecretRotationTargetKindFilter
    readonly status: SecretRotationStatusFilter
    readonly limit: number
    readonly offset: number
}

/** Scheduler health. Shown only when the server answered; never defaulted healthy. */
export function useSecretRotationHealth(enabled = true) {
    return useQuery({
        ...secretRotationEndpoints.health.queryOptions({ input: {} }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

/** One offset/limit page of policies, with the server's total for Pagination. */
export function useSecretRotationPolicies(
    filters: SecretRotationPolicyFilters,
    enabled = true
) {
    return useQuery({
        ...secretRotationEndpoints.policiesList.queryOptions({
            input: {
                query: {
                    ...(filters.targetKind === 'all'
                        ? {}
                        : { targetKind: filters.targetKind }),
                    ...(filters.status === 'all'
                        ? {}
                        : { status: filters.status }),
                    limit: filters.limit,
                    offset: filters.offset,
                },
            },
        }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useSecretRotationPolicy(policyId: string | null) {
    return useQuery({
        ...secretRotationEndpoints.policiesGet.queryOptions({
            input: { params: { policyId: policyId ?? '' } },
        }),
        enabled: policyId !== null && policyId !== '',
    })
}

export function useSecretRotationRuns(policyId: string | null, limit = 50) {
    return useQuery({
        ...secretRotationEndpoints.policiesRuns.queryOptions({
            input: {
                params: { policyId: policyId ?? '' },
                query: { limit },
            },
        }),
        enabled: policyId !== null && policyId !== '',
    })
}

export function useSecretRotationLeases(policyId: string | null, limit = 50) {
    return useQuery({
        ...secretRotationEndpoints.policiesLeases.queryOptions({
            input: {
                params: { policyId: policyId ?? '' },
                query: { limit },
            },
        }),
        enabled: policyId !== null && policyId !== '',
    })
}

export function useCreateSecretRotationPolicy(
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretRotationEndpoints,
        secretRotationInvalidations,
        qc
    )
    return useMutationToast<
        SecretRotationPolicy,
        Error,
        SecretRotationPolicyCreate
    >({
        label: copy.toasts.createLabel,
        success: copy.toasts.createSuccess,
        mutationFn: (body) => secretRotationEndpoints.policiesCreate.call(body),
        onSuccess: enhanced.policiesCreate.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useUpdateSecretRotationPolicy(
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretRotationEndpoints,
        secretRotationInvalidations,
        qc
    )
    return useMutationToast<
        SecretRotationPolicy,
        Error,
        { policyId: string; body: SecretRotationPolicyUpdate }
    >({
        label: copy.toasts.updateLabel,
        success: copy.toasts.updateSuccess,
        mutationFn: ({ policyId, body }) =>
            secretRotationEndpoints.policiesUpdate.call({
                params: { policyId },
                body,
            }),
        onSuccess: enhanced.policiesUpdate.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useDeleteSecretRotationPolicy(
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretRotationEndpoints,
        secretRotationInvalidations,
        qc
    )
    return useMutationToast<{ deleted: true }, Error, string>({
        label: copy.toasts.deleteLabel,
        success: copy.toasts.deleteSuccess,
        mutationFn: (policyId) =>
            secretRotationEndpoints.policiesDelete.call({
                params: { policyId },
            }),
        onSuccess: enhanced.policiesDelete.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useRotateSecretRotationNow() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretRotationEndpoints,
        secretRotationInvalidations,
        qc
    )
    return useMutationToast<SecretRotationRun, Error, string>({
        label: copy.toasts.rotateNowLabel,
        success: copy.toasts.rotateNowSuccess,
        successWhen: (run) => run.status === 'succeeded',
        failure: (run) => copy.toasts.rotateNowFailure(run.status, run.error),
        mutationFn: (policyId) =>
            secretRotationEndpoints.policiesRotateNow.call({
                params: { policyId },
                body: {},
            }),
        onSuccess: enhanced.policiesRotateNow.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

/**
 * The one-time reveal.
 *
 * No toast wrapper: the result is rendered by the dialog and cleared on close.
 * `gcTime: 0` plus `reset` on close keeps the credential out of the mutation
 * cache; invalidation only refreshes lease state and never writes the value
 * into a query key or query data.
 */
export function useRevealSecretRotationLease() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretRotationEndpoints,
        secretRotationInvalidations,
        qc
    )
    const mutation = useMutation<SecretRotationReveal, Error, string>({
        retry: false,
        gcTime: 0,
        mutationFn: (leaseId) =>
            secretRotationEndpoints.leaseReveal.call({
                params: { leaseId },
                body: {},
            }),
        onSuccess: enhanced.leaseReveal.withInvalidationOnSuccess(
            () => undefined
        ),
    })
    return { ...mutation, pending: mutation.isPending }
}
