import {
    watchDomainErrorContracts,
    watchListInputSchema,
    watchListOps,
    watchListSchema,
} from '../shared'

/**
 * GET /watches — the caller's own subscriptions, newest first.
 *
 * The user is derived from the caller; there is no userId input, so this
 * read cannot enumerate another person's watches. `projectId` narrows to
 * one project when given.
 */
export const watchesListContract = watchListOps
    .list()
    .path('/watches')
    .input((b) => b.query(watchListInputSchema))
    .output(watchListSchema)
    .errors((e) => watchDomainErrorContracts(e))
    .build()
