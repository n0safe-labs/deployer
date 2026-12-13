'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import { notify } from '@deployer/ui/dashboard'

import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { notificationOrpc } from './client'

const ROUTES = notificationOrpc.routes.key()
const ACKS = notificationOrpc.acks.key()
const DIGESTS = notificationOrpc.digests.key()

// ─── Routing rules ──────────────────────────────────────────────────────────

export function useRoutes() {
    return useQuery({
        ...notificationOrpc.routes.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateRoute(onSaved?: () => void) {
    return useMutationToast({
        ...notificationOrpc.routeCreate.mutationOptions(),
        label: 'Create routing rule',
        success: 'Routing rule created',
        invalidate: [ROUTES],
        onSuccess: () => {
            onSaved?.()
        },
    })
}

export function useUpdateRoute(onSaved?: () => void) {
    return useMutationToast({
        ...notificationOrpc.routeUpdate.mutationOptions(),
        label: 'Save routing rule',
        success: 'Routing rule saved',
        invalidate: [ROUTES],
        onSuccess: () => {
            onSaved?.()
        },
    })
}

export function useDeleteRoute(onDeleted?: () => void) {
    return useMutationToast({
        ...notificationOrpc.routeDelete.mutationOptions(),
        label: 'Delete routing rule',
        success: 'Routing rule deleted',
        invalidate: [ROUTES],
        onSuccess: () => {
            onDeleted?.()
        },
    })
}

/** Wording is the caller's: the same call flips an enabled switch and saves a form. */
export function useUpdateRouteInline() {
    return useMutationToast({
        ...notificationOrpc.routeUpdate.mutationOptions(),
        label: 'Update routing rule',
        success: 'Routing rule updated',
        invalidate: [ROUTES],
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
    return useMutationToast({
        ...notificationOrpc.acknowledge.mutationOptions(),
        label: 'Acknowledge',
        success: 'Acknowledged',
        invalidate: [ACKS],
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
            const parts: string[] = []
            if (result.flushedCount > 0)
                parts.push(`${String(result.flushedCount)} sent`)
            if (result.failedCount > 0)
                parts.push(`${String(result.failedCount)} failed`)
            if (result.notConfiguredCount > 0)
                parts.push(`${String(result.notConfiguredCount)} needs setup`)
            if (result.suppressedCount > 0)
                parts.push(`${String(result.suppressedCount)} suppressed`)
            if (result.results.length === 0) {
                notify.info('Nothing is due')
                return
            }
            if (result.failedCount > 0 || result.notConfiguredCount > 0) {
                notify.failure(
                    'flush every digest',
                    new Error(parts.join(', '))
                )
                return
            }
            notify.success(`Flushed ${parts.join(', ')}`)
        },
        onError: (error) => {
            notify.failure('flush the digests', error)
        },
    })
}
