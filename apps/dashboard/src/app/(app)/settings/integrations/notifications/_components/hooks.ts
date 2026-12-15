'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import { notify } from '@deployer/ui/dashboard'

import { notificationsEndpoints } from '@/domains/notifications/endpoints'
import { notificationsInvalidations } from '@/domains/notifications/invalidations'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { notificationOrpc } from './client'
import { digestCopy, digestFlushOutcome } from './model'

const DIGESTS = notificationOrpc.digests.key()

// ─── Routing rules ──────────────────────────────────────────────────────────

export function useRoutes() {
    return useQuery({
        ...notificationOrpc.routes.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateRoute(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        notificationsEndpoints,
        notificationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.routeCreate.mutationOptions({
            onSuccess: () => {
                onSaved?.()
            },
        }),
        label: 'Create routing rule',
        success: 'Routing rule created',
    })
}

export function useUpdateRoute(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        notificationsEndpoints,
        notificationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.routeUpdate.mutationOptions({
            onSuccess: () => {
                onSaved?.()
            },
        }),
        label: 'Save routing rule',
        success: 'Routing rule saved',
    })
}

export function useDeleteRoute(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        notificationsEndpoints,
        notificationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.routeDelete.mutationOptions({
            onSuccess: () => {
                onDeleted?.()
            },
        }),
        label: 'Delete routing rule',
        success: 'Routing rule deleted',
    })
}

/** Wording is the caller's: the same call flips an enabled switch and saves a form. */
export function useUpdateRouteInline() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        notificationsEndpoints,
        notificationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.routeUpdate.mutationOptions(),
        label: 'Update routing rule',
        success: 'Routing rule updated',
    })
}

// ─── Acknowledgements ───────────────────────────────────────────────────────

export function useAcks() {
    return useQuery({
        ...notificationOrpc.acks.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useAcknowledgeAck() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        notificationsEndpoints,
        notificationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.acknowledge.mutationOptions(),
        label: 'Acknowledge',
        success: 'Acknowledged',
    })
}

// ─── Digests ────────────────────────────────────────────────────────────────

export function useDigests() {
    return useQuery({
        ...notificationOrpc.digests.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The explicit flush.
 *
 * It is not a mutation toast: the answer says what happened per channel, and a
 * digest whose channel had no credentials is a RESULT ("Needs setup: 1"), not a
 * green success. That distinction is the point of the typed outcome.
 */
export function useFlushDigests() {
    const queryClient = useQueryClient()
    return useMutation({
        ...notificationOrpc.digestFlush.mutationOptions(),
        onSuccess: (result) => {
            void queryClient.invalidateQueries({ queryKey: DIGESTS })
            const outcome = digestFlushOutcome(result)
            if (outcome.kind === 'none') {
                notify.info(digestCopy.toasts.nothingDue)
                return
            }
            if (outcome.kind === 'failure') {
                notify.failure(
                    digestCopy.toasts.flushFailureLabel,
                    new Error(outcome.detail)
                )
                return
            }
            notify.success(digestCopy.toasts.flushSuccess(outcome.detail))
        },
        onError: (error) => {
            notify.failure('flush the digests', error)
        },
    })
}
