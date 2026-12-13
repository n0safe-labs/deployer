import z from 'zod/v4'

import {
    resourceCommentDomainErrorContracts,
    resourceCommentOps,
    resourceCommentSchema,
    resourceCommentUpdateInputSchema,
} from './shared'

/**
 * PATCH /comments/{commentId} — edit a comment.
 *
 * Author-only (enforced server-side). The server appends the PRIOR body to
 * `resource_comment_revisions` in the same transaction, then replaces the
 * body and the mention set (union of the new body's `@tokens` and
 * `mentionUserIds` ?? []; see `shared.ts`). An unknown mention is the same
 * typed 422 as create.
 */
export const commentsUpdateContract = resourceCommentOps
    .update({ idFieldName: 'commentId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params((p) => p`/${p('commentId', z.uuid())}`)
            .body(resourceCommentUpdateInputSchema)
    )
    .output(resourceCommentSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()
