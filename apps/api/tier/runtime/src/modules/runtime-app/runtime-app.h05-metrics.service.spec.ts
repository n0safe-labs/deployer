import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    RuntimeMetricStreamEvent,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { ServiceMetricSampleRow } from '@deployer/schema/global/runtime/metric-sample'
import type { RuntimeAppMetricEmitRequestRow } from '@deployer/schema/global/runtime/runtime-app-h05-metrics'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03QuotaExceededError,
} from './runtime-app.g03.errors'
import {
    RuntimeH05MetricsRepository,
    type RuntimeH05MetricsRepositoryShape,
} from './runtime-app.h05-metrics.repository'
import { RuntimeH05MetricsPayloadTooLargeError } from './runtime-app.h05-metrics.rules'
import {
    RuntimeAppScrapeProviderPort,
    RuntimeH05MetricsService,
    type RuntimeAppScrapeProviderPortShape,
} from './runtime-app.h05-metrics.service'

const NOW = new Date('2026-01-05T00:00:00.000Z')

const claims = (
    overrides: Partial<WorkloadAssertionClaims> = {}
): WorkloadAssertionClaims => ({
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '00000000-0000-4000-8000-000000000101',
    deploymentId: '00000000-0000-4000-8000-000000000102',
    node: 'node_a',
    projectId: '00000000-0000-4000-8000-000000000103',
    organizationId: '00000000-0000-4000-8000-000000000104',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000105',
    scopes: ['metrics.read'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 0,
    exp: 0,
    ...overrides,
})

const baseClaims = claims()

type StoredRow = ServiceMetricSampleRow
type ScrapeRow = {
    id: string
    organizationId: string
    projectId: string | null
    environmentId: string | null
    environment: string | null
    serviceId: string
    deploymentId: string | null
    enabled: boolean
    path: string
    port: number
    scheme: string
    intervalSeconds: number
    timeoutMs: number
    labels: Record<string, string>
    authSecretRef: string | null
    version: number
    createdAt: Date
    updatedAt: Date
}

type AuditCall = {
    action: string
    resourceType: string
    resourceId: string | null
    outcome: string
    reason: string | null | undefined
    metadata: Record<string, unknown> | null | undefined
    claims: WorkloadAssertionClaims
}

type FakeState = {
    rows: StoredRow[]
    emitRequests: RuntimeAppMetricEmitRequestRow[]
    scrapeRows: Map<string, ScrapeRow>
    audits: AuditCall[]
    listeners: (() => void)[]
    listenerClosed: number
    failListen: boolean
    streamCalls: number
    failStreamAfter: number | null
    nextRowId: number
    nextRequestId: number
    nextScrapeId: number
}

function scrapeKey(claims: WorkloadAssertionClaims): string {
    return [
        claims.organizationId,
        claims.serviceId,
        claims.projectId,
        claims.environment,
    ].join(':')
}

function createRepository(overrides: Partial<FakeState> = {}) {
    const state: FakeState = {
        rows: [],
        emitRequests: [],
        scrapeRows: new Map(),
        audits: [],
        listeners: [],
        listenerClosed: 0,
        failListen: false,
        streamCalls: 0,
        failStreamAfter: null,
        nextRowId: 1,
        nextRequestId: 1,
        nextScrapeId: 1,
        ...overrides,
    }
    const repo: RuntimeH05MetricsRepositoryShape = {
        insertMetricSamples: (claims, samples) => {
            const accepted: string[] = []
            for (const sample of samples) {
                const duplicate = state.rows.some(
                    (row) =>
                        row.seriesKey === sample.seriesKey &&
                        row.observedAt.getTime() === sample.observedAt.getTime()
                )
                if (duplicate) continue
                const id = state.nextRowId++
                state.rows.push({
                    id,
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    serviceId: claims.serviceId,
                    environment: claims.environment,
                    seriesKey: sample.seriesKey,
                    source: 'service',
                    metric: sample.metric,
                    kind: sample.kind,
                    value: sample.value,
                    labels: sample.labels,
                    observedAt: sample.observedAt,
                    expiresAt: sample.expiresAt,
                    receivedAt: NOW,
                })
                accepted.push(String(id))
            }
            return Promise.resolve({
                accepted: accepted.length,
                sampleIds: accepted,
            })
        },
        findEmitRequest: (claims, key) =>
            Promise.resolve(
                state.emitRequests.find(
                    (row) =>
                        row.organizationId === claims.organizationId &&
                        row.serviceId === claims.serviceId &&
                        row.idempotencyKey === key
                ) ?? null
            ),
        insertEmitRequest: (claims, record) => {
            if (
                state.emitRequests.some(
                    (row) =>
                        row.organizationId === claims.organizationId &&
                        row.serviceId === claims.serviceId &&
                        row.idempotencyKey === record.idempotencyKey
                )
            ) {
                return Promise.resolve(null)
            }
            const row: RuntimeAppMetricEmitRequestRow = {
                id: `00000000-0000-4000-8000-${String(state.nextRequestId++).padStart(12, '0')}`,
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                idempotencyKey: record.idempotencyKey,
                fingerprint: record.fingerprint,
                requestHash: record.requestHash,
                response: record.response,
                pointCount: record.pointCount,
                createdAt: record.createdAt,
                expiresAt: record.expiresAt,
            }
            state.emitRequests.push(row)
            return Promise.resolve(row)
        },
        countEmitRequestsSince: (claims, since) =>
            Promise.resolve(
                state.emitRequests.filter(
                    (row) =>
                        row.organizationId === claims.organizationId &&
                        row.serviceId === claims.serviceId &&
                        row.createdAt.getTime() >= since.getTime()
                ).length
            ),
        sumEmitPointsSince: (claims, since) =>
            Promise.resolve(
                state.emitRequests
                    .filter(
                        (row) =>
                            row.organizationId === claims.organizationId &&
                            row.serviceId === claims.serviceId &&
                            row.createdAt.getTime() >= since.getTime()
                    )
                    .reduce((sum, row) => sum + row.pointCount, 0)
            ),
        streamMetricSamples: (claims, params) => {
            state.streamCalls += 1
            if (
                state.failStreamAfter !== null &&
                state.streamCalls > state.failStreamAfter
            ) {
                return Promise.reject(new Error('db down'))
            }
            const filtered = state.rows
                .filter((row) => {
                    if (row.organizationId !== claims.organizationId)
                        return false
                    if (row.serviceId !== claims.serviceId) return false
                    if (row.projectId !== claims.projectId) return false
                    if (row.environment !== claims.environment) return false
                    if (row.source !== 'service') return false
                    if (
                        params.metric !== undefined &&
                        row.metric !== params.metric
                    )
                        return false
                    if (params.labels !== undefined) {
                        for (const [key, value] of Object.entries(
                            params.labels
                        )) {
                            if (row.labels[key] !== value) return false
                        }
                    }
                    if (
                        params.since !== undefined &&
                        row.observedAt.getTime() < params.since.getTime()
                    )
                        return false
                    if (
                        params.until !== undefined &&
                        row.observedAt.getTime() > params.until.getTime()
                    )
                        return false
                    if (params.after !== undefined && params.after !== null) {
                        const atMs = row.observedAt.getTime()
                        const cursorMs = params.after.at.getTime()
                        if (atMs < cursorMs) return false
                        if (
                            atMs === cursorMs &&
                            String(row.id) <= params.after.id
                        )
                            return false
                    }
                    return true
                })
                .sort(
                    (left, right) =>
                        left.observedAt.getTime() -
                            right.observedAt.getTime() ||
                        left.id - right.id
                )
            const limit = Math.min(Math.max(params.limit, 1), 500)
            if (params.order === 'tail')
                return Promise.resolve(filtered.slice(-limit))
            return Promise.resolve(filtered.slice(0, limit))
        },
        listenMetricSamplesChanges: (onChange) => {
            if (state.failListen) {
                return Promise.reject(new Error('listen failed'))
            }
            state.listeners.push(onChange)
            let closed = false
            return Promise.resolve(() => {
                if (closed) return Promise.resolve()
                closed = true
                state.listenerClosed += 1
                const index = state.listeners.indexOf(onChange)
                if (index >= 0) state.listeners.splice(index, 1)
                return Promise.resolve()
            })
        },
        getScrapeConfig: (claims) =>
            Promise.resolve(
                state.scrapeRows.get(scrapeKey(claims)) ?? null
            ),
        insertScrapeConfig: (claims, config, authSecretRef, now) => {
            const row: ScrapeRow = {
                id: `00000000-0000-4000-8000-${String(state.nextScrapeId++).padStart(12, '0')}`,
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                enabled: config.enabled,
                path: config.path,
                port: config.port,
                scheme: config.scheme,
                intervalSeconds: config.intervalSeconds,
                timeoutMs: config.timeoutMs,
                labels: config.labels,
                authSecretRef,
                version: 1,
                createdAt: now,
                updatedAt: now,
            }
            state.scrapeRows.set(scrapeKey(claims), row)
            return Promise.resolve(row)
        },
        updateScrapeConfig: (
            claims,
            id,
            expectedVersion,
            config,
            authSecretRef,
            now
        ) => {
            const current = state.scrapeRows.get(scrapeKey(claims))
            if (current === undefined) return Promise.resolve(null)
            if (current.id !== id || current.version !== expectedVersion)
                return Promise.resolve(null)
            const updated: ScrapeRow = {
                ...current,
                enabled: config.enabled,
                path: config.path,
                port: config.port,
                scheme: config.scheme,
                intervalSeconds: config.intervalSeconds,
                timeoutMs: config.timeoutMs,
                labels: config.labels,
                ...(authSecretRef === undefined ? {} : { authSecretRef }),
                version: expectedVersion + 1,
                updatedAt: now,
            }
            state.scrapeRows.set(scrapeKey(claims), updated)
            return Promise.resolve(updated)
        },
        deleteScrapeConfig: (claims) =>
            Promise.resolve(state.scrapeRows.delete(scrapeKey(claims))),
        recordAudit: (
            claims,
            action,
            resourceType,
            resourceId,
            outcome,
            reason,
            metadata
        ) => {
            state.audits.push({
                action,
                resourceType,
                resourceId,
                outcome,
                reason,
                metadata,
                claims,
            })
            return Promise.resolve()
        },
    }
    return { state, repo }
}

type FakeProvider = RuntimeAppScrapeProviderPortShape & {
    readonly applied: unknown[]
    readonly removed: unknown[]
}

function fakeProvider(
    options: {
        readonly available?: boolean
        readonly apply?: RuntimeAppScrapeProviderPortShape['apply']
    } = {}
): FakeProvider {
    const applied: unknown[] = []
    const removed: unknown[] = []
    return {
        applied,
        removed,
        status: () =>
            Effect.succeed(
                options.available === false
                    ? {
                          available: false,
                          status: 'unavailable' as const,
                          dependency: 'metrics-scraper',
                          manualPath: 'Operator -> Runtime -> Metrics',
                          reason: 'scrape_provider_unavailable',
                      }
                    : {
                          available: true,
                          status: 'available' as const,
                          dependency: 'metrics-scraper',
                      }
            ),
        apply:
            options.apply ??
            ((input) => {
                applied.push(input)
                return Effect.succeed({
                    applied: true,
                    status: 'available' as const,
                    dependency: 'metrics-scraper',
                })
            }),
        remove: (input) => {
            removed.push(input)
            return Effect.void
        },
    }
}

function service(options: {
    readonly repo: RuntimeH05MetricsRepositoryShape
    readonly provider?: RuntimeAppScrapeProviderPortShape
    readonly env?: Record<string, string | undefined>
    readonly now?: Date
    readonly backpressureLimit?: number
}) {
    const impl = new RuntimeH05MetricsService.live({
        now: () => options.now ?? NOW,
        env: options.env ?? {},
        ...(options.backpressureLimit === undefined
            ? {}
            : { backpressureLimit: options.backpressureLimit }),
    })
    let context = Context.make(RuntimeH05MetricsRepository, options.repo).pipe(
        Context.add(RuntimeH05MetricsService, impl)
    )
    if (options.provider !== undefined) {
        context = context.pipe(
            Context.add(RuntimeAppScrapeProviderPort, options.provider)
        )
    }
    return {
        impl,
        context: context as Context.Context<
            | RuntimeH05MetricsRepository
            | RuntimeH05MetricsService
            | RuntimeAppScrapeProviderPort
        >,
    }
}

type TestContext = Context.Context<
    | RuntimeH05MetricsRepository
    | RuntimeH05MetricsService
    | RuntimeAppScrapeProviderPort
>

const run = <A, E>(
    effect: Effect.Effect<A, E, unknown>,
    context: TestContext
): Promise<A> =>
    Effect.runPromise(
        Effect.provide(effect, context as never) as Effect.Effect<A, E>
    )

const runFailure = <A, E>(
    effect: Effect.Effect<A, E, unknown>,
    context: TestContext
): Promise<E> => run(Effect.flip(effect), context)

async function collect(
    iterator: AsyncIterableIterator<RuntimeMetricStreamEvent>
): Promise<RuntimeMetricStreamEvent[]> {
    const events: RuntimeMetricStreamEvent[] = []
    for await (const event of iterator) events.push(event)
    return events
}

const basePoint = {
    name: 'http_requests_total',
    kind: 'counter' as const,
    value: 7,
    labels: { route: '/api', method: 'GET' },
    at: NOW.toISOString(),
}

describe('RuntimeH05MetricsService emit', () => {
    it('validates name, labels, value, kind, timestamp skew and batch bounds', async () => {
        const { repo } = createRepository()
        const { impl, context } = service({ repo })
        const cases: unknown[] = [
            { points: [] },
            { points: [{ ...basePoint, name: '1bad' }] },
            { points: [{ ...basePoint, labels: { 'bad key': 'v' } }] },
            { points: [{ ...basePoint, labels: { key: 'v'.repeat(257) } }] },
            {
                points: [
                    {
                        ...basePoint,
                        labels: Object.fromEntries(
                            Array.from({ length: 33 }, (_, i) => [
                                `k${String(i)}`,
                                'v',
                            ])
                        ),
                    },
                ],
            },
            { points: [{ ...basePoint, value: 1e16 }] },
            { points: [{ ...basePoint, kind: 'histogram' }] },
            { points: [{ ...basePoint, at: '2026-01-05T00:06:00.000Z' }] },
            { points: [{ ...basePoint, at: '2026-01-03T00:00:00.000Z' }] },
            { points: Array.from({ length: 501 }, () => basePoint) },
        ]
        for (const body of cases) {
            const failure = await runFailure(
                impl.emit(baseClaims, body),
                context
            )
            expect(
                failure instanceof RuntimeAppG03InvalidArgumentError,
                JSON.stringify(body).slice(0, 120)
            ).toBe(true)
        }
        const huge = {
            points: [
                {
                    ...basePoint,
                    labels: { route: 'x'.repeat(300_000) },
                },
            ],
        }
        const tooLarge = await runFailure(impl.emit(baseClaims, huge), context)
        expect(tooLarge).toBeInstanceOf(RuntimeH05MetricsPayloadTooLargeError)
        expect(
            (await run(impl.getScrapeConfig(baseClaims), context)).configured
        ).toBe(false)
    })

    it('persists service-sourced samples with verified claims scope and audit metadata bounds', async () => {
        const { state, repo } = createRepository()
        const { impl, context } = service({ repo })
        const points = Array.from({ length: 21 }, (_, index) => ({
            ...basePoint,
            name: `metric_${String(index)}`,
            labels: { secretish: `label-value-${String(index)}` },
            at: new Date(NOW.getTime() - index * 1000).toISOString(),
        }))
        const result = await run(
            impl.emit(baseClaims, { points }, null),
            context
        )
        expect(result).toMatchObject({
            accepted: 21,
            duplicates: 0,
            rejected: 0,
            receivedAt: NOW.toISOString(),
        })
        expect(result.sampleIds).toHaveLength(21)
        expect(state.rows).toHaveLength(21)
        for (const row of state.rows) {
            expect(row).toMatchObject({
                organizationId: baseClaims.organizationId,
                projectId: baseClaims.projectId,
                serviceId: baseClaims.serviceId,
                environment: baseClaims.environment,
                source: 'service',
                kind: 'counter',
                value: 7,
            })
            expect(row.seriesKey).toMatch(/^[0-9a-f]{64}$/)
            expect(row.expiresAt.getTime() - row.observedAt.getTime()).toBe(
                48 * 60 * 60 * 1000
            )
            expect(row.receivedAt).toBeInstanceOf(Date)
        }
        expect(state.audits).toHaveLength(1)
        expect(state.audits[0]).toMatchObject({
            action: 'metrics.emit',
            resourceType: 'runtime_metric_emit',
            outcome: 'allowed',
        })
        expect(state.audits[0]?.claims).toEqual(baseClaims)
        const metadata = state.audits[0]?.metadata as {
            names: string[]
            pointCount: number
        }
        expect(metadata.names).toHaveLength(20)
        expect(metadata.pointCount).toBe(21)
        expect(JSON.stringify(metadata)).not.toContain('label-value-')
    })

    it('dedupes identical sample timestamps and replays/conflicts idempotency keys', async () => {
        const { state, repo } = createRepository()
        const { impl, context } = service({ repo })
        const first = await run(
            impl.emit(baseClaims, { points: [basePoint] }, null),
            context
        )
        expect(first.accepted).toBe(1)
        const duplicate = await run(
            impl.emit(baseClaims, { points: [basePoint] }, null),
            context
        )
        expect(duplicate).toMatchObject({ accepted: 0, duplicates: 1 })
        expect(state.rows).toHaveLength(1)

        const body = {
            points: [
                {
                    ...basePoint,
                    at: new Date(NOW.getTime() - 60_000).toISOString(),
                },
            ],
            idempotencyKey: 'emit-key-1',
        }
        const keyed = await run(impl.emit(baseClaims, body, null), context)
        const replay = await run(impl.emit(baseClaims, body, null), context)
        expect(replay).toEqual(keyed)
        expect(state.emitRequests).toHaveLength(1)
        expect(state.rows).toHaveLength(2)

        const conflict = await runFailure(
            impl.emit(
                baseClaims,
                {
                    points: [{ ...basePoint, value: 99 }],
                    idempotencyKey: 'emit-key-1',
                },
                null
            ),
            context
        )
        expect(conflict).toBeInstanceOf(RuntimeAppG03ConflictError)
        expect((conflict as RuntimeAppG03ConflictError).reason).toBe(
            'idempotency_conflict'
        )

        // Header idempotency key works when body omits it.
        const headerKey = await run(
            impl.emit(baseClaims, { points: [basePoint] }, 'header-key'),
            context
        )
        expect(headerKey.accepted).toBe(0)
        expect(state.emitRequests).toHaveLength(2)
    })

    it('enforces emit rate and point quotas with typed 429', async () => {
        const { repo } = createRepository()
        const { impl, context } = service({
            repo,
            env: {
                RUNTIME_APP_METRICS_EMITS_PER_MINUTE: '1',
                RUNTIME_APP_METRICS_POINTS_PER_HOUR: '2',
            },
        })
        await run(
            impl.emit(
                baseClaims,
                { points: [basePoint], idempotencyKey: 'rate-1' },
                null
            ),
            context
        )
        const rateLimited = await runFailure(
            impl.emit(baseClaims, { points: [basePoint] }, null),
            context
        )
        expect(rateLimited).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
        expect((rateLimited as RuntimeAppG03QuotaExceededError).code).toBe(
            'RESOURCE_EXHAUSTED'
        )
        expect((rateLimited as RuntimeAppG03QuotaExceededError).reason).toBe(
            'metrics_emit_rate_limited'
        )

        const pointRepo = createRepository()
        const pointService = service({
            repo: pointRepo.repo,
            env: { RUNTIME_APP_METRICS_POINTS_PER_HOUR: '1' },
        })
        const pointsLimited = await runFailure(
            pointService.impl.emit(
                baseClaims,
                { points: [basePoint, { ...basePoint, name: 'second' }] },
                null
            ),
            pointService.context
        )
        expect(pointsLimited).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
        expect(
            (pointsLimited as RuntimeAppG03QuotaExceededError).details
        ).toMatchObject({
            limit: 'points_per_hour',
        })
    })

    it('isolates streams across organizations, services, projects and environments', async () => {
        const { repo } = createRepository()
        const { impl, context } = service({ repo })
        await run(impl.emit(baseClaims, { points: [basePoint] }, null), context)
        const other = claims({
            organizationId: '00000000-0000-4000-8000-000000000999',
            serviceId: '00000000-0000-4000-8000-000000000998',
            projectId: '00000000-0000-4000-8000-000000000997',
            environment: 'staging',
        })
        const events = await collect(
            await run(impl.stream(other, { follow: false, tail: 10 }), context)
        )
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            type: 'end',
            reason: 'follow_disabled',
        })
    })
})

describe('RuntimeH05MetricsService stream', () => {
    async function seededRepo() {
        const created = createRepository()
        const { impl, context } = service({ repo: created.repo })
        await run(
            impl.emit(
                baseClaims,
                {
                    points: [
                        {
                            name: 'cpu',
                            kind: 'gauge',
                            value: 10,
                            labels: { host: 'a' },
                            at: '2026-01-04T23:59:10.000Z',
                        },
                        {
                            name: 'cpu',
                            kind: 'gauge',
                            value: 20,
                            labels: { host: 'a' },
                            at: '2026-01-04T23:59:20.000Z',
                        },
                        {
                            name: 'mem',
                            kind: 'gauge',
                            value: 5,
                            labels: { host: 'b' },
                            at: '2026-01-04T23:59:30.000Z',
                        },
                    ],
                },
                null
            ),
            context
        )
        return created
    }

    it('replays tail, filters by metric/labels, resumes after cursor and aggregates histogram', async () => {
        const { repo, state } = await seededRepo()
        const { impl, context } = service({ repo })
        const tailed = await collect(
            await run(
                impl.stream(baseClaims, { tail: 2, follow: false }),
                context
            )
        )
        expect(tailed.map((event) => event.type)).toEqual([
            'sample',
            'sample',
            'end',
        ])
        const samples = tailed.filter((event) => event.type === 'sample')
        expect(samples.map((event) => event.sample.metric)).toEqual([
            'cpu',
            'mem',
        ])

        const filtered = await collect(
            await run(
                impl.stream(baseClaims, {
                    metric: 'cpu',
                    labels: JSON.stringify({ host: 'a' }),
                    follow: false,
                    tail: 10,
                }),
                context
            )
        )
        expect(
            filtered.filter((event) => event.type === 'sample')
        ).toHaveLength(2)
        expect(
            filtered.every(
                (event) =>
                    event.type !== 'sample' || event.sample.metric === 'cpu'
            )
        ).toBe(true)

        const firstCursor =
            samples[0]?.type === 'sample' ? samples[0].cursor : ''
        const resumed = await collect(
            await run(
                impl.stream(baseClaims, {
                    after: firstCursor,
                    follow: false,
                    tail: 10,
                }),
                context
            )
        )
        expect(resumed.filter((event) => event.type === 'sample')).toHaveLength(
            1
        )
        expect(
            resumed[0]?.type === 'sample' ? resumed[0].sample.metric : ''
        ).toBe('mem')

        const histogram = await collect(
            await run(
                impl.stream(baseClaims, {
                    mode: 'histogram',
                    bucketSeconds: 60,
                    follow: false,
                    tail: 10,
                }),
                context
            )
        )
        const bucket = histogram[0]
        expect(bucket).toMatchObject({
            type: 'sample',
            histogram: {
                bucketStart: '2026-01-04T23:59:00.000Z',
                min: 5,
                max: 20,
                sum: 35,
                count: 3,
                avg: 35 / 3,
            },
        })

        const invalidCursor = await runFailure(
            impl.stream(baseClaims, { after: 'nope' }),
            context
        )
        expect(invalidCursor).toBeInstanceOf(RuntimeAppG03InvalidArgumentError)
        expect(
            (invalidCursor as RuntimeAppG03InvalidArgumentError).reason
        ).toBe('cursor_invalid')
        expect(state.listenerClosed).toBe(0)
    })

    it('streams live events event-driven, reports backpressure and cleans up on cancel', async () => {
        const { repo, state } = createRepository({
            rows: [
                {
                    id: 1,
                    organizationId: baseClaims.organizationId,
                    projectId: baseClaims.projectId,
                    serviceId: baseClaims.serviceId,
                    environment: baseClaims.environment,
                    seriesKey: 'series-1',
                    source: 'service',
                    metric: 'cpu',
                    kind: 'gauge',
                    value: 1,
                    labels: {},
                    observedAt: new Date(NOW.getTime() - 1000),
                    expiresAt: new Date(NOW.getTime() + 1000),
                    receivedAt: NOW,
                },
            ],
        })
        const { impl, context } = service({
            repo,
            backpressureLimit: 2,
        })
        const iterator = await run(
            impl.stream(baseClaims, { tail: 1, follow: true }),
            context
        )
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value).toMatchObject({
            type: 'sample',
            sample: { metric: 'cpu' },
        })
        expect(state.listeners).toHaveLength(1)

        // Live insert + LISTEN notification wakes without polling.
        state.rows.push({
            ...state.rows[0]!,
            id: 2,
            seriesKey: 'series-2',
            value: 2,
            observedAt: new Date(NOW.getTime() - 500),
        })
        state.listeners[0]?.()
        const second = await iterator.next()
        expect(second.done).toBe(false)
        expect(second.value).toMatchObject({
            type: 'sample',
            sample: { value: 2 },
        })

        // Overflow the bounded wake signal while the consumer is paused.
        state.listeners[0]?.()
        state.listeners[0]?.()
        state.listeners[0]?.()
        const third = await iterator.next()
        expect(third.done).toBe(false)
        expect(third.value).toMatchObject({
            type: 'error',
            code: 'backpressure',
            retryable: true,
        })

        await iterator.return?.()
        expect(state.listenerClosed).toBe(1)
        expect(state.listeners).toHaveLength(0)
    })

    it('emits typed error/end events for listener and mid-stream failures', async () => {
        const seeded = await seededRepo()
        const failing = createRepository({
            rows: seeded.state.rows,
            failListen: true,
        })
        const { impl, context } = service({ repo: failing.repo })
        const iterator = await run(
            impl.stream(baseClaims, { tail: 1, follow: true }),
            context
        )
        const events = await collect(iterator)
        expect(events[0]).toMatchObject({
            type: 'error',
            code: 'metrics_stream_failed',
            reason: 'listener_unavailable',
            retryable: true,
        })
        expect(events[1]).toMatchObject({
            type: 'end',
            reason: 'listener_unavailable',
        })

        const midFail = createRepository({
            rows: seeded.state.rows,
            failStreamAfter: 1,
        })
        const mid = service({ repo: midFail.repo })
        const midIterator = await run(
            mid.impl.stream(baseClaims, { tail: 1, follow: true }),
            mid.context
        )
        const midEvents = await collect(midIterator)
        expect(midEvents[0]).toMatchObject({ type: 'sample' })
        expect(midEvents[1]).toMatchObject({
            type: 'error',
            code: 'metrics_stream_failed',
            reason: 'stream_query_failed',
            retryable: true,
        })
        expect(midEvents[2]).toMatchObject({
            type: 'end',
            reason: 'stream_failed',
        })
        expect(midFail.state.listenerClosed).toBe(1)
    })
})

describe('RuntimeH05MetricsService scrape config', () => {
    const validInput = {
        enabled: true,
        path: '/metrics',
        port: 9090,
        scheme: 'http',
        intervalSeconds: 15,
        timeoutMs: 5000,
        labels: { env: 'prod' },
        authSecretRef: 'secret-ref://metrics/token-1234',
    } as const

    it('validates input and returns honest unconfigured defaults', async () => {
        const { repo } = createRepository()
        const { impl, context } = service({ repo })
        const view = await run(impl.getScrapeConfig(baseClaims), context)
        expect(view).toMatchObject({
            configured: false,
            source: 'none',
            applied: false,
            authSecretConfigured: false,
            authSecretRefMasked: null,
            version: 0,
        })
        expect(view.provider.available).toBe(false)
        for (const bad of [
            { ...validInput, path: 'metrics' },
            { ...validInput, path: '/../etc' },
            { ...validInput, port: 70000 },
            { ...validInput, intervalSeconds: 0 },
            { ...validInput, timeoutMs: 10 },
            { ...validInput, scheme: 'ftp' },
        ]) {
            const failure = await runFailure(
                impl.setScrapeConfig(baseClaims, bad),
                context
            )
            expect(failure).toBeInstanceOf(RuntimeAppG03InvalidArgumentError)
        }
    })

    it('persists config, masks the auth ref, reports honest refusal and audits without raw ref', async () => {
        const { repo, state } = createRepository()
        const { impl, context } = service({ repo })
        const view = await run(
            impl.setScrapeConfig(baseClaims, validInput),
            context
        )
        expect(view).toMatchObject({
            configured: true,
            enabled: true,
            path: '/metrics',
            port: 9090,
            scheme: 'http',
            intervalSeconds: 15,
            timeoutMs: 5000,
            labels: { env: 'prod' },
            authSecretConfigured: true,
            source: 'runtime-app',
            version: 1,
            applied: false,
        })
        expect(view.authSecretRefMasked).toBe('****1234')
        expect(JSON.stringify(view)).not.toContain(
            'secret-ref://metrics/token-1234'
        )
        expect(view.provider).toMatchObject({
            available: false,
            status: 'refused',
            reason: 'scrape_provider_unavailable',
            dependency: 'metrics-scraper',
        })
        expect(view.provider.manualPath).toContain('Scrape')
        expect(state.scrapeRows.size).toBe(1)
        expect(state.audits).toHaveLength(1)
        expect(state.audits[0]).toMatchObject({
            action: 'metrics.scrapeConfig.set',
            resourceType: 'runtime_scrape_config',
            outcome: 'allowed',
        })
        expect(JSON.stringify(state.audits[0]?.metadata)).not.toContain(
            'secret-ref://'
        )

        // Omitted authSecretRef keeps the stored ref; null/empty clears it.
        const kept = await run(
            impl.setScrapeConfig(baseClaims, {
                ...validInput,
                authSecretRef: undefined,
            }),
            context
        )
        expect(kept.authSecretConfigured).toBe(true)
        expect(kept.version).toBe(2)
        const cleared = await run(
            impl.setScrapeConfig(baseClaims, {
                ...validInput,
                authSecretRef: null,
            }),
            context
        )
        expect(cleared.authSecretConfigured).toBe(false)
        expect(cleared.authSecretRefMasked).toBeNull()
        const clearedEmpty = await run(
            impl.setScrapeConfig(baseClaims, {
                ...validInput,
                authSecretRef: '   ',
            }),
            context
        )
        expect(clearedEmpty.authSecretConfigured).toBe(false)
    })

    it('applies through a fake provider when available', async () => {
        const { repo } = createRepository()
        const provider = fakeProvider()
        const { impl, context } = service({ repo, provider })
        const view = await run(
            impl.setScrapeConfig(baseClaims, validInput),
            context
        )
        expect(view.applied).toBe(true)
        expect(view.provider).toMatchObject({
            available: true,
            status: 'available',
            dependency: 'metrics-scraper',
        })
        expect(provider.applied).toEqual([
            {
                serviceId: baseClaims.serviceId,
                enabled: true,
                path: '/metrics',
                port: 9090,
                scheme: 'http',
                intervalSeconds: 15,
                timeoutMs: 5000,
                labels: { env: 'prod' },
                authSecretConfigured: true,
            },
        ])
        const got = await run(impl.getScrapeConfig(baseClaims), context)
        expect(got).toMatchObject({
            configured: true,
            applied: true,
            provider: { available: true, status: 'available' },
        })
    })

    it('enforces optimistic version conflicts, delete semantics and tenant isolation', async () => {
        const { repo, state } = createRepository()
        const { impl, context } = service({ repo })
        const created = await run(
            impl.setScrapeConfig(baseClaims, validInput),
            context
        )
        expect(created.version).toBe(1)
        const stale = await runFailure(
            impl.setScrapeConfig(baseClaims, {
                ...validInput,
                expectedVersion: 0,
            }),
            context
        )
        expect(stale).toBeInstanceOf(RuntimeAppG03ConflictError)
        expect((stale as RuntimeAppG03ConflictError).reason).toBe(
            'scrape_config_version_conflict'
        )
        expect((stale as RuntimeAppG03ConflictError).details).toMatchObject({
            currentVersion: 1,
        })
        const updated = await run(
            impl.setScrapeConfig(baseClaims, {
                ...validInput,
                port: 9191,
                expectedVersion: 1,
            }),
            context
        )
        expect(updated.version).toBe(2)
        expect(updated.port).toBe(9191)

        // New tenant cannot see or delete another tenant's config.
        const other = claims({
            organizationId: '00000000-0000-4000-8000-000000000999',
        })
        const otherView = await run(impl.getScrapeConfig(other), context)
        expect(otherView.configured).toBe(false)
        const missing = await runFailure(
            impl.deleteScrapeConfig(other),
            context
        )
        expect(missing).toBeInstanceOf(RuntimeAppG03NotFoundError)
        expect(state.scrapeRows.size).toBe(1)

        const deleted = await run(impl.deleteScrapeConfig(baseClaims), context)
        expect(deleted).toEqual({ deleted: true })
        expect(state.scrapeRows.size).toBe(0)
        const secondDelete = await runFailure(
            impl.deleteScrapeConfig(baseClaims),
            context
        )
        expect(secondDelete).toBeInstanceOf(RuntimeAppG03NotFoundError)
        expect(state.audits.map((audit) => audit.action)).toContain(
            'metrics.scrapeConfig.delete'
        )
    })
})
