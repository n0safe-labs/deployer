'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    GitProvider,
    PullRequestPreviewStatus,
} from '@deployer/bff-contracts/modules/previews'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { previewsEndpoints } from '../endpoints'
import { previewsInvalidations } from '../invalidations'

/**
 * Data hooks for the `/previews` screens.
 *
 * The list is a durable read: refreshed on open, after a write, or by the
 * page's Retry. There is no polling — a preview moves when a webhook says so,
 * not on a timer.
 */

export interface PrPreviewFilters {
    projectId?: string | undefined
    serviceId?: string | undefined
    provider?: GitProvider | undefined
    status?: PullRequestPreviewStatus | undefined
    connectionId?: string | undefined
    limit?: number | undefined
}

export function usePrPreviews(filters: PrPreviewFilters = {}) {
    const query = {
        limit: 100,
        ...(filters.projectId === undefined
            ? {}
            : { projectId: filters.projectId }),
        ...(filters.serviceId === undefined
            ? {}
            : { serviceId: filters.serviceId }),
        ...(filters.provider === undefined
            ? {}
            : { provider: filters.provider }),
        ...(filters.status === undefined ? {} : { status: filters.status }),
        ...(filters.connectionId === undefined
            ? {}
            : { connectionId: filters.connectionId }),
    }
    return useQuery({
        ...previewsEndpoints.list.queryOptions({
            input: {
                query:
                    filters.limit === undefined
                        ? query
                        : { ...query, limit: filters.limit },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function usePrPreview(id: string) {
    return useQuery({
        ...previewsEndpoints.get.queryOptions({ input: { params: { id } } }),
        enabled: id !== '',
    })
}

/**
 * Tear one preview down. The body re-asserts `confirm: true` because the
 * server refuses a teardown that did not ask; the optional reason lands in the
 * provider's audit trail.
 */
export function useRemovePrPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete preview',
        // A preview closed or expired between rendering and confirming
        // answers `alreadyGone`; say so instead of claiming this click
        // removed it.
        success: (removed) =>
            removed.alreadyGone ? 'Preview already removed' : 'Preview removed',
        mutationFn: (input: { id: string; reason?: string }) =>
            previewsEndpoints.remove.call({
                params: { id: input.id },
                body: {
                    confirm: true,
                    ...(input.reason === undefined || input.reason.trim() === ''
                        ? {}
                        : { reason: input.reason.trim() }),
                },
            }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess(() => undefined),
    })
}
