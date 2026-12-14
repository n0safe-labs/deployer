'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { commentsEndpoints } from './endpoints'

/**
 * Every comment write refreshes the thread it belongs to: a post, edit or
 * delete re-reads the list (write-triggered refetch only — no timer reads
 * anywhere in this domain), and an edit or delete also re-reads the edit
 * history, whose prior bodies the write may have extended. Keys come from
 * the flat endpoint leaves.
 */
export const commentsInvalidations = defineInvalidations(commentsEndpoints, {
    create: ({ keys }) => [keys.list()],
    update: ({ keys }) => [keys.list(), keys.history()],
    remove: ({ keys }) => [keys.list(), keys.history()],
})
