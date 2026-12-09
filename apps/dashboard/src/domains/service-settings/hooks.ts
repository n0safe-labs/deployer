'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { ServiceSettingsImpactView } from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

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
        ...orpc.services.settings.queryOptions({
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
    return useMutationToast({
        label: 'Save settings',
        success: 'Settings saved',
        mutationFn: (patch: SettingsPatch) =>
            orpcClient.services.patchSettings({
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
        invalidate: [orpc.services.settings.key()],
        onSuccess: (view) => {
            queryClient.setQueryData(
                orpc.services.settings.queryOptions({
                    input: settingsInput(serviceId, environmentKind),
                }).queryKey,
                view
            )
        },
    })
}

/** Predict what the pending change does; nothing is written. */
export function usePreviewSettings(
    serviceId: string,
    environmentKind: string | null
) {
    return useMutation<ServiceSettingsImpactView, Error, SettingsPatch>({
        mutationFn: (patch: SettingsPatch) =>
            orpcClient.services.settingsImpact({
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
        ...orpc.services.explainSetting.queryOptions({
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
