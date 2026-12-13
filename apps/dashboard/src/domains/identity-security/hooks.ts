'use client'

import {
    useMutation,
    useQuery,
    useQueryClient,
    type UseMutationResult,
    type UseQueryResult,
} from '@tanstack/react-query'

import { authClient, useSession } from '@/lib/auth'

import { assertAuthStatus, unwrapAuth } from './auth-errors'
import {
    devicesOf,
    otherDevicesOf,
    type DeviceRow,
    type DeviceSession,
} from './sessions'

export const DEVICE_SESSIONS_QUERY_KEY = [
    'identity-security',
    'sessions',
] as const

export function useDeviceSessions(): {
    query: UseQueryResult<readonly DeviceSession[]>
    rows: readonly DeviceRow[]
    currentId: string | null
    others: readonly DeviceRow[]
} {
    const session = useSession()
    const currentId = session.data?.session.id ?? null
    const query = useQuery({
        queryKey: DEVICE_SESSIONS_QUERY_KEY,
        queryFn: async (): Promise<readonly DeviceSession[]> => {
            const data = unwrapAuth(
                await authClient.listSessions(),
                'list-sessions'
            )
            return (Array.isArray(data) ? data : []) as readonly DeviceSession[]
        },
    })
    const rows = devicesOf(query.data ?? [], currentId)
    return { query, rows, currentId, others: otherDevicesOf(rows) }
}

export function useRevokeDevice(): UseMutationResult<void, unknown, string> {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (token: string) => {
            const data = unwrapAuth(
                await authClient.revokeSession({ token }),
                'revoke-session'
            )
            assertAuthStatus(data, 'revoke-session')
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: DEVICE_SESSIONS_QUERY_KEY,
            })
        },
    })
}

export function useRevokeOtherDevices(): UseMutationResult<
    void,
    unknown,
    void
> {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async () => {
            const data = unwrapAuth(
                await authClient.revokeOtherSessions(),
                'revoke-other-sessions'
            )
            assertAuthStatus(data, 'revoke-other-sessions')
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: DEVICE_SESSIONS_QUERY_KEY,
            })
        },
    })
}

export function useChangePassword(): UseMutationResult<
    { user?: unknown; token?: string | null },
    unknown,
    {
        currentPassword: string
        newPassword: string
        revokeOtherSessions: boolean
    }
> {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (input: {
            currentPassword: string
            newPassword: string
            revokeOtherSessions: boolean
        }): Promise<{ user?: unknown; token?: string | null }> => {
            const data = unwrapAuth(
                await authClient.changePassword(input),
                'change-password'
            )
            return (data ?? {}) as { user?: unknown; token?: string | null }
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: DEVICE_SESSIONS_QUERY_KEY,
            })
        },
    })
}
