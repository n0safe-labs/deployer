import { Context } from 'effect'

import type { TraceStoreRepositoryShape } from './trace-store.rules'

/**
 * The persisted trace store port. The Nest module binds the Drizzle
 * implementation; specs bind an in-memory fake so no live Postgres runs.
 */
export class TraceStoreRepository extends Context.Service<
    TraceStoreRepository,
    TraceStoreRepositoryShape
>()('runtime/TraceStoreRepository') {}
