'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'

/**
 * The per-environment variable layer (`project.environment-variables`).
 *
 * The API exposes the layer as one replaceable list: a PUT of the complete
 * environment layer, where a key absent from the array is deleted. The editor's
 * per-row actions therefore read the current list, apply one change, and write
 * the list back — one owner of the write, no per-row endpoints to keep in step.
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

/** The complete environment layer after a write: the stored rows, masked. */
export function useWriteEnvironmentVariables(
    projectId: string,
    environmentId: string
) {
    const queryClient = useQueryClient()
    return useMutation({
        ...orpc.project.updateEnvironmentVariables.mutationOptions({
            onSuccess: () =>
                queryClient.invalidateQueries({
                    queryKey: orpc.project.listEnvironmentVariables.queryKey({
                        input: paramsOf(projectId, environmentId),
                    }),
                }),
        }),
    })
}
