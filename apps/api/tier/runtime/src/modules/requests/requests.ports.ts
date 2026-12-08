import { Context } from 'effect'

import type {
    ParsedRequestEvent,
    RequestEventFilters,
    RequestEventRecord,
} from './requests.types'

/**
 * The bounded request-event store as the collector and read side see it.
 *
 * A tag, not the Drizzle class: a spec provides an in-memory fake and the module
 * binds the real repository once. The filter arguments are the SQL predicate; the
 * pure `matchesRequestFilters` documents the same semantics for tests.
 */
export type RequestsRepositoryShape = {
    /** Matching rows, newest first. Caller bounds `limit`. */
    readonly listEvents: (
        filters: RequestEventFilters,
        limit: number,
        signal?: AbortSignal
    ) => Promise<readonly RequestEventRecord[]>
    /** The newest persisted event, or null when the store is empty. */
    readonly latestOccurredAt: (signal?: AbortSignal) => Promise<Date | null>
    /** Insert new events, ignoring a replayed fingerprint. Returns rows inserted. */
    readonly recordEvents: (
        events: readonly ParsedRequestEvent[]
    ) => Promise<number>
    /** Delete rows outside the age window, then rows beyond the hard row cap. */
    readonly prune: (now: Date) => Promise<void>
}

export class RequestsRepositoryPort extends Context.Service<
    RequestsRepositoryPort,
    RequestsRepositoryShape
>()('runtime/RequestsRepositoryPort') {}
