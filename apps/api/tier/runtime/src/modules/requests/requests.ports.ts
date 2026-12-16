import { Context } from 'effect'

import type {
    RequestRetentionResolution,
    StoredRequestRetentionPolicy,
} from './requests.retention'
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
        limit: number,
        signal?: AbortSignal
    ) => Promise<readonly RequestEventRecord[]>
    /** The newest persisted event, or null when the store is empty. */
    readonly latestOccurredAt: (signal?: AbortSignal) => Promise<Date | null>
    /** Matching events at or after `since`, oldest first, for the live tail. */
    readonly listEventsSince: (
        filters: RequestEventFilters,
        since: Date,
        limit: number,
        signal?: AbortSignal
    ) => Promise<readonly RequestEventRecord[]>
    /** The subset of `ids` that have a stored capture. */
    readonly captureIds: (
        ids: readonly string[],
        signal?: AbortSignal
    ) => Promise<ReadonlySet<string>>
    /** Insert new events, ignoring a replayed fingerprint. Returns rows inserted. */
    readonly recordEvents: (
        events: readonly ParsedRequestEvent[]
    ) => Promise<number>
    /** Insert the optional captures of freshly recorded events. */
    readonly recordCaptures: (
        events: readonly ParsedRequestEvent[]
    ) => Promise<number>
    /** One event, for the detail drawer. */
    readonly findEvent: (
        id: string,
        signal?: AbortSignal
    ) => Promise<RequestEventRecord | null>
    /** One event's stored capture, or null when the ingress emitted none. */
    readonly findCapture: (
        eventId: string,
        signal?: AbortSignal
    ) => Promise<RequestCaptureRecord | null>
    /** The stored `request_events` policy row, or null when absent; a read failure rejects. */
    readonly readRetentionPolicy: () => Promise<StoredRequestRetentionPolicy | null>
    /**
     * Delete rows outside the resolved age window, then rows beyond the row cap.
     * When no resolution is passed, the repository reads and resolves the policy
     * itself. A disabled or unusable policy deletes nothing.
     */
    readonly prune: (
        now: Date,
        resolution?: RequestRetentionResolution
    ) => Promise<void>
}

export class RequestsRepositoryPort extends Context.Service<
    RequestsRepositoryPort,
    RequestsRepositoryShape
>()('runtime/RequestsRepositoryPort') {}
