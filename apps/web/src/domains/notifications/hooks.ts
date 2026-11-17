'use client'

import { useMutation, useQuery } from '@tanstack/react-query'

import type { NotificationChannel } from '@deployer/identity-contracts'

import { wrapWithInvalidations } from '@/domains/shared/helpers'

import { notificationEndpoints } from './endpoints'
import { notificationInvalidations } from './invalidations'

const enhanced = wrapWithInvalidations(
    notificationEndpoints,
    notificationInvalidations
)

export type { NotificationChannel }

/** Channels visible to the caller: every platform channel, plus one project's when given. */
export function useNotificationChannels(
    options: { projectId?: string; enabled?: boolean } = {}
) {
    return useQuery({
        ...notificationEndpoints.list.queryOptions({
            input:
                options.projectId === undefined
                    ? {}
                    : { projectId: options.projectId },
        }),
        enabled: options.enabled ?? true,
    })
}

export function useCreateNotificationChannel() {
    return useMutation(
        notificationEndpoints.create.mutationOptions({
            onSuccess: enhanced.create.withInvalidationOnSuccess(),
        })
    )
}

export function useUpdateNotificationChannel() {
    return useMutation(
        notificationEndpoints.update.mutationOptions({
            onSuccess: enhanced.update.withInvalidationOnSuccess(),
        })
    )
}

export function useDeleteNotificationChannel() {
    return useMutation(
        notificationEndpoints.remove.mutationOptions({
            onSuccess: enhanced.remove.withInvalidationOnSuccess(),
        })
    )
}

/** A real send through the channel's adapter: the answer says delivered or why not. */
export function useTestNotificationChannel() {
    return useMutation(notificationEndpoints.test.mutationOptions({}))
}
