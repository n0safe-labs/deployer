'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { accessExtrasEndpoints, type AccessExtrasEndpoints } from './endpoints'

/**
 * The review list and the open detail. The old scope was
 * `orpc.access.review.key()`; `exportReview` downloads a file and writes
 * nothing, so it deliberately has no entry.
 */
type ReviewQueryKeyFactories = Pick<
    { [K in keyof AccessExtrasEndpoints]: () => QueryKey },
    'reviewList' | 'reviewDetail' | 'reviewReminders'
>

const reviewQueryKeys = (keys: ReviewQueryKeyFactories): QueryKey[] => [
    keys.reviewList(),
    keys.reviewDetail(),
]

const reviewReminderKeys = (keys: ReviewQueryKeyFactories): QueryKey[] => [
    keys.reviewDetail(),
    keys.reviewReminders(),
]

export const accessExtrasInvalidations = defineInvalidations(
    accessExtrasEndpoints,
    {
        createReview: ({ keys }) => reviewQueryKeys(keys),
        startReview: ({ keys }) => reviewQueryKeys(keys),
        decideReviewItem: ({ keys }) => reviewQueryKeys(keys),
        completeReview: ({ keys }) => reviewQueryKeys(keys),
        retryReview: ({ keys }) => reviewQueryKeys(keys),
        cancelReview: ({ keys }) => reviewQueryKeys(keys),
        remindReview: ({ keys }) => reviewReminderKeys(keys),
    }
)
