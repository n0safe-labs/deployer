'use client'

import { createTanstackQueryUtils } from '@orpc/tanstack-query'
import { keepPreviousData } from '@tanstack/react-query'

import {
    secretsProvidersContract,
    type SecretsProviderHealth,
    type SecretsProviderKeyPreview,
    type SecretsProviderKeyPreviewBody,
    type SecretsProviderKind,
    type SecretsProviderRotate,
    type SecretsProviderUpdate,
    type SecretsProviderView,
} from '@deployer/bff-contracts/modules/secrets-providers'

import { orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import type { RouterContractClient } from '@orpc/contract'

/**
 * Data hooks for Settings → Secrets → Providers.
 *
 * The dashboard's composed client learns this namespace from
 * `packages/contracts/bff/index.ts`. Until that shared barrel is wired, the
 * hooks bind the same `orpcClient`/transport to the module contract directly:
 * no second link, no fetch, no cookie of its own. Delete the local view below
 * and switch the three `providerOrpc` uses to `orpc.secretsProviders` when the
 * barrel entry lands.
 */
const providerClient = orpcClient as unknown as RouterContractClient<{
    secretsProviders: typeof secretsProvidersContract
}>
const providerOrpc = createTanstackQueryUtils(providerClient)

const SCOPE = [providerOrpc.secretsProviders.key()] as const

export function useSecretsProviders() {
    return useQuery({
        ...providerOrpc.secretsProviders.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** One live probe of the saved configuration; it runs on mount, never on a poll. */
export function useSecretsProviderStatus(provider: SecretsProviderKind) {
    return useQuery({
        ...providerOrpc.secretsProviders.status.queryOptions({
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
            providerClient.secretsProviders.upsert({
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
            providerClient.secretsProviders.delete({ params: { provider } }),
        invalidate: SCOPE,
    })
}

export function useTestSecretsProvider() {
    return useMutationToast<SecretsProviderHealth, Error, SecretsProviderKind>({
        label: 'Test secrets provider',
        success: (result) => result.message,
        mutationFn: (provider) =>
            providerClient.secretsProviders.test({ params: { provider } }),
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
            providerClient.secretsProviders.rotate({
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
            providerClient.secretsProviders.keys({
                params: { provider },
                body,
            }),
    })
}
