'use client'

import { useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { groupSettingsEndpoints } from './endpoints'
import { groupSettingsInvalidations } from './invalidations'

/**
 * The project's service quota and resource defaults. A real project group carries the
 * project id, so the group's Settings tab is where the quota is raised.
 */
export function useProjectResourceConfig(projectId: string) {
    return useQuery({
        ...groupSettingsEndpoints.resourceConfigRead.queryOptions({
            input: { params: { projectId } },
        }),
        staleTime: 5_000,
    })
}

/** Saves only the fields the panel changed; the project service validates the rest. */
export function useUpdateProjectResourceConfig(projectId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        groupSettingsEndpoints,
        groupSettingsInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save service limits',
        success: 'Service limits saved',
        mutationFn: (input: {
            maxServicesPerProject?: number
            defaultCpuLimit?: string
            defaultMemoryLimit?: string
        }) =>
            groupSettingsEndpoints.resourceConfigUpdate.call({
                params: { projectId },
                body: input,
            }),
        onSuccess: enhanced.resourceConfigUpdate.withInvalidationOnSuccess(),
    })
}

/** A group's settings with its ladder and effective values for one environment. */
export function useGroupSettings(
    groupId: string,
    envKind: string | null = null
) {
    return useQuery({
        ...groupSettingsEndpoints.groupSettingsRead.queryOptions({
            input: {
                params: { groupId },
                ...(envKind === null ? {} : { query: { envKind } }),
            },
        }),
        staleTime: 5_000,
    })
}

/** The only writer for group values; `enforced` locks the keys below the group. */
export function usePatchGroupSettings(
    groupId: string,
    envKind: string | null = null
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        groupSettingsEndpoints,
        groupSettingsInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save group settings',
        success: 'Group settings saved',
        mutationFn: (input: {
            set: Record<string, unknown>
            unset: string[]
            enforced: boolean
            expectedEtag: string | undefined
            envKind?: string | null
        }) => {
            const scope = input.envKind === undefined ? envKind : input.envKind
            return groupSettingsEndpoints.groupSettingsPatch.call({
                params: { groupId },
                body: {
                    set: input.set,
                    unset: input.unset,
                    enforced: input.enforced,
                    ...(scope === null ? {} : { envKind: scope }),
                    ...(input.expectedEtag === undefined
                        ? {}
                        : { expectedEtag: input.expectedEtag }),
                },
            })
        },
        onSuccess: enhanced.groupSettingsPatch.withInvalidationOnSuccess(),
    })
}

/** Why a key has its value: the per-level trace. */
export function useGroupSettingExplanation(
    groupId: string,
    settingKey: string | null,
    envKind: string | null = null
) {
    return useQuery({
        ...groupSettingsEndpoints.groupSettingsExplain.queryOptions({
            input: {
                params: { groupId },
                query: {
                    key: settingKey ?? '',
                    ...(envKind === null ? {} : { envKind }),
                },
            },
        }),
        enabled: settingKey !== null,
        staleTime: 10_000,
    })
}

/** Stored values on this group's lineage/subtree that fall outside their allow chain. */
export function useGroupSettingViolations(
    groupId: string,
    envKind: string | null = null
) {
    return useQuery({
        ...groupSettingsEndpoints.groupSettingsViolations.queryOptions({
            input: {
                params: { groupId },
                ...(envKind === null ? {} : { query: { envKind } }),
            },
        }),
        staleTime: 5_000,
    })
}
