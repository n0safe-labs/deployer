'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'

/**
 * The per-environment variable layer (`project.environment-variables`).
 *
 * The contracts and the API exist but no domain hook maps them yet, so these
 * four reads/writes live beside the editor that uses them instead of adding a
 * second entry point to `domains/project`.
 */

const paramsOf = (projectId: string, environmentId: string) => ({
    params: { id: projectId, environmentId },
})

export function useEnvironmentVariables(
    projectId: string,
    environmentId: string,
    enabled = true
) {
    return useQuery({
        ...orpc.project.listEnvironmentVariables.queryOptions({
            input: paramsOf(projectId, environmentId),
        }),
        enabled,
    })
}

export function useResolvedEnvironmentVariables(
    projectId: string,
    environmentId: string,
    enabled = true
) {
    return useQuery({
        ...orpc.project.resolveEnvironmentVariables.queryOptions({
            input: { ...paramsOf(projectId, environmentId), query: {} },
        }),
        enabled,
    })
}

/** Both variable reads after any write: the stored rows and the resolution. */
function useInvalidateVariables(projectId: string, environmentId: string) {
    const queryClient = useQueryClient()
    return () =>
        Promise.all([
            queryClient.invalidateQueries({
                queryKey: orpc.project.listEnvironmentVariables.queryKey({
                    input: paramsOf(projectId, environmentId),
                }),
            }),
            queryClient.invalidateQueries({
                queryKey: orpc.project.resolveEnvironmentVariables.queryKey({
                    input: {
                        ...paramsOf(projectId, environmentId),
                        query: {},
                    },
                }),
            }),
        ])
}

export function useCreateEnvironmentVariable(
    projectId: string,
    environmentId: string
) {
    const invalidate = useInvalidateVariables(projectId, environmentId)
    return useMutation({
        ...orpc.project.createEnvironmentVariable.mutationOptions({
            onSuccess: () => invalidate(),
        }),
    })
}

export function useUpdateEnvironmentVariable(
    projectId: string,
    environmentId: string
) {
    const invalidate = useInvalidateVariables(projectId, environmentId)
    return useMutation({
        ...orpc.project.updateEnvironmentVariable.mutationOptions({
            onSuccess: () => invalidate(),
        }),
    })
}

export function useDeleteEnvironmentVariable(
    projectId: string,
    environmentId: string
) {
    const invalidate = useInvalidateVariables(projectId, environmentId)
    return useMutation({
        ...orpc.project.deleteEnvironmentVariable.mutationOptions({
            onSuccess: () => invalidate(),
        }),
    })
}
