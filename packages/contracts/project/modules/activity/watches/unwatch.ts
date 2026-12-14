import {
    watchAckOps,
    watchAckSchema,
    watchDomainErrorContracts,
    watchUnwatchInputSchema,
} from '../shared'

/**
 * POST /watches/unwatch — remove the caller's subscription to a thing.
 *
 * POST (not DELETE) because the triple travels in the body. Unwatching a
 * thing the caller is not watching answers `{ok: true}`: the desired state
 * already holds, and a retry after a lost response is safe.
 */
export const watchesUnwatchContract = watchAckOps
    .create()
    .path('/watches/unwatch')
    .input((b) => b.body(watchUnwatchInputSchema))
    .output(watchAckSchema)
    .errors((e) => watchDomainErrorContracts(e))
    .build()
