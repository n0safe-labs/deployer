'use client'

import { useQueryClient } from '@tanstack/react-query'

import { adminEndpoints } from '@/domains/admin/endpoints'
import { userEndpoints } from '@/domains/user/endpoints'

/**
 * Refresh every access read after a platform mutation.
 *
 * The admin domain's hooks invalidate their own `admin.listUsers` key, but the
 * access surfaces read the contract directly (`user.list`, `user.count`,
 * `user.findById`) plus the person's session list. One call keeps the
 * directory, the person page and the review counts in step with the write.
 */
export function useInvalidateAccess() {
    const queryClient = useQueryClient()
    return async (userId: string) => {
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
            queryClient.invalidateQueries({
                queryKey: adminEndpoints.listSessions.key({
                    input: { userId },
                }),
            }),
        ])
    }
}
