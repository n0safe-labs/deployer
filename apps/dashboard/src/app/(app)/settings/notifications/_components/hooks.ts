'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type { NotificationPreferenceUpdate } from '@deployer/bff-contracts/modules/notifications'

import { useQuery } from '@/lib/query/tanstack'

import { notificationOrpc } from './client'

const SCOPE = [notificationOrpc.preferences.key()] as const

/** The caller's own routing, the event catalogue and the real SMTP state. */
export function useNotificationPreferences() {
    return useQuery({
        ...notificationOrpc.preferences.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useUpdateNotificationPreferences(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: NotificationPreferenceUpdate) =>
            notificationOrpc.updatePreferences.call(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}
