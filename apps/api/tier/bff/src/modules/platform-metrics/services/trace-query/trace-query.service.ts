import { Context, Effect } from 'effect'

import type {
    TraceDetail,
    TraceSearchQuery,
    TraceSearchResult,
    TraceStoreStatus,
} from '@deployer/bff-contracts/modules/platform-metrics'

import { TraceQueryInvalidError } from '../../errors/trace-query-invalid.error'
import {
    readObservabilityEnv,
    type ObservabilityEnv,
} from '../../observability/observability.env'
import {
    parseTempoSearch,
    parseTempoTrace,
    tempoQueryOf,
} from '../../observability/observability.model'

/**
 * The trace explorer's Tempo client.
 *
 * ── WHY A FAILED STORE IS A STATUS, NOT AN ERROR ───────────────────────────
 * No trace backend is part of every install, and a trace page that throws gives
 * the operator nothing to act on. Every answer carries `traceStoreStatus`:
 * `configured: false` means "this platform keeps no traces", a reachable store
 * with zero traces means "nothing matched". The two are different facts.
 *
 * ── WHY EVERY CALL IS BOUNDED ──────────────────────────────────────────────
 * Tempo is a second network hop behind a console read. A timeout keeps one slow
 * query from holding a BFF request open; the answer then says the store did not
 * respond, checked now.
 */

/** The longest error text a status carries; a stack or a token never fits. */
export const MAX_TRACE_ERROR_CHARS = 300

/** Traces older than this are not searched when the caller states no window. */
export const DEFAULT_TRACE_WINDOW_MS = 60 * 60 * 1000

export type TraceQueryServiceOptions = {
    readonly env?: ObservabilityEnv
    readonly fetch?: typeof fetch
    readonly now?: () => number
}

function errorMessageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    return String(error)
}

function truncated(value: string): string {
    if (value.length <= MAX_TRACE_ERROR_CHARS) return value
    return `${value.slice(0, MAX_TRACE_ERROR_CHARS - 1)}…`
}

function traceIdPattern(value: string): boolean {
    return /^[0-9a-f]{32}$/i.test(value)
}

class TraceQueryServiceImpl implements TraceQueryServiceShape {
    constructor(private readonly options: TraceQueryServiceOptions = {}) {}

    private env(): ObservabilityEnv {
        return this.options.env ?? readObservabilityEnv()
    }

    private fetchImpl(): typeof fetch {
        return this.options.fetch ?? fetch
    }

    private nowMs(): number {
        return this.options.now?.() ?? Date.now()
    }

    private nowIso(): string {
        return new Date(this.nowMs()).toISOString()
    }

    private unconfiguredStatus(): TraceStoreStatus {
        return {
            configured: false,
            store: 'tempo',
            reachable: false,
            error: null,
            checkedAt: this.nowIso(),
        }
    }

    private reachableStatus(): TraceStoreStatus {
        return {
            configured: true,
            store: 'tempo',
            reachable: true,
            error: null,
            checkedAt: this.nowIso(),
        }
    }

    private unreachableStatus(error: unknown): TraceStoreStatus {
        return {
            configured: true,
            store: 'tempo',
            reachable: false,
            error: truncated(errorMessageOf(error)),
            checkedAt: this.nowIso(),
        }
    }

    status(): ReturnType<TraceQueryServiceShape['status']> {
        return Effect.promise(() => this.checkStatus())
    }

    /** One `/ready` probe; never throws, because it runs inside `Effect.promise`. */
    private async checkStatus(): Promise<TraceStoreStatus> {
        const base = this.env().traceQueryUrl
        if (base === null) return this.unconfiguredStatus()
        try {
            const response = await this.fetchImpl()(`${base}/ready`, {
                signal: AbortSignal.timeout(this.env().traceTimeoutMs),
            })
            return {
                configured: true,
                store: 'tempo',
                reachable: response.ok,
                error: response.ok
                    ? null
                    : truncated(
                          `Tempo readiness answered HTTP ${String(response.status)}`
                      ),
                checkedAt: this.nowIso(),
            }
        } catch (error) {
            return this.unreachableStatus(error)
        }
    }

    search(
        query: TraceSearchQuery
    ): ReturnType<TraceQueryServiceShape['search']> {
        return Effect.promise(() => this.runSearch(query))
    }

    private async runSearch(
        query: TraceSearchQuery
    ): Promise<TraceSearchResult> {
        const base = this.env().traceQueryUrl
        if (base === null) {
            return {
                status: this.unconfiguredStatus(),
                traces: [],
                truncated: false,
            }
        }

        const limit = Math.min(200, Math.max(1, Math.trunc(query.limit)))
        const toMs = query.to === null ? this.nowMs() : Date.parse(query.to)
        const endMs = Number.isFinite(toMs) ? toMs : this.nowMs()
        const fromMs =
            query.from === null
                ? endMs - DEFAULT_TRACE_WINDOW_MS
                : Date.parse(query.from)
        const startMs = Number.isFinite(fromMs)
            ? fromMs
            : endMs - DEFAULT_TRACE_WINDOW_MS

        const url = new URL(`${base}/api/search`)
        url.searchParams.set('start', String(Math.floor(startMs / 1_000)))
        url.searchParams.set('end', String(Math.floor(endMs / 1_000)))
        url.searchParams.set('limit', String(limit))
        const expression = tempoQueryOf(query)
        if (expression !== null) url.searchParams.set('q', expression)

        try {
            const response = await this.fetchImpl()(url.toString(), {
                headers: { accept: 'application/json' },
                signal: AbortSignal.timeout(this.env().traceTimeoutMs),
            })
            if (!response.ok) {
                const status = await this.checkStatus()
                return {
                    status: {
                        ...status,
                        error: truncated(
                            `Tempo search answered HTTP ${String(response.status)}`
                        ),
                    },
                    traces: [],
                    truncated: false,
                }
            }
            const payload: unknown = await response.json()
            const traces = parseTempoSearch(payload, limit)
            return {
                status: this.reachableStatus(),
                traces,
                truncated: traces.length >= limit,
            }
        } catch (error) {
            return {
                status: this.unreachableStatus(error),
                traces: [],
                truncated: false,
            }
        }
    }

    get(traceId: string): ReturnType<TraceQueryServiceShape['get']> {
        const normalized = traceId.trim().toLowerCase()
        if (!traceIdPattern(normalized)) {
            return Effect.fail(new TraceQueryInvalidError({ traceId }))
        }
        return Effect.promise(() => this.runGet(normalized))
    }

    private async runGet(traceId: string): Promise<TraceDetail> {
        const base = this.env().traceQueryUrl
        if (base === null) {
            return this.emptyDetail(traceId, this.unconfiguredStatus())
        }
        try {
            const response = await this.fetchImpl()(
                `${base}/api/traces/${traceId}`,
                {
                    headers: { accept: 'application/json' },
                    signal: AbortSignal.timeout(this.env().traceTimeoutMs),
                }
            )
            if (!response.ok) {
                return this.emptyDetail(traceId, {
                    configured: true,
                    store: 'tempo',
                    reachable: true,
                    error: truncated(
                        `Tempo answered HTTP ${String(response.status)}`
                    ),
                    checkedAt: this.nowIso(),
                })
            }
            const payload: unknown = await response.json()
            const parsed = parseTempoTrace(payload, traceId)
            return {
                status: this.reachableStatus(),
                traceId,
                startedAt: parsed.startedAt,
                durationMs: parsed.durationMs,
                services: parsed.services,
                spans: parsed.spans,
            }
        } catch (error) {
            return this.emptyDetail(traceId, this.unreachableStatus(error))
        }
    }

    private emptyDetail(
        traceId: string,
        status: TraceStoreStatus
    ): TraceDetail {
        return {
            status,
            traceId,
            startedAt: null,
            durationMs: null,
            services: [],
            spans: [],
        }
    }
}

export type TraceQueryServiceShape = {
    /** The store's reachability right now. Never fails. */
    readonly status: () => Effect.Effect<TraceStoreStatus>
    /** Recent traces, optionally filtered. Never fails; the status says why empty. */
    readonly search: (
        query: TraceSearchQuery
    ) => Effect.Effect<TraceSearchResult>
    /** One trace; a malformed id is the one refusal, because no store can answer it. */
    readonly get: (
        traceId: string
    ) => Effect.Effect<TraceDetail, TraceQueryInvalidError>
}

export class TraceQueryService extends Context.Service<
    TraceQueryService,
    TraceQueryServiceShape
>()('bff/TraceQueryService') {
    static readonly live = TraceQueryServiceImpl
}
