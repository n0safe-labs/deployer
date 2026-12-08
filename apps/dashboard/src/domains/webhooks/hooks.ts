'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    Webhook,
    WebhookCreateBody,
    WebhookDeliveryStatus,
    WebhookUpdateBody,
} from '@deployer/bff-contracts/modules/webhooks'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

const SCOPE = [orpc.webhooks.key()] as const

/**
 * Data hooks for Settings → Webhooks.
 *
 * The runtime owns the subscriptions, the encrypted secret, the event consumer
 * and the delivery ledger. These hooks only read the screen shape and
 * invalidate the one scope after a write, test or rotation — no polling: the
 * ledger is refreshed on demand, unlike a live log stream.
 */
export function useWebhooks() {
    return useQuery({
        ...orpc.webhooks.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useWebhookDeliveries(input: {
    subscriptionId?: string
    status?: WebhookDeliveryStatus
    limit?: number
}) {
    return useQuery({
        ...orpc.webhooks.deliveries.queryOptions({
            input: {
                query: {
                    ...(input.subscriptionId === undefined
                        ? {}
                        : { subscriptionId: input.subscriptionId }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    limit: input.limit ?? 50,
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useWebhookDelivery(id: string | null) {
    return useQuery({
        ...orpc.webhooks.delivery.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

export function useSaveWebhook(editing: Webhook | null, onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutationToast<
        Webhook,
        Error,
        WebhookCreateBody | WebhookUpdateBody
    >({
        label: editing ? 'Save webhook' : 'Add webhook',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (values) => {
            if (editing === null)
                return orpcClient.webhooks.create(values as WebhookCreateBody)
            return orpcClient.webhooks.update({
                params: { id: editing.id },
                body: values,
            })
        },
        invalidate: SCOPE,
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.webhooks.key(),
            })
            onSaved?.()
        },
    })
}

export function useDeleteWebhook(onDeleted?: () => void) {
    return useMutationToast({
        label: 'Delete webhook',
        success: 'Webhook deleted',
        mutationFn: (id: string) =>
            orpcClient.webhooks.delete({ params: { id } }),
        invalidate: SCOPE,
        onSuccess: () => {
            onDeleted?.()
        },
    })
}

export function useTestWebhook() {
    return useMutationToast({
        ...orpc.webhooks.test.mutationOptions(),
        label: 'Send test event',
        success: (result) =>
            result.delivered
                ? `The endpoint accepted the test event${
                      result.statusCode === null
                          ? ''
                          : ` (HTTP ${String(result.statusCode)})`
                  }`
                : `The endpoint refused the test event${
                      result.error === null ? '' : `: ${result.error}`
                  }`,
        invalidate: SCOPE,
    })
}

export function useRotateWebhookSecret() {
    return useMutationToast({
        label: 'Rotate signing secret',
        success:
            'Signing secret rotated. The new value is never shown — update your receiver from the runtime secret store.',
        mutationFn: (input: { id: string; secret?: string }) =>
            orpcClient.webhooks.rotateSecret({
                params: { id: input.id },
                body: {
                    ...(input.secret === undefined
                        ? {}
                        : { secret: input.secret }),
                },
            }),
        invalidate: SCOPE,
    })
}

export function useToggleWebhook() {
    return useMutationToast({
        label: 'Change webhook',
        success: (saved) =>
            saved.enabled ? `${saved.name} enabled` : `${saved.name} disabled`,
        mutationFn: (input: {
            id: string
            enabled?: boolean
            active?: boolean
        }) =>
            orpcClient.webhooks.update({
                params: { id: input.id },
                body: {
                    ...(input.enabled === undefined
                        ? {}
                        : { enabled: input.enabled }),
                    ...(input.active === undefined
                        ? {}
                        : { active: input.active }),
                },
            }),
        invalidate: SCOPE,
    })
}
