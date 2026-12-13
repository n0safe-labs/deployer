'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    CdnConfiguration,
    CdnConfigurationCreateBody,
    CdnConfigurationUpdateBody,
    CdnPurgeBody,
    CdnPurgeResult,
} from '@deployer/bff-contracts/modules/cdn'

import { wrapWithInvalidations } from '@/lib/query/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { cdnEndpoints } from './endpoints'
import { cdnInvalidations } from './invalidations'
import { purgeOutcomeText } from './model'

/**
 * Data hooks for `/edge` → CDN.
 *
 * The runtime owns the configuration rows, the published-host fact and the
 * purge ledger. `status` is the only source of "is a provider configured"; the
 * screen never guesses from a provider field.
 */
export function useCdnConfigurations() {
    return useQuery({
        ...cdnEndpoints.list.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

export function useCdnStatus() {
    return useQuery({
        ...cdnEndpoints.status.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCdnPurges(configId: string | null) {
    return useQuery({
        ...cdnEndpoints.purges.queryOptions({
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
    const enhanced = wrapWithInvalidations(
        cdnEndpoints,
        cdnInvalidations,
        queryClient
    )
    return useMutationToast<
        CdnConfiguration,
        Error,
        CdnConfigurationCreateBody | CdnConfigurationUpdateBody
    >({
        label: editing ? 'Save CDN configuration' : 'Add CDN configuration',
        success: (saved) => `${saved.host} saved`,
        mutationFn: (values) => {
            if (editing === null) {
                return cdnEndpoints.create.call(
                    values as CdnConfigurationCreateBody
                )
            }
            return cdnEndpoints.update.call({
                params: { id: editing.id },
                body: values as CdnConfigurationUpdateBody,
            })
        },
        onSuccess: editing
            ? enhanced.update.withInvalidationOnSuccess?.(() => {
                  onSaved?.()
              })
            : enhanced.create.withInvalidationOnSuccess?.(() => {
                  onSaved?.()
              }),
    })
}

export function useDeleteCdnConfiguration(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        cdnEndpoints,
        cdnInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete CDN configuration',
        success: 'CDN configuration deleted',
        mutationFn: (id: string) =>
            cdnEndpoints.delete.call({ params: { id } }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess?.(() => {
            onDeleted?.()
        }),
    })
}

/**
 * One purge, one honest result. Only a provider-accepted purge is a success;
 * a `refused` result is reported with the same sentence the dialog shows.
 */
export function usePurgeCdn(onSettled?: () => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        cdnEndpoints,
        cdnInvalidations,
        queryClient
    )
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
            cdnEndpoints.purge.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.purge.withInvalidationOnSuccess?.(() => {
            onSettled?.()
        }),
        onError: () => {
            onSettled?.()
        },
        // Preserved settle-path invalidation: a purge that throws still
        // lands a ledger row, and only this path sees the error case. On
        // success it repeats the declarative purges key, as before.
        onSettled: () => {
            void queryClient.invalidateQueries({
                queryKey: cdnEndpoints.purges.key(),
            })
        },
    })
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'
