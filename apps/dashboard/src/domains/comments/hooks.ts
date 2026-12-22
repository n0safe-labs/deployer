'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { sendOrQueueMutation } from '@/domains/offline/network/queue'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { commentsEndpoints } from './endpoints'
import { commentsInvalidations } from './invalidations'

import type { CommentResourceKind } from './models'

/**
 * Resource comments: one thread per project, service, release or incident.
 *
 * ── WHY THERE IS NO INTERVAL ────────────────────────────────────────────────
 * Reads run on open, on focus and after a write invalidates them (the house
 * client's defaults). A timer would poll a thread nobody is necessarily
 * reading; a new comment elsewhere reaches this panel when the surface
 * re-reads, and every write here refetches its own thread immediately.
 */

export interface CommentThreadInput {
    /** The permission boundary; required unless `resourceKind` is `incident`. */
    projectId?: string | null
    resourceKind: CommentResourceKind
    resourceId: string
    page?: number
    pageSize?: number
}

/** Whether a thread can be read at all: a non-incident target needs a project id (the contract's refine). */
export function commentThreadReadable(input: CommentThreadInput): boolean {
    if (input.resourceId === '') return false
    if (input.resourceKind === 'incident') return true
    return (
        input.projectId !== undefined &&
        input.projectId !== null &&
        input.projectId !== ''
    )
}

/** One resource's thread, oldest first. */
export function useComments(input: CommentThreadInput) {
    const readable = commentThreadReadable(input)
    return useQuery({
        ...commentsEndpoints.list.queryOptions({
            input: {
                query: {
                    ...(input.projectId === undefined ||
                    input.projectId === null
                        ? {}
                        : { projectId: input.projectId }),
                    resourceKind: input.resourceKind,
                    resourceId: input.resourceId,
                    page: input.page ?? 1,
                    pageSize: input.pageSize ?? 100,
                },
            },
        }),
        enabled: readable,
        placeholderData: keepPreviousData,
    })
}

export interface CreateCommentInput {
    projectId?: string | null
    resourceKind: CommentResourceKind
    resourceId: string
    body: string
    /**
     * Extra ids to notify beyond the body's `@tokens`. The panel relies on
     * the tokens (the server unions both), so it normally omits this.
     */
    mentionUserIds?: string[]
}

/** Post a comment. An unknown mention answers the typed refusal; the draft stays in the panel. */
export function useCreateComment(onPosted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        commentsEndpoints,
        commentsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Post comment',
        success: 'Comment posted',
        mutationFn: (input: CreateCommentInput) => {
            const payload = {
                ...(input.projectId === undefined || input.projectId === null
                    ? {}
                    : { projectId: input.projectId }),
                resourceKind: input.resourceKind,
                resourceId: input.resourceId,
                body: input.body,
                ...(input.mentionUserIds === undefined ||
                input.mentionUserIds.length === 0
                    ? {}
                    : { mentionUserIds: input.mentionUserIds }),
            }
            return sendOrQueueMutation('comment.create', payload, () =>
                commentsEndpoints.create.call(payload)
            )
        },
        onSuccess: enhanced.create.withInvalidationOnSuccess(() => {
            onPosted?.()
        }),
    })
}

/** Edit the caller's own comment (`canEdit` on the row is the server's word for that). */
export function useUpdateComment(onEdited?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        commentsEndpoints,
        commentsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Edit comment',
        success: 'Comment updated',
        mutationFn: (input: { commentId: string; body: string }) =>
            commentsEndpoints.update.call({
                params: { commentId: input.commentId },
                body: { body: input.body },
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() => {
            onEdited?.()
        }),
    })
}

/** Soft-delete a comment (`canDelete`: author or project admin). */
export function useRemoveComment(onRemoved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        commentsEndpoints,
        commentsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete comment',
        success: 'Comment deleted',
        mutationFn: (input: { commentId: string }) =>
            commentsEndpoints.remove.call({
                params: { commentId: input.commentId },
            }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess(() => {
            onRemoved?.()
        }),
    })
}

/** One comment's prior bodies, oldest first. Read only while its history is open. */
export function useCommentHistory(commentId: string, enabled: boolean) {
    return useQuery({
        ...commentsEndpoints.history.queryOptions({
            input: { params: { commentId } },
        }),
        enabled: enabled && commentId !== '',
        placeholderData: keepPreviousData,
    })
}
