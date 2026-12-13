import { oc } from '@orpc/contract'

import { commentsCreateContract } from './create'
import { commentsHistoryContract } from './history'
import { commentsListContract } from './list'
import { commentsRemoveContract } from './remove'
import { commentsUpdateContract } from './update'

/**
 * The comments router: one thread per resource, mentions resolved at write
 * time, edit history append-only. See `./shared` for the semantics each
 * procedure inherits (mention union, incident project-less rule, author).
 */
export const commentsContract = oc.router({
    list: commentsListContract,
    create: commentsCreateContract,
    update: commentsUpdateContract,
    remove: commentsRemoveContract,
    history: commentsHistoryContract,
})

export type CommentsContract = typeof commentsContract

export * from './shared'
export * from './list'
export * from './create'
export * from './update'
export * from './remove'
export * from './history'
