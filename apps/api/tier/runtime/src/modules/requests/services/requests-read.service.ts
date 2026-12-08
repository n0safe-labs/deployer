import { Context, Duration, Effect, Schedule, Stream } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { DockerEngine } from '@deployer/docker'
import type {
    RequestsAppliedFilters,
    RequestsDetail,
    RequestsEvent,
    RequestsQuery,
    RequestsReadOutput,
    RequestsStreamQuery,
} from '@deployer/runtime-contracts/modules/requests'

import { aggregateRequestEvents } from '../requests.aggregation'
import { RequestsRepositoryPort } from '../requests.ports'
import {
    REQUEST_EVENT_MAX_PAGE_SIZE,
    REQUEST_EVENT_MAX_ROWS,
    REQUEST_EVENT_RETENTION_DAYS,
    requestsWindow,
    type RequestEventFilters,
    type RequestEventRecord,
} from '../requests.types'
import {
    TraefikAccessLogSource,
    traefikAccessLogUsable,
} from '../traefik-access-log.source'

export type RequestsReadRequirements =
    RequestsRepositoryPort | TraefikAccessLogSource | DockerEngine

function appliedFilters(query: RequestsQuery): RequestsAppliedFilters {
    return {
        host: query.host ?? null,
        path: query.path ?? null,
        method: query.method ?? null,
        status: query.status ?? null,
        statusClass: query.statusClass ?? null,
        service: query.service ?? null,
        router: query.router ?? null,
        limit: Math.min(query.limit, REQUEST_EVENT_MAX_PAGE_SIZE),
    }
}

function toEventView(row: RequestEventRecord): RequestsEvent {
    return {
        id: row.id,
        occurredAt: row.occurredAt.toISOString(),
        method: row.method,
        host: row.host,
        path: row.path,
        status: row.status,
        statusClass: row.statusClass,
        durationMs: row.durationMs,
        bytes: row.bytes,
        clientAddress: row.clientAddress,
        userAgent: row.userAgent,
        router: row.router,
        service: row.service,
        entryPoint: row.entryPoint,
        requestId: row.requestId,
        captured: row.captured,
    }
}

function filtersFor(
    query: RequestsQuery,
    from: Date,
    to: Date
): RequestEventFilters {
    return {
        from,
        to,
        ...(query.host === undefined ? {} : { host: query.host }),
        ...(query.path === undefined ? {} : { path: query.path }),
        ...(query.method === undefined ? {} : { method: query.method }),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.statusClass === undefined
            ? {}
            : { statusClass: query.statusClass }),
        ...(query.service === undefined ? {} : { service: query.service }),
        ...(query.router === undefined ? {} : { router: query.router }),
    }
}

function filtersForStream(
    query: RequestsStreamQuery,
    from: Date,
    to: Date
): RequestEventFilters {
    return {
        from,
        to,
        ...(query.host === undefined ? {} : { host: query.host }),
        ...(query.path === undefined ? {} : { path: query.path }),
        ...(query.method === undefined ? {} : { method: query.method }),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.statusClass === undefined
            ? {}
            : { statusClass: query.statusClass }),
        ...(query.service === undefined ? {} : { service: query.service }),
        ...(query.router === undefined ? {} : { router: query.router }),
    }
}

/**
 * The request-event read side.
 *
 * It answers with the bounded sample it actually read: `truncated` means there
 * were more matching rows than the cap, so the aggregates describe the newest
 * `maxRows` requests, not the whole window. The source's `configured` flag is
 * read from the ingress itself, not inferred from an empty table.
 */
export type RequestsReadShape = {
    readonly read: (
        query: RequestsQuery
    ) => Effect.Effect<RequestsReadOutput, unknown, RequestsReadRequirements>
    /** The live tail, from `query.since` (or now) onwards, filtered like the table. */
    readonly stream: (
        query: RequestsStreamQuery
    ) => Stream.Stream<RequestsEvent, never, RequestsReadRequirements>
    /** One event and its optional redacted capture. Null when the id is unknown. */
    readonly detail: (
        id: string
    ) => Effect.Effect<RequestsDetail | null, unknown, RequestsReadRequirements>
}

export type RequestsReadOptions = {
    /** Injected in tests so the selected window is deterministic. */
    readonly now?: () => Date
    /** The live tail's poll cadence; tests shorten it. */
    readonly streamPollMs?: number
}

export class RequestsReadService extends Context.Service<
    RequestsReadService,
    RequestsReadShape
>()('runtime/RequestsReadService') {
    static readonly live = class RequestsReadServiceImpl implements RequestsReadShape {
        constructor(private readonly options: RequestsReadOptions = {}) {}

        read(query: RequestsQuery): ReturnType<RequestsReadShape['read']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RequestsRepositoryPort
                const source = yield* TraefikAccessLogSource
                const now = this.options.now?.() ?? new Date()
                const window = requestsWindow(query.range, now)
                const limit = Math.min(query.limit, REQUEST_EVENT_MAX_PAGE_SIZE)

                const rows = yield* fromAbortable(
                    (signal) =>
                        repository.listEvents(
                            filtersFor(query, window.from, window.to),
                            REQUEST_EVENT_MAX_ROWS + 1,
                            signal
                        ),
                    (cause) => cause
                )
                const truncated = rows.length > REQUEST_EVENT_MAX_ROWS
                const sample = truncated
                    ? rows.slice(0, REQUEST_EVENT_MAX_ROWS)
                    : rows
                const summary = aggregateRequestEvents(sample, window)
                const page = sample.slice(0, limit)
                const captured = yield* fromAbortable(
                    (signal) =>
                        repository.captureIds(
                            page.map((row) => row.id),
                            signal
                        ),
                    (cause) => cause
                )
                const discovery = yield* source.discover()
                const configured =
                    discovery.ingress !== null &&
                    traefikAccessLogUsable(discovery.ingress)
                const lastEventAt =
                    rows[0]?.occurredAt ??
                    (yield* fromAbortable(
                        (signal) => repository.latestOccurredAt(signal),
                        (cause) => cause
                    ))

                return {
                    range: query.range,
                    applied: appliedFilters(query),
                    events: page.map((row) =>
                        toEventView({
                            ...row,
                            captured: captured.has(row.id),
                        })
                    ),
                    summary,
                    source: {
                        configured,
                        ingress: discovery.ingress?.name ?? null,
                        accessLogEnabled:
                            discovery.ingress?.accessLogEnabled ?? false,
                        format: discovery.ingress?.accessLogFormat ?? null,
                        reason: discovery.reason,
                        retentionDays: REQUEST_EVENT_RETENTION_DAYS,
                        maxRows: REQUEST_EVENT_MAX_ROWS,
                        lastEventAt:
                            lastEventAt === null
                                ? null
                                : lastEventAt.toISOString(),
                    },
                    truncated,
                    generatedAt: now.toISOString(),
                }
            })
        }

        /**
         * The live tail.
         *
         * The store is the bus: the collector writes a row exactly once, and every
         * subscriber polls the rows after its own cursor. That keeps the stream
         * correct across a reconnect (`since` resumes) and across multiple BFF
         * replicas without a second in-memory fan-out to keep consistent.
         */
        stream(
            query: RequestsStreamQuery
        ): ReturnType<RequestsReadShape['stream']> {
            // Per-subscription state: the service is a singleton, so a cursor on
            // `this` would make two dashboards consume one another's window.
            let cursor: Date | null = null
            const seen = new Set<string>()
            const trimSeen = () => {
                if (seen.size <= 5_000) return
                const excess = seen.size - 5_000
                let removed = 0
                for (const id of seen) {
                    seen.delete(id)
                    removed += 1
                    if (removed >= excess) break
                }
            }
            const readBatch = Effect.gen({ self: this }, function* () {
                const repository = yield* RequestsRepositoryPort
                const now = this.options.now?.() ?? new Date()
                const since = cursor ?? query.since ?? now
                const rows = yield* fromAbortable(
                    (signal) =>
                        repository.listEventsSince(
                            filtersForStream(query, since, now),
                            since,
                            500,
                            signal
                        ),
                    (cause) => cause
                ).pipe(Effect.catch(() => Effect.succeed([])))
                const fresh = rows.filter((row) => !seen.has(row.id))
                for (const row of fresh) seen.add(row.id)
                trimSeen()
                const captured = yield* fromAbortable(
                    (signal) =>
                        repository.captureIds(
                            fresh.map((row) => row.id),
                            signal
                        ),
                    (cause) => cause
                ).pipe(Effect.catch(() => Effect.succeed(new Set<string>())))
                const newest = fresh.at(-1)
                if (newest !== undefined) {
                    cursor = new Date(newest.occurredAt.getTime())
                } else {
                    cursor ??= now
                }
                return fresh.map((row) =>
                    toEventView({
                        ...row,
                        captured: captured.has(row.id),
                    })
                )
            })

            return Stream.fromSchedule(
                Schedule.spaced(
                    Duration.millis(this.options.streamPollMs ?? 1_500)
                )
            ).pipe(
                Stream.mapEffect(() => readBatch),
                Stream.flattenIterable
            )
        }

        /** One event plus its capture; the capture is null when the log emitted none. */
        detail(id: string): ReturnType<RequestsReadShape['detail']> {
            return Effect.gen(function* () {
                const repository = yield* RequestsRepositoryPort
                const event = yield* fromAbortable(
                    (signal) => repository.findEvent(id, signal),
                    (cause) => cause
                )
                if (event === null) return null
                const capture = yield* fromAbortable(
                    (signal) => repository.findCapture(id, signal),
                    (cause) => cause
                )
                return {
                    event: toEventView({
                        ...event,
                        captured: capture !== null,
                    }),
                    capture:
                        capture === null
                            ? null
                            : {
                                  eventId: capture.eventId,
                                  requestHeaders: capture.requestHeaders,
                                  responseHeaders: capture.responseHeaders,
                                  requestBody: capture.requestBody,
                                  responseBody: capture.responseBody,
                                  truncated: capture.truncated,
                                  capturedAt: capture.capturedAt.toISOString(),
                              },
                }
            })
        }
    }
}
