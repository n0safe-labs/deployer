import { Context, Effect, Option } from 'effect'

import type {
    RuntimeMetricEmitResult,
    RuntimeMetricScrapeConfig,
    RuntimeMetricScrapeConfigDeleteResult,
    RuntimeMetricScrapeConfigSetInput,
    RuntimeMetricScrapeProvider,
    RuntimeMetricStreamEvent,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { runtimeMetricEmitResultSchema } from '@deployer/runtime-app-contracts'
import type {
    RuntimeAppMetricEmitRequestRow,
    RuntimeAppScrapeConfigRow,
} from '@deployer/schema/global/runtime/runtime-app-h05-metrics'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03Error,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import {
    RUNTIME_H05_METRICS_SCRAPE_DEPENDENCY,
    RUNTIME_H05_METRICS_SCRAPE_MANUAL_PATH,
    RUNTIME_H05_METRICS_STREAM_BACKPRESSURE_LIMIT,
    RUNTIME_H05_METRICS_STREAM_PAGE_LIMIT,
    MetricStreamSignal,
    bucketMetricSamples,
    decodeMetricStreamCursor,
    encodeMetricStreamCursor,
    maskScrapeSecretRef,
    metricEmitRateLimits,
    normalizeMetricStreamQuery,
    normalizeScrapeConfigInput,
    prepareMetricEmit,
    RuntimeH05MetricsPayloadTooLargeError,
    type NormalizedMetricStreamQuery,
    type NormalizedScrapeConfig,
} from './runtime-app.h05-metrics.rules'
import {
    RuntimeH05MetricsRepository,
    type RuntimeH05MetricsRepositoryShape,
} from './runtime-app.h05-metrics.repository'

export type RuntimeAppScrapeProviderStatus = {
    readonly available: boolean
    readonly status: 'available' | 'unavailable' | 'not_checked'
    readonly dependency?: string
    readonly manualPath?: string
    readonly reason?: string
}

export type RuntimeAppScrapeProviderApplyResult = {
    readonly applied: boolean
    readonly status?: 'available' | 'unavailable' | 'refused'
    readonly dependency?: string
    readonly manualPath?: string
    readonly reason?: string
}

export type RuntimeAppScrapeProviderPortShape = {
    readonly status: () => Effect.Effect<RuntimeAppScrapeProviderStatus, never>
    readonly apply: (input: {
        readonly serviceId: string
        readonly enabled: boolean
        readonly path: string
        readonly port: number
        readonly scheme: 'http' | 'https'
        readonly intervalSeconds: number
        readonly timeoutMs: number
        readonly labels: Record<string, string>
        readonly authSecretConfigured: boolean
    }) => Effect.Effect<RuntimeAppScrapeProviderApplyResult, never>
    readonly remove: (input: {
        readonly serviceId: string
    }) => Effect.Effect<void, never>
}

const unavailableProviderStatus = (): RuntimeAppScrapeProviderStatus => ({
    available: false,
    status: 'unavailable',
    dependency: RUNTIME_H05_METRICS_SCRAPE_DEPENDENCY,
    manualPath: RUNTIME_H05_METRICS_SCRAPE_MANUAL_PATH,
    reason: 'scrape_provider_unavailable',
})

const refusedProvider = (): RuntimeMetricScrapeProvider => ({
    available: false,
    status: 'refused',
    dependency: RUNTIME_H05_METRICS_SCRAPE_DEPENDENCY,
    manualPath: RUNTIME_H05_METRICS_SCRAPE_MANUAL_PATH,
    reason: 'scrape_provider_unavailable',
})

/**
 * Injectable scrape provider port. The live implementation is an honest
 * refusal because no live `metrics-scraper` provider is wired in this tier;
 * tests can provide a fake port to verify the success path.
 */
export class RuntimeAppScrapeProviderPort extends Context.Service<
    RuntimeAppScrapeProviderPort,
    RuntimeAppScrapeProviderPortShape
>()('runtime/RuntimeAppScrapeProviderPort') {
    static readonly live = class RuntimeAppScrapeProviderPortImpl implements RuntimeAppScrapeProviderPortShape {
        status(): Effect.Effect<RuntimeAppScrapeProviderStatus, never> {
            return Effect.succeed(unavailableProviderStatus())
        }

        apply(): Effect.Effect<RuntimeAppScrapeProviderApplyResult, never> {
            return Effect.succeed({
                applied: false,
                status: 'refused',
                dependency: RUNTIME_H05_METRICS_SCRAPE_DEPENDENCY,
                manualPath: RUNTIME_H05_METRICS_SCRAPE_MANUAL_PATH,
                reason: 'scrape_provider_unavailable',
            })
        }

        remove(): Effect.Effect<void, never> {
            return Effect.void
        }
    }
}

export type RuntimeH05MetricsServiceError =
    RuntimeAppG03Error | RuntimeH05MetricsPayloadTooLargeError

export type RuntimeH05MetricsServiceOptions = {
    readonly now?: () => Date
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly backpressureLimit?: number
}

export type RuntimeH05MetricsServiceShape = {
    readonly emit: (
        claims: WorkloadAssertionClaims,
        input: unknown,
        idempotencyKey?: string | null
    ) => Effect.Effect<
        RuntimeMetricEmitResult,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsRepository
    >
    readonly stream: (
        claims: WorkloadAssertionClaims,
        query: unknown
    ) => Effect.Effect<
        AsyncIteratorObject<RuntimeMetricStreamEvent, unknown, void>,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsRepository
    >
    readonly getScrapeConfig: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeMetricScrapeConfig,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsRepository
    >
    readonly setScrapeConfig: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeMetricScrapeConfig,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsRepository
    >
    readonly deleteScrapeConfig: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeMetricScrapeConfigDeleteResult,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsRepository
    >
}

function scrapeVersionConflict(
    currentVersion: number,
    expectedVersion?: number
): RuntimeAppG03ConflictError {
    const error = new RuntimeAppG03ConflictError(
        'scrape_config_version_conflict',
        'Scrape configuration version conflict'
    )
    ;(error as { details: Record<string, unknown> }).details = {
        currentVersion,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
    }
    return error
}

function storeUnavailable(): RuntimeAppG03UnavailableError {
    return new RuntimeAppG03UnavailableError(
        'runtime_store_unavailable',
        'Runtime metric store is unavailable',
        { dependency: 'platform-database' }
    )
}

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03UnavailableError
                ? cause
                : storeUnavailable(),
    })
}

function attemptSync<T>(
    fn: () => T,
    fallback: () => RuntimeH05MetricsServiceError
): Effect.Effect<T, RuntimeH05MetricsServiceError> {
    return Effect.try({
        try: fn,
        catch: (cause) =>
            cause instanceof RuntimeAppG03Error ||
            cause instanceof RuntimeH05MetricsPayloadTooLargeError
                ? cause
                : fallback(),
    })
}

function parseStoredResult(
    row: RuntimeAppMetricEmitRequestRow | null
): RuntimeMetricEmitResult | null {
    if (row === null || row.response === null) return null
    const parsed = runtimeMetricEmitResultSchema.safeParse(row.response)
    return parsed.success ? parsed.data : null
}

function emptyScrapeView(
    provider: RuntimeMetricScrapeProvider
): RuntimeMetricScrapeConfig {
    return {
        configured: false,
        enabled: false,
        path: '/metrics',
        port: 0,
        scheme: 'http',
        intervalSeconds: 0,
        timeoutMs: 0,
        labels: {},
        authSecretConfigured: false,
        authSecretRefMasked: null,
        version: 0,
        updatedAt: null,
        source: 'none',
        applied: false,
        provider,
    }
}

function scrapeViewOf(
    row: RuntimeAppScrapeConfigRow,
    applied: boolean,
    provider: RuntimeMetricScrapeProvider
): RuntimeMetricScrapeConfig {
    return {
        configured: true,
        enabled: row.enabled,
        path: row.path,
        port: row.port,
        scheme: row.scheme === 'https' ? 'https' : 'http',
        intervalSeconds: row.intervalSeconds,
        timeoutMs: row.timeoutMs,
        labels: row.labels ?? {},
        authSecretConfigured: row.authSecretRef !== null,
        authSecretRefMasked: maskScrapeSecretRef(row.authSecretRef),
        version: row.version,
        updatedAt: row.updatedAt.toISOString(),
        source: 'runtime-app',
        applied,
        provider,
    }
}

function providerFromStatus(
    status: RuntimeAppScrapeProviderStatus
): RuntimeMetricScrapeProvider {
    return {
        available: status.available,
        status: status.status,
        ...(status.dependency === undefined
            ? {}
            : { dependency: status.dependency }),
        ...(status.manualPath === undefined
            ? {}
            : { manualPath: status.manualPath }),
        ...(status.reason === undefined ? {} : { reason: status.reason }),
    }
}

function streamErrorEvent(
    code: 'metrics_stream_failed' | 'cursor_invalid' | 'backpressure',
    message: string,
    reason: string,
    retryable: boolean
): RuntimeMetricStreamEvent {
    return {
        type: 'error',
        code,
        message,
        reason,
        retryable,
    }
}

function streamEndEvent(
    cursor: string,
    reason: string,
    at: Date
): RuntimeMetricStreamEvent {
    return {
        type: 'end',
        cursor,
        reason,
        at: at.toISOString(),
    }
}

type StreamRow = {
    readonly id: number | string
    readonly metric: string
    readonly kind: 'gauge' | 'counter'
    readonly value: number
    readonly labels: Record<string, string>
    readonly observedAt: Date
}

function cursorOfRow(row: StreamRow): string {
    return encodeMetricStreamCursor({
        at: row.observedAt,
        id: String(row.id),
    })
}

function sampleOfRow(row: StreamRow, cursor: string) {
    return {
        id: String(row.id),
        metric: row.metric,
        kind: row.kind,
        value: row.value,
        labels: row.labels ?? {},
        at: row.observedAt.toISOString(),
        cursor,
    }
}

function sampleEventsForRows(
    rows: readonly StreamRow[],
    query: NormalizedMetricStreamQuery
): RuntimeMetricStreamEvent[] {
    if (rows.length === 0) return []
    if (query.mode === 'histogram') {
        const buckets = bucketMetricSamples(rows, query.bucketSeconds)
        return buckets.map((bucket) => {
            const first = bucket.rows[0] as StreamRow
            const last = bucket.rows[bucket.rows.length - 1] as StreamRow
            const cursor = cursorOfRow(last)
            return {
                type: 'sample' as const,
                sample: sampleOfRow(first, cursor),
                histogram: {
                    bucketStart: bucket.bucketStart.toISOString(),
                    min: bucket.min,
                    max: bucket.max,
                    avg: bucket.avg,
                    sum: bucket.sum,
                    count: bucket.count,
                },
                cursor,
            }
        })
    }
    return rows.map((row) => {
        const cursor = cursorOfRow(row)
        return {
            type: 'sample' as const,
            sample: sampleOfRow(row, cursor),
            cursor,
        }
    })
}

export class RuntimeH05MetricsService extends Context.Service<
    RuntimeH05MetricsService,
    RuntimeH05MetricsServiceShape
>()('runtime/RuntimeH05MetricsService') {
    static readonly live = class RuntimeH05MetricsServiceImpl implements RuntimeH05MetricsServiceShape {
        private readonly now: () => Date
        private readonly env: Readonly<Record<string, string | undefined>>
        private readonly backpressureLimit: number

        constructor(options: RuntimeH05MetricsServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
            this.env = options.env ?? process.env
            this.backpressureLimit =
                options.backpressureLimit ??
                RUNTIME_H05_METRICS_STREAM_BACKPRESSURE_LIMIT
        }

        private providerStatus(): Effect.Effect<RuntimeAppScrapeProviderStatus> {
            return Effect.serviceOption(RuntimeAppScrapeProviderPort).pipe(
                Effect.flatMap((port) =>
                    Option.isSome(port)
                        ? port.value
                              .status()
                              .pipe(
                                  Effect.catch(() =>
                                      Effect.succeed(
                                          unavailableProviderStatus()
                                      )
                                  )
                              )
                        : Effect.succeed(unavailableProviderStatus())
                )
            )
        }

        private applyProvider(
            claims: WorkloadAssertionClaims,
            config: NormalizedScrapeConfig,
            authSecretConfigured: boolean
        ): Effect.Effect<{
            readonly applied: boolean
            readonly provider: RuntimeMetricScrapeProvider
        }> {
            return Effect.serviceOption(RuntimeAppScrapeProviderPort).pipe(
                Effect.flatMap(
                    (
                        port
                    ): Effect.Effect<{
                        readonly applied: boolean
                        readonly provider: RuntimeMetricScrapeProvider
                    }> => {
                        if (Option.isNone(port)) {
                            return Effect.succeed({
                                applied: false,
                                provider: refusedProvider(),
                            })
                        }
                        return port.value
                            .apply({
                                serviceId: claims.serviceId,
                                enabled: config.enabled,
                                path: config.path,
                                port: config.port,
                                scheme: config.scheme,
                                intervalSeconds: config.intervalSeconds,
                                timeoutMs: config.timeoutMs,
                                labels: config.labels,
                                authSecretConfigured,
                            })
                            .pipe(
                                Effect.catch(() =>
                                    Effect.succeed({
                                        applied: false as const,
                                        status: 'refused' as const,
                                        dependency:
                                            RUNTIME_H05_METRICS_SCRAPE_DEPENDENCY,
                                        manualPath:
                                            RUNTIME_H05_METRICS_SCRAPE_MANUAL_PATH,
                                        reason: 'scrape_provider_error',
                                    })
                                ),
                                Effect.map((result) =>
                                    result.applied
                                        ? {
                                              applied: true,
                                              provider: {
                                                  available: true,
                                                  status: 'available' as const,
                                                  ...(result.dependency ===
                                                  undefined
                                                      ? {}
                                                      : {
                                                            dependency:
                                                                result.dependency,
                                                        }),
                                              } satisfies RuntimeMetricScrapeProvider,
                                          }
                                        : {
                                              applied: false,
                                              provider: {
                                                  available: false,
                                                  status:
                                                      result.status ===
                                                      'unavailable'
                                                          ? ('unavailable' as const)
                                                          : ('refused' as const),
                                                  dependency:
                                                      result.dependency ??
                                                      RUNTIME_H05_METRICS_SCRAPE_DEPENDENCY,
                                                  manualPath:
                                                      result.manualPath ??
                                                      RUNTIME_H05_METRICS_SCRAPE_MANUAL_PATH,
                                                  reason:
                                                      result.reason ??
                                                      'scrape_provider_unavailable',
                                              } satisfies RuntimeMetricScrapeProvider,
                                          }
                                )
                            )
                    }
                )
            )
        }

        emit(
            claims: WorkloadAssertionClaims,
            input: unknown,
            idempotencyKey?: string | null
        ): ReturnType<RuntimeH05MetricsServiceShape['emit']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeH05MetricsRepository
                const now = this.now()
                const prepared = yield* attemptSync(
                    () =>
                        prepareMetricEmit({
                            claims,
                            body: input,
                            now,
                            env: this.env,
                        }),
                    () =>
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_emit_payload',
                            'Metric emit payload is invalid'
                        )
                )
                const bodyKey =
                    typeof input === 'object' &&
                    input !== null &&
                    'idempotencyKey' in input &&
                    typeof (input as { readonly idempotencyKey?: unknown })
                        .idempotencyKey === 'string'
                        ? (input as { readonly idempotencyKey: string })
                              .idempotencyKey
                        : undefined
                const key = bodyKey ?? idempotencyKey ?? undefined
                if (key !== undefined) {
                    if (
                        key.length > 200 ||
                        /[\s\u0000-\u001f\u007f]/.test(key)
                    ) {
                        return yield* Effect.fail(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_idempotency_key',
                                'Metric emit idempotency key is invalid'
                            )
                        )
                    }
                    const existing = yield* attemptStore(() =>
                        repository.findEmitRequest(claims, key)
                    )
                    if (existing !== null) {
                        if (existing.requestHash !== prepared.requestHash) {
                            return yield* Effect.fail(
                                new RuntimeAppG03ConflictError(
                                    'idempotency_conflict',
                                    'This idempotency key was already used with a different metric emit payload'
                                )
                            )
                        }
                        const stored = parseStoredResult(existing)
                        if (stored !== null) return stored
                        return yield* Effect.fail(
                            new RuntimeAppG03ConflictError(
                                'idempotency_conflict',
                                'Stored idempotency response is unavailable'
                            )
                        )
                    }
                }

                const limits = metricEmitRateLimits(this.env)
                const emitsSince = new Date(now.getTime() - 60_000)
                const pointsSince = new Date(now.getTime() - 3_600_000)
                const emits = yield* attemptStore(() =>
                    repository.countEmitRequestsSince(claims, emitsSince)
                )
                const points = yield* attemptStore(() =>
                    repository.sumEmitPointsSince(claims, pointsSince)
                )
                if (emits + 1 > limits.emitsPerMinute) {
                    return yield* Effect.fail(
                        new RuntimeAppG03QuotaExceededError(
                            'metrics_emit_rate_limited',
                            'Metric emit rate limit exceeded',
                            {
                                limit: 'emits_per_minute',
                                retryAfterMs: 60_000,
                            }
                        )
                    )
                }
                if (points + prepared.samples.length > limits.pointsPerHour) {
                    return yield* Effect.fail(
                        new RuntimeAppG03QuotaExceededError(
                            'metrics_emit_rate_limited',
                            'Metric point quota exceeded',
                            {
                                limit: 'points_per_hour',
                                retryAfterMs: 3_600_000,
                            }
                        )
                    )
                }

                const inserted = yield* attemptStore(() =>
                    repository.insertMetricSamples(claims, prepared.samples)
                )
                const duplicates = prepared.samples.length - inserted.accepted
                const result: RuntimeMetricEmitResult = {
                    accepted: inserted.accepted,
                    duplicates,
                    rejected: 0,
                    firstAt: prepared.firstAt.toISOString(),
                    lastAt: prepared.lastAt.toISOString(),
                    receivedAt: now.toISOString(),
                    ...(inserted.sampleIds.length === 0
                        ? {}
                        : { sampleIds: inserted.sampleIds }),
                }
                if (key !== undefined) {
                    const record = yield* attemptStore(() =>
                        repository.insertEmitRequest(claims, {
                            idempotencyKey: key,
                            fingerprint: prepared.fingerprint,
                            requestHash: prepared.requestHash,
                            response: result as unknown as Record<
                                string,
                                unknown
                            >,
                            pointCount: prepared.samples.length,
                            createdAt: now,
                            expiresAt: new Date(
                                now.getTime() + 24 * 60 * 60 * 1000
                            ),
                        })
                    )
                    if (record === null) {
                        const existing = yield* attemptStore(() =>
                            repository.findEmitRequest(claims, key)
                        )
                        if (
                            existing !== null &&
                            existing.requestHash !== prepared.requestHash
                        ) {
                            return yield* Effect.fail(
                                new RuntimeAppG03ConflictError(
                                    'idempotency_conflict',
                                    'This idempotency key was already used with a different metric emit payload'
                                )
                            )
                        }
                    }
                }
                yield* attemptStore(() =>
                    repository.recordAudit(
                        claims,
                        'metrics.emit',
                        'runtime_metric_emit',
                        key ?? null,
                        'allowed',
                        null,
                        {
                            accepted: inserted.accepted,
                            duplicates,
                            rejected: 0,
                            pointCount: prepared.samples.length,
                            names: prepared.names.slice(0, 20),
                        }
                    )
                )
                return result
            })
        }

        stream(
            claims: WorkloadAssertionClaims,
            rawQuery: unknown
        ): ReturnType<RuntimeH05MetricsServiceShape['stream']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeH05MetricsRepository
                const query = yield* attemptSync(
                    () => normalizeMetricStreamQuery(rawQuery),
                    () =>
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_stream_query',
                            'Metric stream query is invalid'
                        )
                )
                const afterCursor =
                    query.after === undefined
                        ? null
                        : decodeMetricStreamCursor(query.after)
                if (query.after !== undefined && afterCursor === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'cursor_invalid',
                            'Metric stream cursor is invalid'
                        )
                    )
                }
                const now = this.now()
                const signal = new MetricStreamSignal(this.backpressureLimit)
                let closeListener: (() => Promise<void>) | null = null
                let closed = false
                const closeOnce = async (): Promise<void> => {
                    if (closed) return
                    closed = true
                    signal.dispose()
                    const close = closeListener
                    closeListener = null
                    if (close !== null) {
                        try {
                            await close()
                        } catch {
                            // Closing a LISTEN connection is best effort.
                        }
                    }
                }
                const repo = repository
                const queryState: NormalizedMetricStreamQuery = query
                const signalRef = signal
                const serviceNow = this.now
                const closeRef = {
                    current: closeOnce,
                }
                async function* events(): AsyncGenerator<RuntimeMetricStreamEvent> {
                    let lastCursor: string | null =
                        afterCursor === null ? null : (queryState.after ?? null)
                    let lastCursorValue: {
                        readonly at: Date
                        readonly id: string
                    } | null =
                        afterCursor === null
                            ? null
                            : {
                                  at: new Date(afterCursor.at),
                                  id: afterCursor.id,
                              }
                    const updateCursor = (row: StreamRow): void => {
                        lastCursor = cursorOfRow(row)
                        lastCursorValue = {
                            at: row.observedAt,
                            id: String(row.id),
                        }
                    }
                    try {
                        if (queryState.follow) {
                            try {
                                closeListener =
                                    await repo.listenMetricSamplesChanges(() =>
                                        signalRef.notify()
                                    )
                            } catch {
                                yield streamErrorEvent(
                                    'metrics_stream_failed',
                                    'Metric stream listener is unavailable',
                                    'listener_unavailable',
                                    true
                                )
                                yield streamEndEvent(
                                    lastCursor ?? '',
                                    'listener_unavailable',
                                    serviceNow()
                                )
                                return
                            }
                        }
                        let initialRows: StreamRow[]
                        try {
                            if (queryState.tail === 0) {
                                if (lastCursorValue === null) {
                                    const latest =
                                        await repo.streamMetricSamples(claims, {
                                            ...(queryState.metric === undefined
                                                ? {}
                                                : {
                                                      metric: queryState.metric,
                                                  }),
                                            ...(queryState.labels === undefined
                                                ? {}
                                                : {
                                                      labels: queryState.labels,
                                                  }),
                                            ...(queryState.since === undefined
                                                ? {}
                                                : { since: queryState.since }),
                                            ...(queryState.until === undefined
                                                ? {}
                                                : { until: queryState.until }),
                                            after: null,
                                            limit: 1,
                                            order: 'tail',
                                        })
                                    const latestRow = latest[latest.length - 1]
                                    if (latestRow !== undefined) {
                                        updateCursor(latestRow as StreamRow)
                                    }
                                }
                                initialRows = []
                            } else {
                                initialRows = await repo.streamMetricSamples(
                                    claims,
                                    {
                                        ...(queryState.metric === undefined
                                            ? {}
                                            : { metric: queryState.metric }),
                                        ...(queryState.labels === undefined
                                            ? {}
                                            : { labels: queryState.labels }),
                                        ...(queryState.since === undefined
                                            ? {}
                                            : { since: queryState.since }),
                                        ...(queryState.until === undefined
                                            ? {}
                                            : { until: queryState.until }),
                                        after: lastCursorValue,
                                        limit: queryState.tail,
                                        order:
                                            lastCursorValue === null
                                                ? 'tail'
                                                : 'after',
                                    }
                                )
                                if (initialRows.length > 0) {
                                    const lastRow = initialRows[
                                        initialRows.length - 1
                                    ] as StreamRow
                                    updateCursor(lastRow)
                                }
                            }
                        } catch {
                            yield streamErrorEvent(
                                'metrics_stream_failed',
                                'Metric stream replay failed',
                                'replay_failed',
                                true
                            )
                            yield streamEndEvent(
                                lastCursor ?? '',
                                'replay_failed',
                                serviceNow()
                            )
                            return
                        }
                        for (const event of sampleEventsForRows(
                            initialRows,
                            queryState
                        )) {
                            yield event
                        }
                        if (!queryState.follow) {
                            yield streamEndEvent(
                                lastCursor ?? '',
                                'follow_disabled',
                                serviceNow()
                            )
                            return
                        }
                        const pageLimit = RUNTIME_H05_METRICS_STREAM_PAGE_LIMIT
                        for (;;) {
                            if (signalRef.isDisposed) return
                            let rows: StreamRow[]
                            try {
                                rows = await repo.streamMetricSamples(claims, {
                                    ...(queryState.metric === undefined
                                        ? {}
                                        : { metric: queryState.metric }),
                                    ...(queryState.labels === undefined
                                        ? {}
                                        : { labels: queryState.labels }),
                                    ...(queryState.since === undefined
                                        ? {}
                                        : { since: queryState.since }),
                                    ...(queryState.until === undefined
                                        ? {}
                                        : { until: queryState.until }),
                                    after: lastCursorValue,
                                    limit: pageLimit,
                                    order: 'after',
                                })
                            } catch {
                                yield streamErrorEvent(
                                    'metrics_stream_failed',
                                    'Metric stream query failed',
                                    'stream_query_failed',
                                    true
                                )
                                yield streamEndEvent(
                                    lastCursor ?? '',
                                    'stream_failed',
                                    serviceNow()
                                )
                                return
                            }
                            if (rows.length > 0) {
                                const lastRow = rows[
                                    rows.length - 1
                                ] as StreamRow
                                updateCursor(lastRow)
                                for (const event of sampleEventsForRows(
                                    rows,
                                    queryState
                                )) {
                                    yield event
                                }
                            }
                            const state = signalRef.consume()
                            if (state.overflow) {
                                yield streamErrorEvent(
                                    'backpressure',
                                    'Metric stream consumer is behind; notifications were coalesced',
                                    'backpressure',
                                    true
                                )
                            }
                            if (signalRef.isDisposed) return
                            if (
                                rows.length < pageLimit &&
                                state.pending === 0
                            ) {
                                await signalRef.wait()
                            }
                        }
                    } finally {
                        await closeRef.current()
                    }
                }
                const iterator = events()
                return iterator
            })
        }

        getScrapeConfig(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeH05MetricsServiceShape['getScrapeConfig']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeH05MetricsRepository
                const row = yield* attemptStore(() =>
                    repository.getScrapeConfig(claims)
                )
                const status = yield* this.providerStatus()
                if (row === null) {
                    return emptyScrapeView(providerFromStatus(status))
                }
                return scrapeViewOf(
                    row,
                    status.available,
                    providerFromStatus(status)
                )
            })
        }

        setScrapeConfig(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): ReturnType<RuntimeH05MetricsServiceShape['setScrapeConfig']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeH05MetricsRepository
                const normalized = yield* attemptSync(
                    () => normalizeScrapeConfigInput(input),
                    () =>
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_scrape_config',
                            'Scrape configuration is invalid'
                        )
                )
                const now = this.now()
                const current = yield* attemptStore(() =>
                    repository.getScrapeConfig(claims)
                )
                let row: RuntimeAppScrapeConfigRow
                if (current === null) {
                    if (
                        normalized.expectedVersion !== undefined &&
                        normalized.expectedVersion !== 0
                    ) {
                        return yield* Effect.fail(
                            scrapeVersionConflict(0, normalized.expectedVersion)
                        )
                    }
                    const authSecretRef =
                        normalized.authSecretRef.kind === 'set'
                            ? normalized.authSecretRef.value
                            : null
                    row = yield* attemptStore(() =>
                        repository.insertScrapeConfig(
                            claims,
                            normalized,
                            authSecretRef,
                            now
                        )
                    )
                } else {
                    if (
                        normalized.expectedVersion !== undefined &&
                        normalized.expectedVersion !== current.version
                    ) {
                        return yield* Effect.fail(
                            scrapeVersionConflict(
                                current.version,
                                normalized.expectedVersion
                            )
                        )
                    }
                    const authSecretPatch =
                        normalized.authSecretRef.kind === 'keep'
                            ? undefined
                            : normalized.authSecretRef.kind === 'clear'
                              ? null
                              : normalized.authSecretRef.value
                    const updated = yield* attemptStore(() =>
                        repository.updateScrapeConfig(
                            claims,
                            current.id,
                            current.version,
                            normalized,
                            authSecretPatch,
                            now
                        )
                    )
                    if (updated === null) {
                        return yield* Effect.fail(
                            scrapeVersionConflict(current.version)
                        )
                    }
                    row = updated
                }
                const providerOutcome = yield* this.applyProvider(
                    claims,
                    normalized,
                    row.authSecretRef !== null
                )
                yield* attemptStore(() =>
                    repository.recordAudit(
                        claims,
                        'metrics.scrapeConfig.set',
                        'runtime_scrape_config',
                        row.id,
                        'allowed',
                        providerOutcome.applied
                            ? null
                            : (providerOutcome.provider.reason ?? null),
                        {
                            enabled: row.enabled,
                            path: row.path,
                            port: row.port,
                            scheme: row.scheme,
                            intervalSeconds: row.intervalSeconds,
                            timeoutMs: row.timeoutMs,
                            version: row.version,
                            applied: providerOutcome.applied,
                            authSecretConfigured: row.authSecretRef !== null,
                        }
                    )
                )
                return scrapeViewOf(
                    row,
                    providerOutcome.applied,
                    providerOutcome.provider
                )
            })
        }

        deleteScrapeConfig(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeH05MetricsServiceShape['deleteScrapeConfig']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeH05MetricsRepository
                const deleted = yield* attemptStore(() =>
                    repository.deleteScrapeConfig(claims)
                )
                if (!deleted) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'scrape_config_not_found',
                            'Scrape configuration is not configured'
                        )
                    )
                }
                yield* Effect.serviceOption(RuntimeAppScrapeProviderPort).pipe(
                    Effect.flatMap((port) =>
                        Option.isSome(port)
                            ? port.value
                                  .remove({ serviceId: claims.serviceId })
                                  .pipe(Effect.catch(() => Effect.void))
                            : Effect.void
                    )
                )
                yield* attemptStore(() =>
                    repository.recordAudit(
                        claims,
                        'metrics.scrapeConfig.delete',
                        'runtime_scrape_config',
                        null,
                        'allowed',
                        null,
                        {}
                    )
                )
                return { deleted: true }
            })
        }
    }
}
