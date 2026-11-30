'use client'

import { useMutation, useQuery } from '@tanstack/react-query'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

const key = (groupId: string, envKind: string | null) =>
    ['group-settings', groupId, envKind ?? '*'] as const

const resourceKey = (projectId: string) =>
    ['project-resource-config', projectId] as const

/**
 * The project's service quota and resource defaults. A real project group carries the
 * project id, so the group's Settings tab is where the quota is raised.
 */
export function useProjectResourceConfig(projectId: string) {
    return useQuery({
        ...orpc.projects.resourceConfig.read.queryOptions({
            input: { params: { projectId } },
        }),
        staleTime: 5_000,
    })
}

/** Saves only the fields the panel changed; the project service validates the rest. */
export function useUpdateProjectResourceConfig(projectId: string) {
    return useMutationToast({
        label: 'Save service limits',
        success: 'Service limits saved',
        mutationFn: (input: {
            maxServicesPerProject?: number
            defaultCpuLimit?: string
            defaultMemoryLimit?: string
        }) =>
            orpcClient.projects.resourceConfig.update({
                params: { projectId },
                body: input,
            }),
        invalidate: [resourceKey(projectId)],
    })
}

/** A group's settings with its ladder and effective values for one environment. */
export function useGroupSettings(
    groupId: string,
    envKind: string | null = null
) {
    return useQuery({
        ...orpc.groups.settings.read.queryOptions({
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
    return useMutationToast({
        label: 'Save group settings',
        success: 'Group settings saved',
        mutationFn: (input: {
            set: Record<string, unknown>
            unset: string[]
            enforced: boolean
            expectedEtag: string | undefined
            envKind?: string | null
        }) =>
            orpcClient.groups.settings.patch({
                params: { groupId },
                body: {
                    set: input.set,
                    unset: input.unset,
                    enforced: input.enforced,
                    ...(input.envKind === undefined || input.envKind === null
                        ? {}
                        : { envKind: input.envKind }),
                    ...(input.expectedEtag === undefined
                        ? {}
                        : { expectedEtag: input.expectedEtag }),
                },
            }),
        invalidate: [key(groupId, envKind)],
    })
}

/** Why a key has its value: the per-level trace. */
export function useGroupSettingExplanation(
    groupId: string,
    settingKey: string | null
) {
    return useQuery({
        ...orpc.groups.settings.explain.queryOptions({
            input: {
                params: { groupId },
                query: { key: settingKey ?? '' },
            },
        }),
        enabled: settingKey !== null,
        staleTime: 10_000,
    })
}
