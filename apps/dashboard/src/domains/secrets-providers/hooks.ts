'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    SecretsProviderHealth,
    SecretsProviderKeyPreview,
    SecretsProviderKeyPreviewBody,
    SecretsProviderKind,
    SecretsProviderRotate,
    SecretsProviderUpdate,
    SecretsProviderView,
} from '@deployer/bff-contracts/modules/secrets-providers'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { secretsProvidersEndpoints } from './endpoints'
import { secretsProvidersInvalidations } from './invalidations'

/**
 * Data hooks for Settings → Secrets → Providers.
 *
 * The namespace is part of the composed BFF contract
 * (`packages/contracts/bff/index.ts`), so the shared `orpc` utilities carry the
 * same types, link and cookie as every other screen. A live status probe runs
 * on mount; it is never polled.
 */
export function useSecretsProviders() {
    return useQuery({
        ...secretsProvidersEndpoints.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** One live probe of the saved configuration; it runs on mount, never on a poll. */
export function useSecretsProviderStatus(provider: SecretsProviderKind) {
    return useQuery({
        ...secretsProvidersEndpoints.status.queryOptions({
            input: { params: { provider } },
        }),
        placeholderData: keepPreviousData,
        // A disabled or absent provider answers instantly from the store; a live
        // probe is only reused for the life of this screen visit.
        staleTime: 0,
    })
}

export function useSaveSecretsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretsProvidersEndpoints,
        secretsProvidersInvalidations,
        qc
    )
    return useMutationToast<
        SecretsProviderView,
        Error,
        { provider: SecretsProviderKind; body: SecretsProviderUpdate }
    >({
        label: 'Save secrets provider',
        success: (saved) => `${saved.name || 'Provider'} saved`,
        mutationFn: ({ provider, body }) =>
            secretsProvidersEndpoints.upsert.call({
                params: { provider },
                body,
            }),
        onSuccess: enhanced.upsert.withInvalidationOnSuccess(() => undefined),
    })
}

export function useDeleteSecretsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretsProvidersEndpoints,
        secretsProvidersInvalidations,
        qc
    )
    return useMutationToast<{ deleted: true }, Error, SecretsProviderKind>({
        label: 'Delete secrets provider',
        success: 'Provider deleted',
        mutationFn: (provider) =>
            secretsProvidersEndpoints.delete.call({ params: { provider } }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(() => undefined),
    })
}

export function useTestSecretsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretsProvidersEndpoints,
        secretsProvidersInvalidations,
        qc
    )
    return useMutationToast<SecretsProviderHealth, Error, SecretsProviderKind>({
        label: 'Test secrets provider',
        success: (result) => result.message,
        mutationFn: (provider) =>
            secretsProvidersEndpoints.test.call({ params: { provider } }),
        onSuccess: enhanced.test.withInvalidationOnSuccess(() => undefined),
    })
}

export function useRotateSecretsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        secretsProvidersEndpoints,
        secretsProvidersInvalidations,
        qc
    )
    return useMutationToast<
        SecretsProviderView,
        Error,
        { provider: SecretsProviderKind; body: SecretsProviderRotate }
    >({
        label: 'Rotate provider credentials',
        success: 'Credentials rotated',
        mutationFn: ({ provider, body }) =>
            secretsProvidersEndpoints.rotate.call({
                params: { provider },
                body,
            }),
        onSuccess: enhanced.rotate.withInvalidationOnSuccess(() => undefined),
    })
}

export function useSecretsProviderKeys() {
    return useMutationToast<
        SecretsProviderKeyPreview,
        Error,
        {
            provider: SecretsProviderKind
            body: SecretsProviderKeyPreviewBody
        }
    >({
        label: 'Preview provider keys',
        success: (result) =>
            result.keys.length === 0
                ? 'No keys at that path'
                : `${String(result.keys.length)} key${result.keys.length === 1 ? '' : 's'} found`,
        mutationFn: ({ provider, body }) =>
            secretsProvidersEndpoints.keys.call({
                params: { provider },
                body,
            }),
    })
}
