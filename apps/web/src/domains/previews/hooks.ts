'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { previewEndpoints } from './endpoints'

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isIdUsable(id: string | undefined | null): id is string {
    return typeof id === 'string' && UUID_RE.test(id)
}

const listKey = (projectId: string) =>
    previewEndpoints.listProject.queryOptions({
        input: { params: { projectId } },
    }).queryKey

/** The project's previews with TTL, PR link and resource facts. */
export function useProjectPreviews(projectId: string) {
    return useQuery({
        ...previewEndpoints.listProject.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: isIdUsable(projectId),
    })
}

/** Push a preview's TTL out by `hours` (default 24). */
export function useExtendPreview(projectId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        ...previewEndpoints.extend.mutationOptions(),
        onSuccess: async () => {
            await queryClient.invalidateQueries({
                queryKey: listKey(projectId),
            })
        },
    })
}

/**
 * Destroy a preview now. `confirm: true` is required by the contract, so the
 * caller must have asked the operator first.
 */
export function useDestroyPreview(projectId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        ...previewEndpoints.destroy.mutationOptions(),
        onSuccess: async () => {
            await queryClient.invalidateQueries({
                queryKey: listKey(projectId),
            })
        },
    })
}
