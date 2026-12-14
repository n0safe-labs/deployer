import z from 'zod/v4'

import {
    resourceCommentDomainErrorContracts,
    resourceCommentOps,
    resourceCommentRemovedSchema,
} from './shared'

/**
 * DELETE /comments/{commentId} — soft-delete a comment.
 *
 * Author or project admin (`admin` access level) server-side; for a
 * project-less incident comment, author or whoever may administer the
 * incident. The row and its revisions survive with `deletedAt` set; reads
 * filter it out. Removing an already-removed comment is a 404 read-side
 * fact, not a second stamp.
 */
export const commentsRemoveContract = resourceCommentOps
    .delete({ idFieldName: 'commentId', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/${p('commentId', z.uuid())}`))
    .output(resourceCommentRemovedSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()
