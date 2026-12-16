'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    PlatformSecretCreate,
    PlatformSecretListQuery,
    PlatformSecretReveal,
    PlatformSecretRotate,
} from '@deployer/bff-contracts/modules/secrets-providers'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { platformSecretsEndpoints } from './endpoints'
import { platformSecretsInvalidations } from './invalidations'

export function usePlatformSecrets(
    query: Partial<PlatformSecretListQuery> = {}
) {
    return useQuery({
        ...platformSecretsEndpoints.list.queryOptions({
            input: {
                query: {
                    limit: query.limit ?? 100,
                    offset: query.offset ?? 0,
                    ...(query.kind === undefined ? {} : { kind: query.kind }),
                    ...(query.projectId === undefined
                        ? {}
                        : { projectId: query.projectId }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function usePlatformSecretHistory(secretId: string | null) {
    return useQuery({
        ...platformSecretsEndpoints.history.queryOptions({
            input: { params: { secretId: secretId ?? '' } },
        }),
        enabled: secretId !== null && secretId !== '',
    })
}

export function useCreatePlatformSecret(onCreated?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformSecretsEndpoints,
        platformSecretsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create platform secret',
        success: 'Platform secret created',
        mutationFn: (body: PlatformSecretCreate) =>
            platformSecretsEndpoints.create.call(body),
        onSuccess: enhanced.create.withInvalidationOnSuccess(() =>
            onCreated?.()
        ),
    })
}

export function useRotatePlatformSecret(onRotated?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformSecretsEndpoints,
        platformSecretsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Rotate platform secret',
        success: 'Platform secret rotated',
        mutationFn: (input: { secretId: string; body: PlatformSecretRotate }) =>
            platformSecretsEndpoints.rotate.call({
                params: { secretId: input.secretId },
                body: input.body,
            }),
        onSuccess: enhanced.rotate.withInvalidationOnSuccess(() =>
            onRotated?.()
        ),
    })
}

export function useDeletePlatformSecret(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformSecretsEndpoints,
        platformSecretsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete platform secret',
        success: 'Platform secret deleted',
        mutationFn: (secretId: string) =>
            platformSecretsEndpoints.delete.call({ params: { secretId } }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(() =>
            onDeleted?.()
        ),
    })
}

/** The one guarded read; the returned value is shown once and never cached in the list. */
export function useRevealPlatformSecret(
    onRevealed?: (result: PlatformSecretReveal) => void
) {
    return useMutationToast<PlatformSecretReveal, Error, string>({
        label: 'Reveal platform secret',
        success: 'Secret revealed',
        mutationFn: (secretId) =>
            platformSecretsEndpoints.reveal.call({ params: { secretId } }),
        onSuccess: (result) => {
            onRevealed?.(result)
        },
    })
}
