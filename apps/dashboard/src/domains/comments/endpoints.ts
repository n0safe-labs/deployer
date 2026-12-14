'use client'

import { commentsOrpc } from './client'

/**
 * Flat aliases for every `comments.*` procedure the comment panels call,
 * flat by operation (the saved-views precedent): a thread read
 * (`GET /comments`), a post (`POST /comments`), an edit
 * (`PATCH /comments/{commentId}`), a soft delete
 * (`DELETE /comments/{commentId}`) and the edit history of one comment
 * (`GET /comments/{commentId}/history`). The domain reads its own contract
 * through `./client`, so the aliases come from that client, not the shared
 * `orpc` utils.
 */
export const commentsEndpoints = {
    list: commentsOrpc.list,
    create: commentsOrpc.create,
    update: commentsOrpc.update,
    remove: commentsOrpc.remove,
    history: commentsOrpc.history,
} as const

export type CommentsEndpoints = typeof commentsEndpoints
