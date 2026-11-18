'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'

const registry = orpc.providers.registry

/**
 * Container-registry credentials (CLUSTER-050), served by
 * `orpc.providers.registry.*`. The read model carries no password: the API keeps
 * it write-only, so a credential can never come back to the browser.
 */
export function useRegistries() {
    return useQuery(registry.list.queryOptions({ input: {} }))
}

function useInvalidateRegistries() {
    const queryClient = useQueryClient()
    return () =>
        queryClient.invalidateQueries({
            queryKey: registry.list.queryKey({ input: {} }),
        })
}

export function useCreateRegistry() {
    const invalidate = useInvalidateRegistries()
    return useMutation(
        registry.create.mutationOptions({
            onSuccess: () => invalidate(),
        })
    )
}

export function useUpdateRegistry() {
    const invalidate = useInvalidateRegistries()
    return useMutation(
        registry.update.mutationOptions({
            onSuccess: () => invalidate(),
        })
    )
}

export function useDeleteRegistry() {
    const invalidate = useInvalidateRegistries()
    return useMutation(
        registry.delete.mutationOptions({
            onSuccess: () => invalidate(),
        })
    )
}

/** Live `GET /v2/` probe with the stored credential; the answer is a result, not an error. */
export function useCheckRegistryConnection() {
    return useMutation(registry.checkConnection.mutationOptions())
}
