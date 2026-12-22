import { Context, Effect } from 'effect'
import z from 'zod/v4'

import {
    ACCESS_LOG_CURSOR_TTL_SECONDS,
    ACCESS_LOG_MAX_SAMPLE,
    ACCESS_LOG_WINDOW_MS,
    accessLogWindowSchema,
    type AccessLogEvent,
    type AccessLogQuery,
    type AccessLogResponse,
    type AccessLogSourcesResponse,
    type AccessLogStatusClass,
} from '@deployer/runtime-app-contracts/modules/access-log/index'
import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { redactRequestPath } from '../requests/requests.parser'
import { buildAccessLogSourceInfos } from './runtime-app.h05-access-log.rules'

import {
    RuntimeAppAccessLogRepository,
    type RuntimeAppAccessLogFilters,
    type RuntimeAppAccessLogRow,
} from './runtime-app.access-log.repository'

export type RuntimeAppAccessLogErrorCode =
    | 'INVALID_ARGUMENT'
    | 'PERMISSION_DENIED'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

export class RuntimeAppAccessLogError extends Error {
    constructor(
        readonly statusCode: number,
        readonly code: RuntimeAppAccessLogErrorCode,
        readonly reason: string,
        message: string,
        readonly details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimeAppAccessLogError'
    }
}

export type RuntimeAppAccessLogServiceShape = {
    readonly query: (
        claims: WorkloadAssertionClaims,
        query: AccessLogQuery
    ) => Effect.Effect<
        AccessLogResponse,
        RuntimeAppAccessLogError,
        RuntimeAppAccessLogRepository
    >
    readonly sources: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        AccessLogSourcesResponse,
        RuntimeAppAccessLogError,
        RuntimeAppAccessLogRepository
    >
}

export type RuntimeAppAccessLogServiceOptions = {
    readonly now?: () => Date
}

export type ParsedHostnameSpec =
    | { readonly kind: 'exact'; readonly host: string }
    | { readonly kind: 'wildcard'; readonly suffix: string }

const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const LATENCY_BUCKETS: readonly {
    readonly label: string
    readonly upperMs: number | null
}[] = [
    { label: '<10ms', upperMs: 10 },
    { label: '<50ms', upperMs: 50 },
    { label: '<100ms', upperMs: 100 },
    { label: '<250ms', upperMs: 250 },
    { label: '<500ms', upperMs: 500 },
    { label: '<1000ms', upperMs: 1000 },
    { label: '<2500ms', upperMs: 2500 },
    { label: '>=2500ms', upperMs: null },
]

function validHostname(host: string): boolean {
    if (host === '' || host.length > 253) return false
    const labels = host.split('.')
    return labels.every((label) => HOST_LABEL.test(label))
}

/** Validate an exact hostname or leading wildcard `*.suffix`. */
export function parseAccessLogHostname(raw: string): ParsedHostnameSpec | null {
    if (typeof raw !== 'string') return null
    if (raw === '' || raw !== raw.trim()) return null
    const host = raw.toLowerCase().replace(/\.$/u, '')
    if (host.includes('*')) {
        if (!host.startsWith('*.')) return null
        const suffix = host.slice(2)
        if (suffix.includes('*') || !validHostname(suffix)) return null
        return { kind: 'wildcard', suffix }
    }
    if (!validHostname(host)) return null
    return { kind: 'exact', host }
}

function specOwnedBy(
    spec: ParsedHostnameSpec,
    owned: readonly ParsedHostnameSpec[]
): boolean {
    for (const pattern of owned) {
        if (spec.kind === 'exact') {
            if (pattern.kind === 'exact' && pattern.host === spec.host) {
                return true
            }
            if (
                pattern.kind === 'wildcard' &&
                spec.host.endsWith(`.${pattern.suffix}`)
            ) {
                return true
            }
        } else if (pattern.kind === 'wildcard') {
            if (
                spec.suffix === pattern.suffix ||
                spec.suffix.endsWith(`.${pattern.suffix}`)
            ) {
                return true
            }
        }
    }
    return false
}

const cursorSchema = z.object({
    v: z.literal(1),
    occurredAt: z.iso.datetime(),
    id: z.string().min(1),
    serviceId: z.string().min(1),
    organizationId: z.string().min(1),
    window: accessLogWindowSchema,
    exp: z.number().int().positive(),
})

export function encodeAccessLogCursor(input: {
    readonly occurredAt: Date
    readonly id: string
    readonly serviceId: string
    readonly organizationId: string
    readonly window: AccessLogQuery['window']
    readonly expiresAtSeconds: number
}): string {
    return Buffer.from(
        JSON.stringify({
            v: 1,
            occurredAt: input.occurredAt.toISOString(),
            id: input.id,
            serviceId: input.serviceId,
            organizationId: input.organizationId,
            window: input.window,
            exp: input.expiresAtSeconds,
        }),
        'utf8'
    ).toString('base64url')
}

function decodeCursor(token: string) {
    try {
        const json: unknown = JSON.parse(
            Buffer.from(token, 'base64url').toString('utf8')
        )
        return cursorSchema.safeParse(json)
    } catch {
        return null
    }
}

function percentile(sorted: readonly number[], p: number): number | null {
    if (sorted.length === 0) return null
    const rank = Math.max(1, Math.ceil(p * sorted.length))
    return sorted[Math.min(sorted.length - 1, rank - 1)] ?? null
}

function latencySummary(rows: readonly RuntimeAppAccessLogRow[]) {
    const durations = rows
        .map((row) => row.durationMs)
        .filter((value): value is number => value !== null && value >= 0)
        .sort((left, right) => left - right)
    const count = durations.length
    const total = durations.reduce((sum, value) => sum + value, 0)
    return {
        count,
        avgMs: count === 0 ? null : total / count,
        p50Ms: percentile(durations, 0.5),
        p95Ms: percentile(durations, 0.95),
        maxMs: count === 0 ? null : (durations[count - 1] ?? null),
        buckets: LATENCY_BUCKETS.map((bucket) => ({
            label: bucket.label,
            count: durations.filter((value) =>
                bucket.upperMs === null ? value >= 2500 : value < bucket.upperMs
            ).length,
        })),
    }
}

function aggregate(rows: readonly RuntimeAppAccessLogRow[]) {
    const statusClasses: Record<AccessLogStatusClass, number> = {
        '1xx': 0,
        '2xx': 0,
        '3xx': 0,
        '4xx': 0,
        '5xx': 0,
    }
    const hosts = new Map<string, number>()
    const paths = new Map<string, number>()
    for (const row of rows) {
        statusClasses[row.statusClass] =
            (statusClasses[row.statusClass] ?? 0) + 1
        hosts.set(row.host, (hosts.get(row.host) ?? 0) + 1)
        const redacted = redactRequestPath(row.path)
        paths.set(redacted, (paths.get(redacted) ?? 0) + 1)
    }
    const sortedCounts = (map: Map<string, number>, limit: number) =>
        [...map.entries()]
            .sort(
                (left, right) =>
                    right[1] - left[1] || left[0].localeCompare(right[0])
            )
            .slice(0, limit)
    return {
        statusClasses,
        hostnames: sortedCounts(hosts, 50).map(([hostname, requests]) => ({
            hostname,
            requests,
        })),
        paths: sortedCounts(paths, 20).map(([path, requests]) => ({
            path,
            requests,
        })),
        latency: latencySummary(rows),
    }
}

const sourceUnavailable = (manualPath: string) =>
    new RuntimeAppAccessLogError(
        503,
        'UNAVAILABLE',
        'access_log_unavailable',
        'The access log store is unavailable',
        {
            dependency: 'traefik-access-log',
            manualPath,
            retryable: true,
        }
    )

const SOURCE_MANUAL_PATH =
    'Configure an ingress route or service domain for this service, then ensure the Traefik ingress runs with --accesslog=true --accesslog.format=json.'

/**
 * Own-service access-log query: host attribution only from ingress routes and
 * service domain mappings owned by the caller service, bounded sample window,
 * redacted paths and no client address/user-agent fields.
 */
export class RuntimeAppAccessLogService extends Context.Service<
    RuntimeAppAccessLogService,
    RuntimeAppAccessLogServiceShape
>()('runtime/RuntimeAppAccessLogService') {
    static readonly live = class RuntimeAppAccessLogServiceImpl implements RuntimeAppAccessLogServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppAccessLogServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private db<A>(
            operation: () => Promise<A>
        ): Effect.Effect<A, RuntimeAppAccessLogError> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await operation()
                    signal.throwIfAborted()
                    return result
                },
                catch: () => sourceUnavailable(SOURCE_MANUAL_PATH),
            })
        }

        query(
            claims: WorkloadAssertionClaims,
            query: AccessLogQuery
        ): ReturnType<RuntimeAppAccessLogServiceShape['query']> {
            const self = this
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppAccessLogRepository
                const windowMs = ACCESS_LOG_WINDOW_MS[query.window]
                if (windowMs === undefined) {
                    return yield* Effect.fail(
                        new RuntimeAppAccessLogError(
                            400,
                            'INVALID_ARGUMENT',
                            'invalid_window',
                            'Access-log window is not supported'
                        )
                    )
                }
                const to = self.now()
                const from = new Date(to.getTime() - windowMs)
                const nowSeconds = Math.floor(to.getTime() / 1000)

                let cursor: RuntimeAppAccessLogFilters['cursor'] = null
                if (query.cursor !== undefined) {
                    const parsed = decodeCursor(query.cursor)
                    if (parsed === null || !parsed.success) {
                        return yield* Effect.fail(
                            new RuntimeAppAccessLogError(
                                400,
                                'INVALID_ARGUMENT',
                                'invalid_cursor',
                                'Access-log cursor is malformed'
                            )
                        )
                    }
                    const payload = parsed.data
                    if (
                        payload.exp <= nowSeconds ||
                        payload.serviceId !== claims.serviceId ||
                        payload.organizationId !== claims.organizationId ||
                        payload.window !== query.window
                    ) {
                        return yield* Effect.fail(
                            new RuntimeAppAccessLogError(
                                412,
                                'FAILED_PRECONDITION',
                                'cursor_expired',
                                'Access-log cursor is expired or belongs to another query'
                            )
                        )
                    }
                    cursor = {
                        occurredAt: new Date(payload.occurredAt),
                        id: payload.id,
                    }
                }

                const rawOwned = yield* self.db(() =>
                    repository.ownedHosts(claims)
                )
                const owned = rawOwned
                    .map(parseAccessLogHostname)
                    .filter((spec): spec is ParsedHostnameSpec => spec !== null)
                if (owned.length === 0) {
                    return yield* Effect.fail(
                        new RuntimeAppAccessLogError(
                            412,
                            'FAILED_PRECONDITION',
                            'access_log_source_unconfigured',
                            'No ingress host is attributed to this service, so the Traefik access log source is unconfigured',
                            {
                                dependency: 'traefik-access-log',
                                manualPath: SOURCE_MANUAL_PATH,
                            }
                        )
                    )
                }

                let selected = owned
                if (query.hostname !== undefined) {
                    const requested = parseAccessLogHostname(query.hostname)
                    if (requested === null) {
                        return yield* Effect.fail(
                            new RuntimeAppAccessLogError(
                                403,
                                'PERMISSION_DENIED',
                                'invalid_host',
                                'Hostname or wildcard host is not valid'
                            )
                        )
                    }
                    if (!specOwnedBy(requested, owned)) {
                        return yield* Effect.fail(
                            new RuntimeAppAccessLogError(
                                403,
                                'PERMISSION_DENIED',
                                'host_not_owned',
                                'Hostname is not attributed to this service'
                            )
                        )
                    }
                    selected = [requested]
                }

                const exactHosts = selected
                    .filter(
                        (
                            spec
                        ): spec is {
                            readonly kind: 'exact'
                            readonly host: string
                        } => spec.kind === 'exact'
                    )
                    .map((spec) => spec.host)
                const wildcardSuffixes = selected
                    .filter(
                        (
                            spec
                        ): spec is {
                            readonly kind: 'wildcard'
                            readonly suffix: string
                        } => spec.kind === 'wildcard'
                    )
                    .map((spec) => spec.suffix)
                const filters: RuntimeAppAccessLogFilters = {
                    from,
                    to,
                    exactHosts,
                    wildcardSuffixes,
                    cursor,
                    source: query.source ?? 'all',
                }

                const totalRequests = yield* self.db(() =>
                    repository.countEvents(filters)
                )
                const fetched = yield* self.db(() =>
                    repository.listEvents(filters, ACCESS_LOG_MAX_SAMPLE + 1)
                )
                const sample = fetched.slice(0, ACCESS_LOG_MAX_SAMPLE)
                const events: AccessLogEvent[] = sample
                    .slice(0, query.limit)
                    .map((row) => ({
                        id: row.id,
                        occurredAt: row.occurredAt.toISOString(),
                        method: row.method,
                        hostname: row.host,
                        path: redactRequestPath(row.path),
                        status: row.status,
                        statusClass: row.statusClass,
                        durationMs: row.durationMs,
                        bytes: row.bytes,
                    }))
                const last = events.at(-1)
                const nextCursor =
                    last !== undefined && totalRequests > events.length
                        ? encodeAccessLogCursor({
                              occurredAt: new Date(last.occurredAt),
                              id: last.id,
                              serviceId: claims.serviceId,
                              organizationId: claims.organizationId,
                              window: query.window,
                              expiresAtSeconds:
                                  nowSeconds + ACCESS_LOG_CURSOR_TTL_SECONDS,
                          })
                        : null
                const aggregates = aggregate(sample)
                const states =
                    typeof repository.listSourceStates === 'function'
                        ? yield* self.db(() => repository.listSourceStates!())
                        : []
                const eventCounts =
                    typeof repository.countEventsBySource === 'function'
                        ? yield* self.db(() =>
                              repository.countEventsBySource!(from, to)
                          )
                        : {}
                const sources = buildAccessLogSourceInfos({
                    states,
                    eventCounts,
                    ownedHostsConfigured: owned.length > 0,
                    sourceFilter: query.source ?? 'all',
                })
                return {
                    serviceId: claims.serviceId,
                    window: query.window,
                    from: from.toISOString(),
                    to: to.toISOString(),
                    generatedAt: to.toISOString(),
                    totalRequests,
                    sampleCount: sample.length,
                    truncated: totalRequests > sample.length,
                    nextCursor,
                    ...aggregates,
                    events,
                    sources,
                }
            })
        }

        sources(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppAccessLogServiceShape['sources']> {
            const self = this
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppAccessLogRepository
                const rawOwned = yield* self.db(() =>
                    repository.ownedHosts(claims)
                )
                const owned = rawOwned
                    .map(parseAccessLogHostname)
                    .filter((spec): spec is ParsedHostnameSpec => spec !== null)
                const now = self.now()
                const from = new Date(
                    now.getTime() - ACCESS_LOG_WINDOW_MS['7d']
                )
                const states =
                    typeof repository.listSourceStates === 'function'
                        ? yield* self.db(() => repository.listSourceStates!())
                        : []
                const eventCounts =
                    typeof repository.countEventsBySource === 'function'
                        ? yield* self.db(() =>
                              repository.countEventsBySource!(from, now)
                          )
                        : {}
                return {
                    sources: buildAccessLogSourceInfos({
                        states,
                        eventCounts,
                        ownedHostsConfigured: owned.length > 0,
                    }),
                    generatedAt: now.toISOString(),
                }
            })
        }
    }
}
