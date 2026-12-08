import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { DockerEngine } from '@deployer/docker'
import type {
    RequestsAppliedFilters,
    RequestsEvent,
    RequestsQuery,
    RequestsReadOutput,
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
}

export type RequestsReadOptions = {
    /** Injected in tests so the selected window is deterministic. */
    readonly now?: () => Date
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
                    events: sample.slice(0, limit).map(toEventView),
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
    }
}
