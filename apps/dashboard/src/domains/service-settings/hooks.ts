'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { ServiceSettingsImpactView } from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { serviceSettingsEndpoints } from './endpoints'
import { serviceSettingsInvalidations } from './invalidations'

import type { SettingsPatch } from './model'

/** The same input for the read and the write's cache update; the keys must match. */
function settingsInput(serviceId: string, environmentKind: string | null) {
    return {
        params: { serviceId },
        query: environmentKind === null ? {} : { environmentKind },
    }
}

/** The registry read model: every declared key with provenance; one call, one etag. */
export function useServiceSettings(
    serviceId: string,
    environmentKind: string | null
) {
    return useQuery({
        ...serviceSettingsEndpoints.settings.queryOptions({
            input: settingsInput(serviceId, environmentKind),
        }),
        staleTime: 5_000,
    })
}

/** The only writer. `expectedEtag` turns a concurrent edit into a conflict, not a silent overwrite. */
export function usePatchServiceSettings(
    serviceId: string,
    environmentKind: string | null,
    expectedEtag: string | undefined
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceSettingsEndpoints,
        serviceSettingsInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save settings',
        success: 'Settings saved',
        mutationFn: (patch: SettingsPatch) =>
            serviceSettingsEndpoints.patchSettings.call({
                params: { serviceId },
                body: {
                    set: patch.set,
                    unset: patch.unset,
                    ...(environmentKind === null ? {} : { environmentKind }),
                    ...(expectedEtag === undefined ? {} : { expectedEtag }),
                },
            }),
        // The router key covers every environment's read; the write's own view lands in the
        // cache immediately so the form re-renders with the new values and the new etag.
        onSuccess: enhanced.patchSettings.withInvalidationOnSuccess((view) => {
            queryClient.setQueryData(
                serviceSettingsEndpoints.settings.queryOptions({
                    input: settingsInput(serviceId, environmentKind),
                }).queryKey,
                view as Awaited<
                    ReturnType<
                        typeof serviceSettingsEndpoints.patchSettings.call
                    >
                >
            )
        }),
    })
}

/**
 * Predict what the pending change does; nothing is written.
 *
 * The mutate input stays the `SettingsPatch` (service and environment are
 * this hook's closures, as before), so this cannot use the endpoint's
 * `mutationOptions` directly without changing the hook's signature; it
 * calls the endpoint with the assembled input instead. The prediction is
 * read-like and invalidates nothing, so there is no invalidation wrapper.
 */
export function usePreviewSettings(
    serviceId: string,
    environmentKind: string | null
) {
    return useMutation<ServiceSettingsImpactView, Error, SettingsPatch>({
        mutationFn: (patch: SettingsPatch) =>
            serviceSettingsEndpoints.settingsImpact.call({
                params: { id: serviceId },
                body: {
                    set: patch.set,
                    unset: patch.unset,
                    ...(environmentKind === null ? {} : { environmentKind }),
                },
            }),
    })
}

/** Why a key has its value; fetched on demand by the provenance popover. */
export function useExplainSetting(
    serviceId: string,
    key: string,
    environmentKind: string | null,
    enabled: boolean
) {
    return useQuery({
        ...serviceSettingsEndpoints.explainSetting.queryOptions({
            input: {
                params: { serviceId },
                query: {
                    key,
                    ...(environmentKind === null ? {} : { environmentKind }),
                },
            },
        }),
        enabled,
        staleTime: 10_000,
    })
}
