import {
    resourceCommentCreateInputSchema,
    resourceCommentDomainErrorContracts,
    resourceCommentOps,
    resourceCommentSchema,
} from './shared'

/**
 * POST /comments — post a comment on a resource.
 *
 * The server resolves the body's `@tokens` unioned with `mentionUserIds`
 * against membership and stores mention rows (see `shared.ts`); an unknown
 * or non-member id is `COMMENT_MENTION_UNKNOWN` (422), never a silent drop.
 * The author is the caller; the response carries the stored mention set.
 */
export const commentsCreateContract = resourceCommentOps
    .create()
    .path('/comments')
    .input((b) => b.body(resourceCommentCreateInputSchema))
    .output(resourceCommentSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()
