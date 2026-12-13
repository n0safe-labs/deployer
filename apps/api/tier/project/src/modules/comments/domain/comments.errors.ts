import { domainError } from '@n0safe-labs/effect-core'

import { ORPCError } from '@orpc/server'

/** The comment id names no live comment (missing, or already soft-deleted). */
export class CommentNotFound extends domainError(
    'CommentNotFound',
    'not_found'
)<{
    readonly commentId: string
}>() {
    override publicMessage() {
        return 'That comment does not exist.'
    }
}

/** The caller may not do this to a comment that is not theirs to change. */
export class CommentForbidden extends domainError(
    'CommentForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type CommentMentionUnknownData = {
    readonly statusCode: 422
    readonly code: 'comment_mention_unknown'
    readonly message: string
    readonly orpcCode: 'COMMENT_MENTION_UNKNOWN'
    /** Every mentioned id that is not a member (tokens AND the array). */
    readonly mentionUserIds: readonly string[]
}

const COMMENT_MENTION_UNKNOWN_MESSAGE =
    'A mentioned user is not a member of this project'

/**
 * The `COMMENT_MENTION_UNKNOWN` refusal (422), thrown as an `ORPCError`.
 *
 * ── WHY NOT `domainError(..., 'validation')` ────────────────────────────────
 * The generic mapper would answer a plain `BAD_REQUEST` and drop the
 * offending ids; the contract declares this refusal by its own triple and
 * names every unknown mention so a screen can highlight exactly which one
 * failed. The AI module's `ai.errors.ts` is the neighbour precedent: a
 * contract-declared custom code is thrown as an `ORPCError` and passes the
 * boundary unchanged. A dropped mention is a notification somebody believes
 * was sent — this error is the refusal that replaces the drop.
 */
export function commentMentionUnknownError(
    mentionUserIds: readonly string[]
): ORPCError<string, CommentMentionUnknownData> {
    const options = {
        status: 422,
        message: COMMENT_MENTION_UNKNOWN_MESSAGE,
        data: {
            statusCode: 422,
            code: 'comment_mention_unknown',
            message: COMMENT_MENTION_UNKNOWN_MESSAGE,
            orpcCode: 'COMMENT_MENTION_UNKNOWN',
            mentionUserIds: [...mentionUserIds],
        } satisfies CommentMentionUnknownData,
    }
    return new ORPCError('COMMENT_MENTION_UNKNOWN', options)
}

export type CommentMentionUnknownError = ReturnType<
    typeof commentMentionUnknownError
>
