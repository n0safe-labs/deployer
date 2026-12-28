import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import type {
    ParsedRequestEvent,
    RequestCaptureRecord,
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
        limit: number
    ) => Effect.Effect<readonly RequestEventRecord[], StorageFailure>
    /** The newest persisted event, or null when the store is empty. */
    readonly latestOccurredAt: () => Effect.Effect<Date | null, StorageFailure>
    /** Matching events at or after `since`, oldest first, for the live tail. */
    readonly listEventsSince: (
        filters: RequestEventFilters,
        since: Date,
        limit: number
    ) => Effect.Effect<readonly RequestEventRecord[], StorageFailure>
    /** The subset of `ids` that have a stored capture. */
    readonly captureIds: (
        ids: readonly string[]
    ) => Effect.Effect<ReadonlySet<string>, StorageFailure>
    /** Insert new events, ignoring a replayed fingerprint. Returns rows inserted. */
    readonly recordEvents: (
        events: readonly ParsedRequestEvent[]
    ) => Effect.Effect<number, StorageFailure>
    /** Insert the optional captures of freshly recorded events. */
    readonly recordCaptures: (
        events: readonly ParsedRequestEvent[]
    ) => Effect.Effect<number, StorageFailure>
    /** One event, for the detail drawer. */
    readonly findEvent: (
        id: string
    ) => Effect.Effect<RequestEventRecord | null, StorageFailure>
    /** One event's stored capture, or null when the ingress emitted none. */
    readonly findCapture: (
        eventId: string
    ) => Effect.Effect<RequestCaptureRecord | null, StorageFailure>
    /** Delete rows outside the age window, then rows beyond the hard row cap. */
    readonly prune: (now: Date) => Effect.Effect<void, StorageFailure>
}

export class RequestsRepositoryPort extends Context.Service<
    RequestsRepositoryPort,
    RequestsRepositoryShape
>()('runtime/RequestsRepositoryPort') {}
