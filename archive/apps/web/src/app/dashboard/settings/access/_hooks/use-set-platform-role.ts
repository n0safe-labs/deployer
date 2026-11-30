'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import { userEndpoints } from '@/domains/user/endpoints'
import { orpc } from '@/lib/orpc'

/**
 * Change a platform role, including a custom one.
 *
 * The admin domain's `setRole` schema still narrows the value to the built-in
 * role enum, so it cannot assign the custom roles the API accepts. This calls
 * the contract the server actually enforces (`user.setRole`, any catalogue
 * slug) and invalidates the same reads the directory renders.
 */
export function useSetPlatformRole() {
    const queryClient = useQueryClient()
    return useMutation(
        orpc.user.setRole.mutationOptions({
            onSuccess: async () => {
                await Promise.all([
                    queryClient.invalidateQueries({
                        queryKey: userEndpoints.list.key(),
                    }),
                    queryClient.invalidateQueries({
                        queryKey: userEndpoints.count.key(),
                    }),
                    queryClient.invalidateQueries({
                        queryKey: userEndpoints.findById.key(),
                    }),
                ])
            },
        })
    )
}
