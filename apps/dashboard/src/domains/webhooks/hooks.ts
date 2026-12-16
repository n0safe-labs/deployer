'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    Webhook,
    WebhookCreateBody,
    WebhookDelivery,
    WebhookDeliveryStatus,
    WebhookSecretReveal,
    WebhookUpdateBody,
} from '@deployer/bff-contracts/modules/webhooks'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { webhooksEndpoints } from './endpoints'
import { webhooksInvalidations } from './invalidations'

/**
 * Data hooks for Settings → Webhooks.
 *
 * The runtime owns the subscriptions, the encrypted secret, the event consumer
 * and the delivery ledger. These hooks only read the screen shape and
 * invalidate the one scope after a write, test or rotation — no polling: the
 * ledger grows an explicit "Load older" page, never a timer.
 */
export function useWebhooks() {
    return useQuery({
        ...webhooksEndpoints.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The delivery ledger, newest first, paged by the server's keyset cursor.
 *
 * `search` is server-side (event type or subscription name), so it reaches
 * rows older than the page on screen instead of filtering only what loaded.
 */
export function useWebhookDeliveries(input: {
    subscriptionId?: string
    status?: WebhookDeliveryStatus
    search?: string
    limit?: number
}) {
    return useInfiniteQuery({
        ...webhooksEndpoints.deliveries.infiniteOptions({
            input: (cursor: string | undefined) => ({
                query: {
                    ...(input.subscriptionId === undefined
                        ? {}
                        : { subscriptionId: input.subscriptionId }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    ...(input.search === undefined || input.search.trim() === ''
                        ? {}
                        : { search: input.search.trim() }),
                    ...(cursor === undefined ? {} : { cursor }),
                    limit: input.limit ?? 50,
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) => last.nextCursor ?? undefined,
            placeholderData: keepPreviousData,
        }),
    })
}

export function useWebhookDelivery(id: string | null) {
    return useQuery({
        ...webhooksEndpoints.delivery.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

export function useSaveWebhook(
    editing: Webhook | null,
    onSaved?: (saved: WebhookSecretReveal | Webhook) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        webhooksEndpoints,
        webhooksInvalidations,
        qc
    )
    return useMutationToast<
        WebhookSecretReveal | Webhook,
        Error,
        WebhookCreateBody | WebhookUpdateBody
    >({
        label: editing ? 'Save webhook' : 'Add webhook',
        success: (saved) =>
            `${'webhook' in saved ? saved.webhook.name : saved.name} saved`,
        mutationFn: (values) => {
            if (editing === null)
                return webhooksEndpoints.create.call(
                    values as WebhookCreateBody
                )
            return webhooksEndpoints.update.call({
                params: { id: editing.id },
                body: values,
            })
        },
        // Both branches invalidate the same webhooks scope (see
        // invalidations.ts); the create op's wrapper carries that scope, so
        // the redundant manual invalidateQueries this hook used to repeat is
        // gone and only the caller's callback remains.
        onSuccess: enhanced.create.withInvalidationOnSuccess((saved) => {
            onSaved?.(saved)
        }),
    })
}

export function useDeleteWebhook(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        webhooksEndpoints,
        webhooksInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete webhook',
        success: 'Webhook deleted',
        mutationFn: (id: string) =>
            webhooksEndpoints.delete.call({ params: { id } }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}

/**
 * A refused test is a RESULT, not a failed request: `delivered: false` resolves
 * normally. The predicate makes the toast report it as a failure with GitHub's
 * own reason instead of a green "the endpoint refused" success.
 */
export function useTestWebhook() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        webhooksEndpoints,
        webhooksInvalidations,
        qc
    )
    return useMutationToast({
        ...webhooksEndpoints.test.mutationOptions(),
        onSuccess: enhanced.test.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        label: 'Send test event',
        success: (result) =>
            `The endpoint accepted the test event${
                result.statusCode === null
                    ? ''
                    : ` (HTTP ${String(result.statusCode)})`
            }`,
        successWhen: (result) => result.delivered,
        failure: (result) =>
            result.error ??
            (result.statusCode === null
                ? 'The endpoint did not accept the test event.'
                : `The endpoint answered HTTP ${String(result.statusCode)}.`),
    })
}

/**
 * Rotate the signing secret. The new value comes back in the mutation's result
 * exactly once, so the caller opens the one-shot reveal dialog with it; the
 * toast never repeats it.
 */
export function useRotateWebhookSecret(
    onRotated?: (result: WebhookSecretReveal) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        webhooksEndpoints,
        webhooksInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Rotate signing secret',
        success: 'Signing secret rotated',
        mutationFn: (input: {
            id: string
            secret?: string
            graceSeconds?: number
        }) =>
            webhooksEndpoints.rotateSecret.call({
                params: { id: input.id },
                body: {
                    ...(input.secret === undefined
                        ? {}
                        : { secret: input.secret }),
                    ...(input.graceSeconds === undefined
                        ? {}
                        : { graceSeconds: input.graceSeconds }),
                },
            }),
        onSuccess: enhanced.rotateSecret.withInvalidationOnSuccess((result) => {
            onRotated?.(result)
        }),
    })
}

/**
 * Re-send a recorded delivery as a new row. The original delivery and its
 * attempts stay untouched; the answer is the new delivery.
 */
export function useRedeliverWebhook(
    onRedelivered?: (delivery: WebhookDelivery) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        webhooksEndpoints,
        webhooksInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Redeliver event',
        success: (delivery) =>
            delivery.status === 'delivered'
                ? 'The event was delivered again'
                : 'The redelivery is scheduled for another attempt',
        successWhen: (delivery) => delivery.status !== 'dead-letter',
        failure: (delivery) =>
            delivery.lastError ?? 'The redelivery was dead-lettered.',
        mutationFn: (id: string) =>
            webhooksEndpoints.redeliver.call({ params: { id } }),
        onSuccess: enhanced.redeliver.withInvalidationOnSuccess((delivery) => {
            onRedelivered?.(delivery)
        }),
    })
}

export function useToggleWebhook() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        webhooksEndpoints,
        webhooksInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Change webhook',
        // The row toggles `active` (the platform switch), not `enabled` (the
        // operator's own switch): the sentence must name the flag it changed.
        success: (saved) =>
            saved.active
                ? `${saved.name} activated`
                : `${saved.name} deactivated`,
        mutationFn: (input: {
            id: string
            enabled?: boolean
            active?: boolean
        }) =>
            webhooksEndpoints.update.call({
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
        onSuccess: enhanced.update.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}
