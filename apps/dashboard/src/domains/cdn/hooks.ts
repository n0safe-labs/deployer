'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    CdnConfiguration,
    CdnConfigurationCreateBody,
    CdnConfigurationUpdateBody,
    CdnPurgeBody,
    CdnPurgeResult,
} from '@deployer/bff-contracts/modules/cdn'

import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { cdnClient, cdnOrpc } from './client'
import { purgeOutcomeText } from './model'

const SCOPE = [cdnOrpc.list.key()] as const

/**
 * Data hooks for `/edge` → CDN.
 *
 * The runtime owns the configuration rows, the published-host fact and the
 * purge ledger. `status` is the only source of "is a provider configured"; the
 * screen never guesses from a provider field.
 */
export function useCdnConfigurations() {
    return useQuery({
        ...cdnOrpc.list.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

export function useCdnStatus() {
    return useQuery({
        ...cdnOrpc.status.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCdnPurges(configId: string | null) {
    return useQuery({
        ...cdnOrpc.purges.queryOptions({
            input: {
                params: { id: configId ?? ZERO_UUID },
                query: { limit: 50 },
            },
        }),
        enabled: configId !== null,
        placeholderData: keepPreviousData,
    })
}

export function useSaveCdnConfiguration(
    editing: CdnConfiguration | null,
    onSaved?: () => void
) {
    const queryClient = useQueryClient()
    return useMutationToast<
        CdnConfiguration,
        Error,
        CdnConfigurationCreateBody | CdnConfigurationUpdateBody
    >({
        label: editing ? 'Save CDN configuration' : 'Add CDN configuration',
        success: (saved) => `${saved.host} saved`,
        mutationFn: (values) => {
            if (editing === null) {
                return cdnClient.create(values as CdnConfigurationCreateBody)
            }
            return cdnClient.update({
                params: { id: editing.id },
                body: values as CdnConfigurationUpdateBody,
            })
        },
        invalidate: SCOPE,
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: cdnOrpc.list.key(),
            })
            void queryClient.invalidateQueries({
                queryKey: cdnOrpc.status.key(),
            })
            onSaved?.()
        },
    })
}

export function useDeleteCdnConfiguration(onDeleted?: () => void) {
    return useMutationToast({
        label: 'Delete CDN configuration',
        success: 'CDN configuration deleted',
        mutationFn: (id: string) => cdnClient.delete({ params: { id } }),
        invalidate: SCOPE,
        onSuccess: () => {
            onDeleted?.()
        },
    })
}

/**
 * One purge, one honest result. Only a provider-accepted purge is a success;
 * a `refused` result is reported with the same sentence the dialog shows.
 */
export function usePurgeCdn(onSettled?: () => void) {
    const queryClient = useQueryClient()
    return useMutationToast<
        CdnPurgeResult,
        Error,
        { id: string; body: CdnPurgeBody }
    >({
        label: 'Purge CDN cache',
        success: (result) => purgeOutcomeText(result),
        successWhen: (result) => result.outcome === 'purged',
        failure: (result) => purgeOutcomeText(result),
        mutationFn: (input) =>
            cdnClient.purge({ params: { id: input.id }, body: input.body }),
        invalidate: [cdnOrpc.list.key(), cdnOrpc.purges.key()],
        onSuccess: () => {
            onSettled?.()
        },
        onError: () => {
            onSettled?.()
        },
        onSettled: () => {
            void queryClient.invalidateQueries({
                queryKey: cdnOrpc.purges.key(),
            })
        },
    })
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'
