'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

import type {
    AccessReviewCampaign,
    AccessReviewDetail,
    AccessReviewExport,
    AccessReviewScope,
    AccessReviewStatus,
} from '@deployer/bff-contracts'

import { usePeople } from '@/domains/access/hooks'
import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import {
    buildDirectory,
    resolveActor,
    resolveTarget,
    type ActorDirectory,
    type ActorInput,
    type ActorView,
} from './model'

// ── Actor names (REAL: the users list) ───────────────────────────────────────

const DIRECTORY_PAGE = {
    q: '',
    role: '',
    status: 'all',
    sort: 'name',
    direction: 'asc',
    limit: 100,
    offset: 0,
} as const

export interface ActorNames {
    directory: ActorDirectory
    /** `true` once the people list has answered (or failed). */
    settled: boolean
    /** More people exist than were loaded, so some ids may stay unresolved. */
    partial: boolean
    /** The people list could not be read: ids stay as the log recorded them. */
    failed: boolean
    resolve: (actor: ActorInput) => ActorView
    resolveTarget: (targetId: string | null) => ActorView | null
}

/**
 * Turns the actor and target ids in the audit log into names and emails, using the real people
 * list (the first 100, which is every account on a small install). Ids it cannot resolve keep the
 * label the log recorded. Needs `user:list`; without it the hook fails quietly and ids stay raw.
 */
export function useActorNames(): ActorNames {
    const query = usePeople(DIRECTORY_PAGE)
    const items = query.data?.items
    const directory = useMemo(
        () =>
            buildDirectory(
                (items ?? []).map((user) => ({
                    id: user.id,
                    name: user.name,
                    email: user.email,
                }))
            ),
        [items]
    )
    const resolve = useCallback(
        (actor: ActorInput) => resolveActor(actor, directory),
        [directory]
    )
    const resolveTargetId = useCallback(
        (targetId: string | null) => resolveTarget(targetId, directory),
        [directory]
    )
    return {
        directory,
        settled: !query.isPending,
        partial: (query.data?.total ?? 0) > (items?.length ?? 0),
        failed: query.isError && query.data === undefined,
        resolve,
        resolveTarget: resolveTargetId,
    }
}

// ── Access review (REAL: persisted campaigns) ────────────────────────────────

/** Every review mutation refreshes the same scope: the list counters and the open detail. */
const REVIEW_SCOPE = () => [orpc.access.review.key()]

export interface AccessReviewFilters {
    status?: AccessReviewStatus | undefined
    scope?: AccessReviewScope | undefined
    limit?: number | undefined
}

/**
 * The campaign list for the active organization.
 *
 * `keepPreviousData` is deliberate: switching a filter must not flash an empty table while the
 * server answers, and the previous page is still a truthful answer for the old filter.
 */
export function useAccessReviews(filters: AccessReviewFilters = {}) {
    return useQuery({
        ...orpc.access.review.list.queryOptions({
            input: {
                query: {
                    ...(filters.status === undefined
                        ? {}
                        : { status: filters.status }),
                    ...(filters.scope === undefined
                        ? {}
                        : { scope: filters.scope }),
                    limit: filters.limit ?? 50,
                },
            },
        }),
        placeholderData: keepPreviousData,
        staleTime: 10_000,
    })
}

/** One campaign with its frozen items. `null` disables the read (no campaign selected yet). */
export function useAccessReview(campaignId: string | null) {
    return useQuery({
        ...orpc.access.review.get.queryOptions({
            input: { params: { id: campaignId ?? '' } },
        }),
        enabled: campaignId !== null && campaignId !== '',
        placeholderData: keepPreviousData,
        staleTime: 5_000,
    })
}

/** The projects a project-scoped campaign can review. Same source as the key-scope picker. */
export function useReviewProjects() {
    return useQuery({
        ...orpc.projects.list.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 60_000,
    })
}

export function useCreateAccessReview(
    onCreated?: (campaign: AccessReviewCampaign) => void
) {
    return useMutationToast({
        ...orpc.access.review.create.mutationOptions(),
        label: 'Create access review',
        success: 'Access review created',
        invalidate: REVIEW_SCOPE(),
        onSuccess: (detail: AccessReviewDetail) => {
            onCreated?.(detail.campaign)
        },
    })
}

export function useStartAccessReview(
    onStarted?: (detail: AccessReviewDetail) => void
) {
    return useMutationToast({
        ...orpc.access.review.start.mutationOptions(),
        label: 'Start access review',
        success: 'Access review started',
        invalidate: REVIEW_SCOPE(),
        onSuccess: onStarted,
    })
}

export function useDecideReviewItem() {
    return useMutationToast({
        ...orpc.access.review.decide.mutationOptions(),
        label: 'Record decision',
        success: 'Decision recorded',
        invalidate: REVIEW_SCOPE(),
    })
}

export function useCompleteAccessReview() {
    return useMutationToast({
        ...orpc.access.review.complete.mutationOptions(),
        label: 'Complete access review',
        // A partial run is not a completion; the toast must say so even while it is a success.
        success: (result) =>
            result.outcome === 'completed'
                ? 'Access review completed'
                : `Review is still open — ${String(result.failed.length)} ${result.failed.length === 1 ? 'revoke' : 'revokes'} failed`,
        invalidate: REVIEW_SCOPE(),
    })
}

export function useRetryAccessReview() {
    return useMutationToast({
        ...orpc.access.review.retry.mutationOptions(),
        label: 'Retry revocations',
        success: (result) =>
            result.outcome === 'completed'
                ? 'Access review completed'
                : `Retry incomplete — ${String(result.failed.length)} ${result.failed.length === 1 ? 'revoke still fails' : 'revokes still fail'}`,
        invalidate: REVIEW_SCOPE(),
    })
}

export function useCancelAccessReview() {
    return useMutationToast({
        ...orpc.access.review.cancel.mutationOptions(),
        label: 'Cancel access review',
        success: 'Access review cancelled',
        invalidate: REVIEW_SCOPE(),
    })
}

/**
 * Fetch the evidence file.
 *
 * The server owns the canonical body and its hash; the browser only turns the returned text
 * into a download. No file is assembled client-side, so the hash covers exactly what was stored.
 */
export function useExportAccessReview() {
    return useMutationToast({
        ...orpc.access.review.export.mutationOptions(),
        label: 'Export access review',
        success: 'Export ready',
        onSuccess: (file: AccessReviewExport) => {
            const type =
                file.format === 'csv'
                    ? 'text/csv;charset=utf-8'
                    : 'application/json;charset=utf-8'
            const url = URL.createObjectURL(new Blob([file.content], { type }))
            const link = document.createElement('a')
            link.href = url
            link.download = file.filename
            link.click()
            URL.revokeObjectURL(url)
        },
    })
}
