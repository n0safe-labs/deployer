'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

import type {
    AccessReviewCampaign,
    AccessReviewDetail,
    AccessReviewExport,
    AccessReviewScope,
    AccessReviewStatus,
} from '@deployer/bff-contracts'

import { usePeople } from '@/domains/access/hooks'
import { nextReviewBeforeId } from '@/domains/access/models/review-campaign-paging'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { accessExtrasEndpoints } from './endpoints'
import { accessExtrasInvalidations } from './invalidations'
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

export interface AccessReviewFilters {
    status?: AccessReviewStatus | undefined
    scope?: AccessReviewScope | undefined
    limit?: number | undefined
}

/**
 * The campaign list for the active organization, keyset-paged by `beforeId`.
 *
 * `keepPreviousData` is deliberate: switching a filter must not flash an empty table while the
 * server answers, and the previous pages are still a truthful answer for the old filter.
 * The contract's own default page size applies unless the caller overrides `limit`.
 */
export function useAccessReviews(filters: AccessReviewFilters = {}) {
    return useInfiniteQuery(
        accessExtrasEndpoints.reviewList.infiniteOptions({
            input: (beforeId: string | undefined) => ({
                query: {
                    ...(filters.status === undefined
                        ? {}
                        : { status: filters.status }),
                    ...(filters.scope === undefined
                        ? {}
                        : { scope: filters.scope }),
                    ...(filters.limit === undefined
                        ? {}
                        : { limit: filters.limit }),
                    ...(beforeId === undefined ? {} : { beforeId }),
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: nextReviewBeforeId,
            placeholderData: keepPreviousData,
        })
    )
}

/** One campaign with its frozen items. `null` disables the read (no campaign selected yet). */
export function useAccessReview(campaignId: string | null) {
    return useQuery({
        ...accessExtrasEndpoints.reviewDetail.queryOptions({
            input: { params: { id: campaignId ?? '' } },
        }),
        enabled: campaignId !== null && campaignId !== '',
        placeholderData: keepPreviousData,
        staleTime: 5_000,
    })
}

/** Persisted reminder attempts for one campaign, oldest first. `null` disables the read. */
export function useReviewReminders(campaignId: string | null) {
    return useQuery({
        ...accessExtrasEndpoints.reviewReminders.queryOptions({
            input: { params: { id: campaignId ?? '' } },
        }),
        enabled: campaignId !== null && campaignId !== '',
        staleTime: 5_000,
    })
}

/**
 * Request a reminder for the campaign's reviewers. The server persists the attempt even when it
 * refuses for a missing mail transport, so a refusal invalidates the reminder list too.
 */
export function useRemindReview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessExtrasEndpoints,
        accessExtrasInvalidations,
        qc
    )
    return useMutationToast({
        ...accessExtrasEndpoints.remindReview.mutationOptions(),
        label: 'Send reminder',
        success: 'Reminder requested',
        onSuccess: enhanced.remindReview.withInvalidationOnSuccess(
            () => undefined
        ),
        onError: () => {
            void qc.invalidateQueries({
                queryKey: accessExtrasEndpoints.reviewDetail.key(),
            })
            void qc.invalidateQueries({
                queryKey: accessExtrasEndpoints.reviewReminders.key(),
            })
        },
    })
}

/** The projects a project-scoped campaign can review. Same source as the key-scope picker. */
export function useReviewProjects() {
    return useQuery({
        ...accessExtrasEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 60_000,
    })
}

/**
 * Organization members who may be assigned as reviewers, with their role for display.
 * Read-only and one-shot: the member list changes on other screens, so it is not invalidated by
 * review mutations and nothing polls it.
 */
export function useReviewerDirectory() {
    return useQuery({
        ...accessExtrasEndpoints.reviewers.queryOptions({
            input: { query: {} },
        }),
        staleTime: 60_000,
    })
}

export function useCreateAccessReview(
    onCreated?: (campaign: AccessReviewCampaign) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessExtrasEndpoints,
        accessExtrasInvalidations,
        qc
    )
    return useMutationToast({
        ...accessExtrasEndpoints.createReview.mutationOptions(),
        label: 'Create access review',
        success: 'Access review created',
        onSuccess: enhanced.createReview.withInvalidationOnSuccess((detail) => {
            onCreated?.(detail.campaign)
        }),
    })
}

export function useStartAccessReview(
    onStarted?: (detail: AccessReviewDetail) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessExtrasEndpoints,
        accessExtrasInvalidations,
        qc
    )
    return useMutationToast({
        ...accessExtrasEndpoints.startReview.mutationOptions(),
        label: 'Start access review',
        success: 'Access review started',
        onSuccess: enhanced.startReview.withInvalidationOnSuccess((detail) =>
            onStarted?.(detail)
        ),
    })
}

export function useDecideReviewItem() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessExtrasEndpoints,
        accessExtrasInvalidations,
        qc
    )
    return useMutationToast({
        ...accessExtrasEndpoints.decideReviewItem.mutationOptions(),
        label: 'Record decision',
        success: 'Decision recorded',
        onSuccess: enhanced.decideReviewItem.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useCompleteAccessReview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessExtrasEndpoints,
        accessExtrasInvalidations,
        qc
    )
    return useMutationToast({
        ...accessExtrasEndpoints.completeReview.mutationOptions(),
        label: 'Complete access review',
        // A partial run is not a completion; the toast must say so even while it is a success.
        success: (result) =>
            result.outcome === 'completed'
                ? 'Access review completed'
                : `Review is still open — ${String(result.failed.length)} ${result.failed.length === 1 ? 'revoke' : 'revokes'} failed`,
        onSuccess: enhanced.completeReview.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useRetryAccessReview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessExtrasEndpoints,
        accessExtrasInvalidations,
        qc
    )
    return useMutationToast({
        ...accessExtrasEndpoints.retryReview.mutationOptions(),
        label: 'Retry revocations',
        success: (result) =>
            result.outcome === 'completed'
                ? 'Access review completed'
                : `Retry incomplete — ${String(result.failed.length)} ${result.failed.length === 1 ? 'revoke still fails' : 'revokes still fail'}`,
        onSuccess: enhanced.retryReview.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useCancelAccessReview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        accessExtrasEndpoints,
        accessExtrasInvalidations,
        qc
    )
    return useMutationToast({
        ...accessExtrasEndpoints.cancelReview.mutationOptions(),
        label: 'Cancel access review',
        success: 'Access review cancelled',
        onSuccess: enhanced.cancelReview.withInvalidationOnSuccess(
            () => undefined
        ),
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
        ...accessExtrasEndpoints.exportReview.mutationOptions(),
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
