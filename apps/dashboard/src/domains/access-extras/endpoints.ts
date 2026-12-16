'use client'

import { orpc } from '@/lib/orpc'

/**
 * The access-review oRPC procedures, flat by operation.
 *
 * `projectsList` is the projects read a project-scoped campaign uses
 * (cross-domain read, kept here so this domain's hooks need no direct
 * `orpc.*` access); review mutations never invalidate it.
 */
export const accessExtrasEndpoints = {
    reviewList: orpc.access.review.list,
    reviewDetail: orpc.access.review.get,
    createReview: orpc.access.review.create,
    startReview: orpc.access.review.start,
    decideReviewItem: orpc.access.review.decide,
    completeReview: orpc.access.review.complete,
    retryReview: orpc.access.review.retry,
    cancelReview: orpc.access.review.cancel,
    exportReview: orpc.access.review.export,
    reviewReminders: orpc.access.review.reminders,
    remindReview: orpc.access.review.remind,
    reviewers: orpc.access.review.reviewers,
    projectsList: orpc.projects.list,
} as const

export type AccessExtrasEndpoints = typeof accessExtrasEndpoints
