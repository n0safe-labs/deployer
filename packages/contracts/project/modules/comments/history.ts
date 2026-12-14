import z from 'zod/v4'

import {
    resourceCommentDomainErrorContracts,
    resourceCommentHistoryOps,
    resourceCommentHistorySchema,
} from './shared'

/**
 * GET /comments/{commentId}/history — a comment's prior bodies, oldest first.
 *
 * Permission-checked like the thread the comment belongs to. An unedited
 * comment answers an empty `items` (a fact, not a 404): "never edited" is
 * exactly what the history says.
 */
export const commentsHistoryContract = resourceCommentHistoryOps
    .read({ idFieldName: 'commentId', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/${p('commentId', z.uuid())}`))
    .output(resourceCommentHistorySchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()
