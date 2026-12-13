import {
    resourceCommentDomainErrorContracts,
    resourceCommentListInputSchema,
    resourceCommentOps,
    resourceCommentPageSchema,
} from './shared'

/**
 * GET /comments — one resource's thread, oldest first.
 *
 * Soft-deleted comments are excluded. Permission-checked server-side: with a
 * `projectId` the caller needs project `read` access; a project-less incident
 * thread keys off the incident's own visibility. `total` counts the whole
 * thread, not the page, so a pager never derives it from `items.length`.
 */
export const commentsListContract = resourceCommentOps
    .list()
    .path('/comments')
    .input((b) => b.query(resourceCommentListInputSchema))
    .output(resourceCommentPageSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()
