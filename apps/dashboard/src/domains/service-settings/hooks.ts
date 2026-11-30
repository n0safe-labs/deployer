'use client'

import { useMutation, useQuery } from '@tanstack/react-query'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import type { ServiceSettingsImpactView } from '@deployer/bff-contracts'

import type { SettingsPatch } from './model'

const settingsKey = (serviceId: string, environmentKind: string | null) =>
    ['service-settings', serviceId, environmentKind ?? 'service'] as const

/** The registry read model: every declared key with provenance; one call, one etag. */
export function useServiceSettings(
    serviceId: string,
    environmentKind: string | null
) {
    return useQuery({
        ...orpc.services.settings.queryOptions({
            input: {
                params: { serviceId },
                query: {
                    ...(environmentKind === null
                        ? {}
                        : { environmentKind }),
                },
            },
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
    return useMutationToast({
        label: 'Save settings',
        success: 'Settings saved',
        mutationFn: (patch: SettingsPatch) =>
            orpcClient.services.patchSettings({
                params: { serviceId },
                body: {
                    set: patch.set,
                    unset: patch.unset,
                    ...(environmentKind === null
                        ? {}
                        : { environmentKind }),
                    ...(expectedEtag === undefined
                        ? {}
                        : { expectedEtag }),
                },
            }),
        invalidate: [settingsKey(serviceId, environmentKind)],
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
                    ...(environmentKind === null
                        ? {}
                        : { environmentKind }),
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
                    ...(environmentKind === null
                        ? {}
                        : { environmentKind }),
                },
            },
        }),
        enabled,
        staleTime: 10_000,
    })
}
