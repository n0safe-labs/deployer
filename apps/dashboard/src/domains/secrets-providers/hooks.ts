'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    SecretsProviderHealth,
    SecretsProviderKeyPreview,
    SecretsProviderKeyPreviewBody,
    SecretsProviderKind,
    SecretsProviderRotate,
    SecretsProviderUpdate,
    SecretsProviderView,
} from '@deployer/bff-contracts/modules/secrets-providers'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * Data hooks for Settings → Secrets → Providers.
 *
 * The namespace is part of the composed BFF contract
 * (`packages/contracts/bff/index.ts`), so the shared `orpc` utilities carry the
 * same types, link and cookie as every other screen. A live status probe runs
 * on mount; it is never polled.
 */
const SCOPE = [orpc.secretsProviders.key()] as const

export function useSecretsProviders() {
    return useQuery({
        ...orpc.secretsProviders.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** One live probe of the saved configuration; it runs on mount, never on a poll. */
export function useSecretsProviderStatus(provider: SecretsProviderKind) {
    return useQuery({
        ...orpc.secretsProviders.status.queryOptions({
            input: { params: { provider } },
        }),
        placeholderData: keepPreviousData,
        // A disabled or absent provider answers instantly from the store; a live
        // probe is only reused for the life of this screen visit.
        staleTime: 0,
    })
}

export function useSaveSecretsProvider() {
    return useMutationToast<
        SecretsProviderView,
        Error,
        { provider: SecretsProviderKind; body: SecretsProviderUpdate }
    >({
        label: 'Save secrets provider',
        success: (saved) => `${saved.name || 'Provider'} saved`,
        mutationFn: ({ provider, body }) =>
            orpcClient.secretsProviders.upsert({
                params: { provider },
                body,
            }),
        invalidate: SCOPE,
    })
}

export function useDeleteSecretsProvider() {
    return useMutationToast<{ deleted: true }, Error, SecretsProviderKind>({
        label: 'Delete secrets provider',
        success: 'Provider deleted',
        mutationFn: (provider) =>
            orpcClient.secretsProviders.delete({ params: { provider } }),
        invalidate: SCOPE,
    })
}

export function useTestSecretsProvider() {
    return useMutationToast<SecretsProviderHealth, Error, SecretsProviderKind>({
        label: 'Test secrets provider',
        success: (result) => result.message,
        mutationFn: (provider) =>
            orpcClient.secretsProviders.test({ params: { provider } }),
        invalidate: SCOPE,
    })
}

export function useRotateSecretsProvider() {
    return useMutationToast<
        SecretsProviderView,
        Error,
        { provider: SecretsProviderKind; body: SecretsProviderRotate }
    >({
        label: 'Rotate provider credentials',
        success: 'Credentials rotated',
        mutationFn: ({ provider, body }) =>
            orpcClient.secretsProviders.rotate({
                params: { provider },
                body,
            }),
        invalidate: SCOPE,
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
            orpcClient.secretsProviders.keys({
                params: { provider },
                body,
            }),
    })
}
