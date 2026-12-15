import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'
import {
    resourceCommentCreateInputSchema,
    resourceCommentDomainErrorContracts,
    resourceCommentHistorySchema,
    resourceCommentListInputSchema,
    resourceCommentRemovedSchema,
    resourceCommentSchema,
    resourceCommentUpdateInputSchema,
} from '@deployer/project-contracts/modules/comments/index'

/**
 * Comments — the browser's view of resource comments (D05).
 *
 * The project tier owns the rows, the mention resolution and the permission
 * checks; this surface mirrors its procedures and adds only what a screen
 * needs to render controls honestly:
 *
 * ── WHY `canEdit`/`canDelete` ARE SERVER FACTS HERE ─────────────────────────
 * Edit is author-only and delete is author-or-project-admin. A screen that
 * guesses from `author.id === me` would offer Delete to a project admin
 * (wrongly hidden) and Edit to nobody else's comment (rightly, but by
 * accident). The BFF resolves both from the caller it authenticated and
 * sends them on the row, like the inbox's `quietable`: hide the control
 * with the reason, never offer-then-refuse.
 *
 * ── WHY THE INPUT SCHEMAS ARE THE PROJECT TIER'S ────────────────────────────
 * Mention semantics (the `@token` union, the incident/project rule) are
 * defined once, in `@deployer/project-contracts` `modules/comments`. The
 * BFF reuses those schemas verbatim so the browser cannot spell a comment
 * the owner would refuse for a reason the edge should have caught.
 *
 * Every symbol is prefixed `bffComment…`: `index.ts` re-exports every module
 * with `export *`, and the project tier's identically-named shapes must not
 * collide here.
 */

/** One comment as the browser renders it: the owner's row plus affordances. */
export const bffCommentSchema = resourceCommentSchema.extend({
    /** True when the caller authored it (author-only edit). */
    canEdit: z.boolean(),
    /** True when the caller is the author or a project admin. */
    canDelete: z.boolean(),
})
export type BffComment = z.output<typeof bffCommentSchema>

/** The thread page: owner's paged shape with the browser's row type. */
export const bffCommentPageSchema = z.object({
    items: z.array(bffCommentSchema),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
})
export type BffCommentPage = z.output<typeof bffCommentPageSchema>

/** Edit history is the owner's shape unchanged (prior bodies, oldest first). */
export const bffCommentHistorySchema = resourceCommentHistorySchema
export type BffCommentHistory = z.output<typeof bffCommentHistorySchema>

const bffCommentPageOps = standard.zod(bffCommentPageSchema, 'bffCommentPage')
const bffCommentOps = standard.zod(bffCommentSchema, 'bffComment')
const bffCommentRemovedOps = standard.zod(
    resourceCommentRemovedSchema,
    'bffCommentRemoved'
)
const bffCommentHistoryOps = standard.zod(
    bffCommentHistorySchema,
    'bffCommentHistory'
)

/** GET /comments — one resource's thread, oldest first. See the project tier. */
export const bffCommentsListContract = bffCommentPageOps
    .list()
    .path('/comments')
    .input((b) => b.query(resourceCommentListInputSchema))
    .output(bffCommentPageSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()

/** POST /comments — post; unknown mentions answer COMMENT_MENTION_UNKNOWN. */
export const bffCommentsCreateContract = bffCommentOps
    .create()
    .path('/comments')
    .input((b) => b.body(resourceCommentCreateInputSchema))
    .output(bffCommentSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()

/** PATCH /comments/{commentId} — author-only edit (see `canEdit`). */
export const bffCommentsUpdateContract = bffCommentOps
    .update({ idFieldName: 'commentId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params((p) => p`/comments/${p('commentId', z.uuid())}`)
            .body(resourceCommentUpdateInputSchema)
    )
    .output(bffCommentSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()

/** DELETE /comments/{commentId} — soft delete (see `canDelete`). */
export const bffCommentsRemoveContract = bffCommentRemovedOps
    .delete({ idFieldName: 'commentId', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/comments/${p('commentId', z.uuid())}`))
    .output(resourceCommentRemovedSchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()

/** GET /comments/{commentId}/history — prior bodies, oldest first. */
export const bffCommentsHistoryContract = bffCommentHistoryOps
    .read({ idFieldName: 'commentId', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/comments/${p('commentId', z.uuid())}/history`)
    )
    .output(bffCommentHistorySchema)
    .errors((e) => resourceCommentDomainErrorContracts(e))
    .build()

export const bffCommentsContract = oc.router({
    list: bffCommentsListContract,
    create: bffCommentsCreateContract,
    update: bffCommentsUpdateContract,
    remove: bffCommentsRemoveContract,
    history: bffCommentsHistoryContract,
})
