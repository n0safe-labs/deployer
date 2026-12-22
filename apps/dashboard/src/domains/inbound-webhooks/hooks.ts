'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    InboundWebhookEndpointCreate,
    InboundWebhookEndpointUpdate,
    InboundWebhookEventStatus,
    InboundWebhookRotateSecretResult,
    InboundWebhookSecretReveal,
    InboundWebhookTestResult,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'

import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'
import { orpc } from '@/lib/orpc'

import { inboundWebhooksCopy as copy } from './copy'
import { inboundWebhooksEndpoints } from './endpoints'

/** Data hooks for Settings → Inbound webhooks. No polling: refresh/invalidation only. */

const INVALIDATE = [orpc.inboundWebhooks.key()]

export function useInboundWebhooks() {
    return useQuery({
        ...inboundWebhooksEndpoints.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useInboundWebhookEvents(input: {
    readonly endpointId?: string
    readonly status?: InboundWebhookEventStatus
    readonly limit?: number
}) {
    return useQuery({
        ...inboundWebhooksEndpoints.listEvents.queryOptions({
            input: {
                query: {
                    ...(input.endpointId === undefined
                        ? {}
                        : { endpointId: input.endpointId }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    limit: input.limit ?? 100,
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useInboundWebhookEvent(id: string | null) {
    return useQuery({
        ...inboundWebhooksEndpoints.getEvent.queryOptions({
            input: { params: { eventId: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

export function useCreateInboundWebhook(
    onCreated?: (result: InboundWebhookSecretReveal) => void
) {
    return useMutationToast({
        label: copy.sheet.createTitle,
        success: copy.sheet.createSuccess,
        invalidate: INVALIDATE,
        mutationFn: (body: InboundWebhookEndpointCreate) =>
            inboundWebhooksEndpoints.create.call(body),
        onSuccess: (result) => {
            onCreated?.(result as InboundWebhookSecretReveal)
        },
    })
}

export function useUpdateInboundWebhook(onSaved?: () => void) {
    return useMutationToast({
        label: copy.common.save,
        success: copy.sheet.updateSuccess,
        invalidate: INVALIDATE,
        mutationFn: (input: {
            readonly id: string
            readonly body: InboundWebhookEndpointUpdate
        }) =>
            inboundWebhooksEndpoints.update.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: () => {
            onSaved?.()
        },
    })
}

export function useToggleInboundWebhook() {
    return useMutationToast({
        label: copy.catalogue.title,
        success: (result: { readonly enabled: boolean }) =>
            result.enabled
                ? copy.toggle.enableSuccess
                : copy.toggle.disableSuccess,
        invalidate: INVALIDATE,
        mutationFn: (input: {
            readonly id: string
            readonly enabled: boolean
            readonly expectedRowVersion?: number
        }) => {
            const body =
                input.expectedRowVersion === undefined
                    ? {}
                    : { expectedRowVersion: input.expectedRowVersion }
            return input.enabled
                ? inboundWebhooksEndpoints.enable.call({
                      params: { id: input.id },
                      body,
                  })
                : inboundWebhooksEndpoints.disable.call({
                      params: { id: input.id },
                      body,
                  })
        },
    })
}

export function useRotateInboundWebhookSecret(
    onRotated?: (result: InboundWebhookRotateSecretResult) => void
) {
    return useMutationToast({
        label: copy.rotate.submit,
        success: copy.rotate.success,
        invalidate: INVALIDATE,
        mutationFn: (input: {
            readonly id: string
            readonly secret?: string
            readonly graceSeconds: number
            readonly expectedRowVersion?: number
        }) =>
            inboundWebhooksEndpoints.rotateSecret.call({
                params: { id: input.id },
                body: {
                    ...(input.secret === undefined
                        ? {}
                        : { secret: input.secret }),
                    graceSeconds: input.graceSeconds,
                    ...(input.expectedRowVersion === undefined
                        ? {}
                        : { expectedRowVersion: input.expectedRowVersion }),
                },
            }),
        onSuccess: (result) => {
            onRotated?.(result as InboundWebhookRotateSecretResult)
        },
    })
}

export function useTestInboundWebhook(
    onResult?: (result: InboundWebhookTestResult) => void
) {
    return useMutationToast({
        label: copy.test.label,
        success: (result: InboundWebhookTestResult) =>
            copy.test.success(result.runbook?.name ?? null),
        invalidate: INVALIDATE,
        mutationFn: (id: string) =>
            inboundWebhooksEndpoints.test.call({ params: { id } }),
        onSuccess: (result) => {
            onResult?.(result as InboundWebhookTestResult)
        },
    })
}

export function useDeleteInboundWebhook(onDeleted?: () => void) {
    return useMutationToast({
        label: copy.delete.confirm,
        success: copy.delete.success,
        invalidate: INVALIDATE,
        mutationFn: (id: string) =>
            inboundWebhooksEndpoints.delete.call({ params: { id } }),
        onSuccess: () => {
            onDeleted?.()
        },
    })
}
