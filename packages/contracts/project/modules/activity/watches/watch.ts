import {
    watchDomainErrorContracts,
    watchWatchInputSchema,
    watchWatchOps,
    watchWatchOutputSchema,
} from '../shared'

/**
 * POST /watches — watch a project or one of its services (idempotent).
 *
 * The caller needs `read` access to `projectId`; a service target must
 * belong to that project. Either failure is `WATCH_NOT_VISIBLE` (403),
 * naming the refused target. Watching twice returns the existing
 * subscription — the unique triple makes the retry a read, not a conflict.
 */
export const watchesWatchContract = watchWatchOps
    .create()
    .path('/watches')
    .input((b) => b.body(watchWatchInputSchema))
    .output(watchWatchOutputSchema)
    .errors((e) => watchDomainErrorContracts(e))
    .build()
