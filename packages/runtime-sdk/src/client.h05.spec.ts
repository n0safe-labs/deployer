import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { FakeRuntimeAgent } from './testing/fake-agent'
import { unixSocketFetch } from './transport/unix-fetch'

import {
    RUNTIME_IF_MODIFIED_SINCE_HEADER,
    RUNTIME_IF_NONE_MATCH_HEADER,
    RuntimeHttpError,
    RuntimeStreamError,
} from './index'

import type {
    RuntimeConfigHistoryPage,
    RuntimeConfigWatchPollResponse,
    RuntimeFlagEvaluateBatchOutput,
    RuntimeFlagHistoryPage,
    RuntimeFlagWatchPollResponse,
    RuntimeLogTailEvent,
    RuntimeMetricEmitResult,
    RuntimeMetricStreamEvent,
} from './index'

const TOKEN = 'tok_app_full'
const FIXED_GENERATED_AT = '2026-01-02T00:00:00.000Z'

const agents: FakeRuntimeAgent[] = []
const clients: RuntimeClient[] = []
const transports: ReturnType<typeof unixSocketFetch>[] = []

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    clients.length = 0
    for (const transport of transports) transport.close()
    transports.length = 0
    await Promise.all(agents.map((agent) => agent.close()))
    agents.length = 0
})

async function startAgent(
    options: Parameters<typeof FakeRuntimeAgent.start>[0] = {}
): Promise<FakeRuntimeAgent> {
    const agent = await FakeRuntimeAgent.start(options)
    agents.push(agent)
    return agent
}

function makeClient(
    agent: FakeRuntimeAgent,
    options: Partial<ConstructorParameters<typeof RuntimeClient>[0]> = {}
): RuntimeClient {
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token: TOKEN,
        ...options,
    })
    clients.push(client)
    return client
}

function makeClientWithHeaders(
    agent: FakeRuntimeAgent,
    extraHeaders: Readonly<Record<string, string>>,
    token = TOKEN
): RuntimeClient {
    const transport = unixSocketFetch({ socketPath: agent.socketPath })
    transports.push(transport)
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token,
        fetch: (url, init) => {
            const headers = new Headers(init.headers)
            for (const [name, value] of Object.entries(extraHeaders)) {
                headers.set(name, value)
            }
            return transport(url, { ...init, headers })
        },
    })
    clients.push(client)
    return client
}

function lastRequest(
    agent: FakeRuntimeAgent,
    method: string,
    pathname: string
): FakeRuntimeAgent['requests'][number] | undefined {
    return agent.requests
        .filter(
            (request) =>
                request.method === method &&
                new URL(request.url, 'http://deployer').pathname === pathname
        )
        .at(-1)
}

function queryOf(
    request: FakeRuntimeAgent['requests'][number] | undefined
): URLSearchParams {
    return new URL(String(request?.url), 'http://deployer').searchParams
}

function reasonOf(error: unknown): unknown {
    return typeof error === 'object' && error !== null
        ? (error as { readonly body?: { readonly reason?: unknown } }).body
              ?.reason
        : undefined
}

async function expectHttpError(
    promise: Promise<unknown>,
    status: number,
    code: string,
    reason?: string
): Promise<RuntimeHttpError> {
    const error = await promise.catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(RuntimeHttpError)
    if (!(error instanceof RuntimeHttpError)) throw error
    expect(error.status).toBe(status)
    expect(error.code).toBe(code)
    if (reason !== undefined) expect(reasonOf(error)).toBe(reason)
    return error
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
    const result: T[] = []
    for await (const item of iterable) result.push(item)
    return result
}

type RecordedRequest = {
    readonly method: string
    readonly url: string
    readonly body: string | undefined
}

function makeRecordingClient(agent: FakeRuntimeAgent): {
    readonly client: RuntimeClient
    readonly recorded: RecordedRequest[]
} {
    const transport = unixSocketFetch({ socketPath: agent.socketPath })
    transports.push(transport)
    const recorded: RecordedRequest[] = []
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token: TOKEN,
        fetch: async (url, init) => {
            const rawBody = init.body
            recorded.push({
                method: init.method ?? 'GET',
                url,
                body:
                    typeof rawBody === 'string'
                        ? rawBody
                        : rawBody instanceof Uint8Array
                          ? new TextDecoder().decode(rawBody)
                          : undefined,
            })
            return transport(url, init)
        },
    })
    clients.push(client)
    return { client, recorded }
}

describe('H05 runtime SDK surface', () => {
    it('streams logs.tail with query serialization, events and cursor resume', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const seenIds: string[] = []

        const events = await collect(
            client.logs.tail(
                {
                    mode: 'text',
                    level: 'info',
                    stream: 'stdout',
                    text: 'second',
                    fields: 'container.name',
                    after: 'tail_1',
                    since: new Date('2026-01-01T00:00:00.000Z'),
                    until: '2026-01-01T00:00:04.000Z',
                    tail: 1,
                    follow: false,
                    maxBuffer: 50,
                },
                { onEventId: (id) => seenIds.push(id) }
            )
        )
        expect(events.map((event) => event.type)).toEqual(['line', 'end'])
        const lineEvent = events[0]
        expect(lineEvent).toMatchObject({
            type: 'line',
            line: {
                id: 'cur_4',
                cursor: 'tail_4',
                source: 'docker',
                stream: 'stdout',
                level: 'info',
                format: 'text',
                message: 'second info',
            },
        })
        expect(events[1]).toMatchObject({
            type: 'end',
            cursor: 'tail_4',
            reason: 'until_reached',
            at: FIXED_GENERATED_AT,
        })
        expect(seenIds).toContain('tail_4')

        const request = lastRequest(agent, 'GET', '/api/v1/logs/tail')
        expect(request?.headers.authorization).toBe(`Bearer ${TOKEN}`)
        expect(request?.headers['x-deployer-runtime-version']).toBe('1')
        expect(request?.headers['last-event-id']).toBe('tail_1')
        const query = queryOf(request)
        expect(query.get('mode')).toBe('text')
        expect(query.get('level')).toBe('info')
        expect(query.get('stream')).toBe('stdout')
        expect(query.get('text')).toBe('second')
        expect(query.get('fields')).toBe('container.name')
        expect(query.get('after')).toBe('tail_1')
        expect(query.get('since')).toBe('2026-01-01T00:00:00.000Z')
        expect(query.get('until')).toBe('2026-01-01T00:00:04.000Z')
        expect(query.get('tail')).toBe('1')
        expect(query.get('follow')).toBe('false')
        expect(query.get('maxBuffer')).toBe('50')

        const resumed = await collect(
            client.logs.tail({ follow: false }, { lastEventId: 'tail_2' })
        )
        expect(
            resumed
                .filter(
                    (
                        event
                    ): event is Extract<
                        RuntimeLogTailEvent,
                        { type: 'line' }
                    > => event.type === 'line'
                )
                .map((event) => event.line.cursor)
        ).toEqual(['tail_3', 'tail_4'])
        const resumedRequest = lastRequest(agent, 'GET', '/api/v1/logs/tail')
        expect(queryOf(resumedRequest).get('after')).toBe('tail_2')
        expect(resumedRequest?.headers['last-event-id']).toBe('tail_2')
    })

    it('surfaces logs.tail error events, auth errors and abort/cancel/backpressure', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const errorClient = makeClientWithHeaders(agent, {
            'x-deployer-test-case': 'stream-error',
        })
        const events = await collect(
            errorClient.logs.tail({
                mode: 'text',
                level: 'info',
                follow: false,
                tail: 1,
            })
        )
        expect(events.map((event) => event.type)).toEqual(['line', 'error'])
        expect(events[1]).toMatchObject({
            type: 'error',
            code: 'log_stream_failed',
            reason: 'source_stream_failed',
            retryable: true,
        })

        await expectHttpError(
            collect(client.logs.tail({ after: 'bad' })),
            400,
            'INVALID_ARGUMENT',
            'invalid_cursor'
        )

        const limited = makeClient(agent, { token: 'tok_limited' })
        await expectHttpError(
            collect(limited.logs.tail({ follow: false })),
            403,
            'PERMISSION_DENIED'
        )

        const stream = client.logs.tail({ follow: false })
        const iterator = stream[Symbol.asyncIterator]()
        await expect(iterator.next()).resolves.toMatchObject({ done: false })
        await expect(iterator.return?.()).resolves.toEqual({
            value: undefined,
            done: true,
        })

        const aborted = new AbortController()
        aborted.abort()
        const abortedError = await collect(
            client.logs.tail({ follow: false }, { signal: aborted.signal })
        ).catch((reason: unknown) => reason)
        expect(abortedError).toMatchObject({ kind: 'aborted' })

        const manyLines = Array.from({ length: 30 }, (_, index) => ({
            id: `cur_${String(index + 1)}`,
            containerId: 'cid_conformance',
            containerName: 'web',
            at: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`,
            stream: 'stdout' as const,
            level: 'info' as const,
            text: `line ${String(index)}`,
        }))
        const slowAgent = await startAgent({ logLines: manyLines })
        const slowClient = makeClient(slowAgent)
        const slowStream = slowClient.logs.tail(
            { follow: false, tail: 30 },
            { maxBufferEvents: 2, maxBufferBytes: 1024 }
        )
        const slowIterator = slowStream[Symbol.asyncIterator]()
        await new Promise((resolve) => setTimeout(resolve, 100))
        const slowError = await slowIterator.next().then(
            () => undefined,
            (reason: unknown) => reason
        )
        expect(slowError).toBeInstanceOf(RuntimeStreamError)
        if (slowError instanceof RuntimeStreamError) {
            expect(slowError.reason).toBe('slow_consumer')
        }
    })

    it('emits metrics with idempotency and streams sample/histogram/error/resume', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const emitInput = {
            points: [
                {
                    name: 'http_requests_total',
                    kind: 'counter' as const,
                    value: 3,
                    labels: { route: '/orders' },
                    at: '2026-01-01T00:00:01.000Z',
                },
                {
                    name: 'container.cpu',
                    kind: 'gauge' as const,
                    value: 0.5,
                },
            ],
        }
        const emitted: RuntimeMetricEmitResult = await client.metrics.emit(
            emitInput,
            { idempotencyKey: 'idem-metrics-emit' }
        )
        expect(emitted).toEqual({
            accepted: 2,
            duplicates: 0,
            rejected: 0,
            firstAt: '2026-01-01T00:00:01.000Z',
            lastAt: FIXED_GENERATED_AT,
            receivedAt: FIXED_GENERATED_AT,
            sampleIds: ['ms_emit_1', 'ms_emit_2'],
        })
        const emitRequest = lastRequest(agent, 'POST', '/api/v1/metrics/emit')
        expect(emitRequest?.headers['idempotency-key']).toBe(
            'idem-metrics-emit'
        )
        await expect(
            client.metrics.emit(emitInput, {
                idempotencyKey: 'idem-metrics-emit',
            })
        ).resolves.toEqual(emitted)
        await expectHttpError(
            client.metrics.emit(
                {
                    points: [
                        { name: 'container.cpu', kind: 'gauge', value: 1 },
                    ],
                },
                { idempotencyKey: 'idem-metrics-emit' }
            ),
            409,
            'CONFLICT',
            'idempotency_conflict'
        )
        await expectHttpError(
            client.metrics.emit({ points: [] }),
            400,
            'INVALID_ARGUMENT',
            'invalid_metric_emit_input'
        )

        const seenIds: string[] = []
        const streamed = await collect(
            client.metrics.stream(
                { metric: 'container.cpu', tail: 2 },
                { onEventId: (id) => seenIds.push(id) }
            )
        )
        expect(streamed.map((event) => event.type)).toEqual([
            'sample',
            'sample',
            'end',
        ])
        expect(streamed[0]).toMatchObject({
            type: 'sample',
            sample: {
                id: 'ms_1',
                metric: 'container.cpu',
                value: 0.25,
                labels: { container: 'web' },
            },
        })
        expect(streamed[2]).toMatchObject({
            type: 'end',
            reason: 'completed',
            at: FIXED_GENERATED_AT,
        })
        expect(seenIds.length).toBeGreaterThanOrEqual(2)
        const streamRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/metrics/stream'
        )
        expect(queryOf(streamRequest).get('metric')).toBe('container.cpu')
        expect(queryOf(streamRequest).get('tail')).toBe('2')

        const firstSample = streamed[0]
        const resumeCursor =
            firstSample?.type === 'sample' ? firstSample.cursor : ''
        const resumed = await collect(
            client.metrics.stream({ after: resumeCursor })
        )
        expect(
            resumed
                .filter(
                    (
                        event
                    ): event is Extract<
                        RuntimeMetricStreamEvent,
                        { type: 'sample' }
                    > => event.type === 'sample'
                )
                .map((event) => event.sample.id)
        ).toEqual(['ms_2', 'ms_3'])
        const resumeRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/metrics/stream'
        )
        expect(queryOf(resumeRequest).get('after')).toBe(resumeCursor)
        expect(resumeRequest?.headers['last-event-id']).toBe(resumeCursor)

        const histogram = await collect(
            client.metrics.stream({
                metric: 'container.cpu',
                tail: 1,
                mode: 'histogram',
            })
        )
        expect(histogram[0]).toMatchObject({
            type: 'sample',
            histogram: {
                bucketStart: '2026-01-01T00:00:02.000Z',
                min: 0.5,
                max: 0.5,
                avg: 0.5,
                sum: 0.5,
                count: 1,
            },
        })

        const errorClient = makeClientWithHeaders(agent, {
            'x-deployer-test-case': 'stream-error',
        })
        const errored = await collect(errorClient.metrics.stream({ tail: 1 }))
        expect(errored.map((event) => event.type)).toEqual(['sample', 'error'])
        expect(errored[1]).toMatchObject({
            type: 'error',
            code: 'metrics_stream_failed',
            retryable: true,
        })
        await expectHttpError(
            collect(client.metrics.stream({ after: 'bad' })),
            400,
            'INVALID_ARGUMENT',
            'invalid_cursor'
        )

        const stream = client.metrics.stream({ tail: 1 })
        const iterator = stream[Symbol.asyncIterator]()
        await expect(iterator.next()).resolves.toMatchObject({ done: false })
        await expect(iterator.return?.()).resolves.toEqual({
            value: undefined,
            done: true,
        })
    })

    it('gets, sets and deletes metrics scrape config with version conflicts', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const initial = await client.metrics.scrapeConfig.get()
        expect(initial).toMatchObject({
            configured: false,
            enabled: false,
            path: '/metrics',
            port: 0,
            version: 0,
            updatedAt: null,
            source: 'none',
            applied: false,
            provider: {
                available: false,
                status: 'unavailable',
                dependency: 'metrics-scraper',
                reason: 'scrape_provider_unavailable',
            },
        })
        expect(
            lastRequest(agent, 'GET', '/api/v1/metrics/scrape-config')?.method
        ).toBe('GET')

        const refusedClient = makeClientWithHeaders(agent, {
            'x-deployer-test-case': 'provider-refused',
        })
        await expect(
            refusedClient.metrics.scrapeConfig.get()
        ).resolves.toMatchObject({
            provider: { status: 'refused', reason: 'scrape_provider_refused' },
        })

        const setInput = {
            enabled: true,
            path: '/metrics',
            port: 9090,
            scheme: 'http' as const,
            intervalSeconds: 15,
            timeoutMs: 5000,
            labels: { service: 'svc_conformance' },
            authSecretRef: 'secret:SCRAPE_TOKEN',
            expectedVersion: 0,
        }
        const updated = await client.metrics.scrapeConfig.set(setInput, {
            idempotencyKey: 'idem-scrape-set',
        })
        expect(updated).toMatchObject({
            configured: true,
            enabled: true,
            path: '/metrics',
            port: 9090,
            scheme: 'http',
            intervalSeconds: 15,
            timeoutMs: 5000,
            labels: { service: 'svc_conformance' },
            authSecretConfigured: true,
            authSecretRefMasked: '***',
            version: 1,
            updatedAt: FIXED_GENERATED_AT,
            source: 'runtime-app',
            applied: false,
            provider: { status: 'unavailable' },
        })
        const setRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/metrics/scrape-config'
        )
        expect(setRequest?.headers['idempotency-key']).toBe('idem-scrape-set')
        await expect(
            client.metrics.scrapeConfig.set(setInput, {
                idempotencyKey: 'idem-scrape-set',
            })
        ).resolves.toEqual(updated)
        await expectHttpError(
            client.metrics.scrapeConfig.set({
                ...setInput,
                expectedVersion: 0,
            }),
            409,
            'CONFLICT',
            'version_conflict'
        )

        const deleted = await client.metrics.scrapeConfig.delete({
            idempotencyKey: 'idem-scrape-delete',
        })
        expect(deleted).toEqual({ deleted: true })
        const deleteRequest = lastRequest(
            agent,
            'DELETE',
            '/api/v1/metrics/scrape-config'
        )
        expect(deleteRequest?.headers['idempotency-key']).toBe(
            'idem-scrape-delete'
        )
        await expect(client.metrics.scrapeConfig.get()).resolves.toMatchObject({
            configured: false,
            version: 0,
        })

        const limited = makeClient(agent, { token: 'tok_limited' })
        await expectHttpError(
            limited.metrics.scrapeConfig.set(setInput),
            403,
            'PERMISSION_DENIED'
        )
        await expectHttpError(
            limited.metrics.scrapeConfig.delete(),
            403,
            'PERMISSION_DENIED'
        )
    })

    it('lists and runs metrics collectors with path encoding and idempotency', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const listed = await client.metricsCollectors.list()
        expect(listed.collectors.map((collector) => collector.id)).toEqual([
            'metric-history',
            'kubernetes-logs',
            'kubernetes-metrics',
            'nomad-logs',
            'nomad-metrics',
        ])
        expect(listed.generatedAt).toBe(FIXED_GENERATED_AT)
        expect(
            lastRequest(agent, 'GET', '/api/v1/metrics/collectors')?.method
        ).toBe('GET')

        const runInput = { at: '2026-01-01T12:00:00.000Z' }
        const result = await client.metricsCollectors.run(
            'metric-history',
            runInput,
            { idempotencyKey: 'idem-collector-run' }
        )
        expect(result).toMatchObject({
            run: {
                id: '00000000-0000-4000-8000-000000000c01',
                status: 'succeeded',
                startedAt: '2026-01-01T12:00:00.000Z',
                finishedAt: FIXED_GENERATED_AT,
                counts: { samples: 12, rollups: 3, pruned: 0 },
                error: null,
                refusalReason: null,
                dependency: null,
            },
            collector: {
                id: 'metric-history',
                availability: 'available',
                lastRun: {
                    status: 'succeeded',
                    counts: { samples: 12, rollups: 3, pruned: 0 },
                },
            },
        })
        const runRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/metrics/collectors/metric-history/run'
        )
        expect(runRequest?.headers['idempotency-key']).toBe(
            'idem-collector-run'
        )
        await expect(
            client.metricsCollectors.run('metric-history', runInput, {
                idempotencyKey: 'idem-collector-run',
            })
        ).resolves.toEqual(result)
        await expectHttpError(
            client.metricsCollectors.run(
                'metric-history',
                { at: '2026-01-01T13:00:00.000Z' },
                { idempotencyKey: 'idem-collector-run' }
            ),
            409,
            'CONFLICT',
            'idempotency_conflict'
        )

        const refused = await client.metricsCollectors.run('kubernetes-logs')
        expect(refused.run).toMatchObject({
            id: '00000000-0000-4000-8000-000000000c02',
            status: 'refused',
            refusalReason: 'collector_dependency_missing',
            dependency: 'kubernetes-cluster',
        })
        await expectHttpError(
            client.metricsCollectors.run('unknown'),
            400,
            'INVALID_ARGUMENT',
            'invalid_collector_id'
        )
        const encoded = client.metricsCollectors
            .run('metric-history ')
            .catch((reason: unknown) => reason)
        await expect(encoded).resolves.toBeInstanceOf(RuntimeHttpError)
        const encodedRequest = agent.requests
            .filter((request) =>
                request.url.includes('/api/v1/metrics/collectors/')
            )
            .at(-1)
        expect(encodedRequest?.url).toContain('metric-history%20/run')

        const limited = makeClient(agent, { token: 'tok_limited' })
        await expectHttpError(
            limited.metricsCollectors.list(),
            403,
            'PERMISSION_DENIED'
        )
        await expectHttpError(
            limited.metricsCollectors.run('metric-history'),
            403,
            'PERMISSION_DENIED'
        )
    })

    it('queries access-log sources and source filters', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const sources = await client.accessLog.sources()
        expect(sources.sources.map((source) => source.source)).toEqual([
            'traefik',
            'docker',
            'kubernetes',
            'nomad',
        ])
        expect(sources.sources).toEqual([
            expect.objectContaining({
                source: 'traefik',
                available: true,
                status: 'available',
                eventCount: 1,
            }),
            expect.objectContaining({
                source: 'docker',
                available: false,
                status: 'unavailable',
            }),
            expect.objectContaining({
                source: 'kubernetes',
                available: false,
                status: 'refused',
            }),
            expect.objectContaining({
                source: 'nomad',
                available: false,
                status: 'refused',
            }),
        ])
        expect(sources.generatedAt).toBe(FIXED_GENERATED_AT)
        expect(
            lastRequest(agent, 'GET', '/api/v1/access-log/sources')?.method
        ).toBe('GET')

        const filtered = await client.accessLog.query({ source: 'docker' })
        expect(filtered.totalRequests).toBe(0)
        expect(filtered.sampleCount).toBe(0)
        expect(filtered.events).toEqual([])
        expect(filtered.sources).toHaveLength(4)
        const queryRequest = lastRequest(agent, 'GET', '/api/v1/access-log')
        expect(queryOf(queryRequest).get('source')).toBe('docker')

        const traefik = await client.accessLog.query({ source: 'traefik' })
        expect(traefik.totalRequests).toBe(1)
        expect(traefik.events).toHaveLength(1)

        const limited = makeClient(agent, { token: 'tok_limited' })
        await expectHttpError(
            limited.accessLog.sources(),
            403,
            'PERMISSION_DENIED'
        )
    })

    it('reads config history/watchPoll with conditional headers and typed 304', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const page: RuntimeConfigHistoryPage = await client.config.history({
            limit: 1,
        })
        expect(page.events).toHaveLength(1)
        expect(page.events[0]).toMatchObject({
            revision: 'rev_conformance_0',
            cursor: 'wcur_config_0001',
            sequence: 1,
            changedKeys: ['LOG_LEVEL'],
        })
        expect(page.nextCursor).toBe('wcur_config_0001')
        expect(page.hasMore).toBe(true)
        expect(
            queryOf(lastRequest(agent, 'GET', '/api/v1/config/history')).get(
                'limit'
            )
        ).toBe('1')

        const secondPage = await client.config.history({
            after: 'wcur_config_0001',
        })
        expect(secondPage.events.map((event) => event.sequence)).toEqual([2])
        expect(secondPage.nextCursor).toBeNull()
        expect(secondPage.hasMore).toBe(false)
        await expectHttpError(
            client.config.history({ after: 'bad' }),
            400,
            'INVALID_ARGUMENT',
            'invalid_cursor'
        )
        await expectHttpError(
            client.config.history({ after: 'wcur_config_0000' }),
            412,
            'FAILED_PRECONDITION',
            'cursor_expired'
        )

        const poll: RuntimeConfigWatchPollResponse =
            await client.config.watchPoll()
        expect(poll).toMatchObject({
            httpStatus: 200,
            notModified: false,
            timedOut: false,
            cursor: 'wcur_config_0002',
            revision: 'rev_conformance_1',
            etag: 'cfg_conformance_1',
            lastModified: '2026-01-01T00:00:00.000Z',
            changedKeys: ['logLevel'],
        })
        expect(poll.event?.sequence).toBe(2)
        expect(poll.snapshot?.revision).toBe('rev_conformance_1')

        const notModified = await client.config.watchPoll(
            { waitMs: 5 },
            { ifNoneMatch: 'cfg_conformance_1' }
        )
        expect(notModified).toMatchObject({
            httpStatus: 304,
            notModified: true,
            timedOut: true,
            cursor: 'wcur_config_0002',
            revision: 'rev_conformance_1',
            etag: 'cfg_conformance_1',
        })
        const pollRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/config/watch/poll'
        )
        expect(pollRequest?.headers[RUNTIME_IF_NONE_MATCH_HEADER]).toBe(
            'cfg_conformance_1'
        )
        expect(queryOf(pollRequest).get('waitMs')).toBe('5')

        const modifiedSince = await client.config.watchPoll(
            {},
            {
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
                headers: { 'x-custom-header': 'custom-value' },
            }
        )
        expect(modifiedSince.notModified).toBe(true)
        const modifiedRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/config/watch/poll'
        )
        expect(modifiedRequest?.headers[RUNTIME_IF_MODIFIED_SINCE_HEADER]).toBe(
            'Thu, 01 Jan 2026 00:00:00 GMT'
        )
        expect(modifiedRequest?.headers['x-custom-header']).toBe('custom-value')

        const queryConditional = await client.config.watchPoll({
            ifNoneMatch: 'cfg_conformance_1',
        })
        expect(queryConditional.notModified).toBe(true)
        expect(
            queryOf(lastRequest(agent, 'GET', '/api/v1/config/watch/poll')).get(
                'ifNoneMatch'
            )
        ).toBe('cfg_conformance_1')

        await client.config.get({
            headers: { 'x-extra': 'yes' },
            ifNoneMatch: 'unused-etag',
        })
        const getRequest = lastRequest(agent, 'GET', '/api/v1/config')
        expect(getRequest?.headers['x-extra']).toBe('yes')
        expect(getRequest?.headers[RUNTIME_IF_NONE_MATCH_HEADER]).toBe(
            'unused-etag'
        )
    })

    it('reads flags history/watchPoll and evaluates batches with idempotency', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const page: RuntimeFlagHistoryPage = await client.flags.history({
            limit: 1,
            subjectId: 'subject-1',
        })
        expect(page.events).toHaveLength(1)
        expect(page.events[0]).toMatchObject({
            version: 'flags_conformance_0',
            cursor: 'wcur_flags_0001',
            sequence: 1,
            subjectId: 'subject-1',
        })
        expect(page.nextCursor).toBe('wcur_flags_0001')
        expect(page.hasMore).toBe(true)
        const historyRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/flags/history'
        )
        expect(queryOf(historyRequest).get('limit')).toBe('1')
        expect(queryOf(historyRequest).get('subjectId')).toBe('subject-1')
        expect(historyRequest?.headers['x-deployer-subject-id']).toBe(
            'subject-1'
        )

        const secondPage = await client.flags.history({
            after: 'wcur_flags_0001',
        })
        expect(secondPage.events.map((event) => event.sequence)).toEqual([2])
        await expectHttpError(
            client.flags.history({ after: 'bad' }),
            400,
            'INVALID_ARGUMENT',
            'invalid_cursor'
        )
        await expectHttpError(
            client.flags.history({ after: 'wcur_flags_0000' }),
            412,
            'FAILED_PRECONDITION',
            'cursor_expired'
        )

        const poll: RuntimeFlagWatchPollResponse = await client.flags.watchPoll(
            { subjectId: 'subject-1' }
        )
        expect(poll).toMatchObject({
            httpStatus: 200,
            notModified: false,
            timedOut: false,
            cursor: 'wcur_flags_0002',
            version: 'flags_conformance_1',
            etag: 'flags_conformance_1',
            lastModified: '2026-01-01T00:00:00.000Z',
            changedKeys: ['checkout.new'],
        })
        expect(poll.event?.sequence).toBe(2)
        expect(poll.snapshot?.subjectId).toBe('subject-1')

        const notModified = await client.flags.watchPoll(
            { waitMs: 5 },
            { ifNoneMatch: 'flags_conformance_1' }
        )
        expect(notModified).toMatchObject({
            httpStatus: 304,
            notModified: true,
            timedOut: true,
            cursor: 'wcur_flags_0002',
            version: 'flags_conformance_1',
        })
        const pollRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/flags/watch/poll'
        )
        expect(pollRequest?.headers[RUNTIME_IF_NONE_MATCH_HEADER]).toBe(
            'flags_conformance_1'
        )
        const modifiedSince = await client.flags.watchPoll(
            {},
            { ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT' }
        )
        expect(modifiedSince.notModified).toBe(true)
        expect(
            lastRequest(agent, 'GET', '/api/v1/flags/watch/poll')?.headers[
                RUNTIME_IF_MODIFIED_SINCE_HEADER
            ]
        ).toBe('Thu, 01 Jan 2026 00:00:00 GMT')

        const batchInput = {
            items: [
                { key: 'checkout.new', fallback: false },
                { key: 'Bad Key', fallback: false },
            ],
            subjectId: 'subject-1',
        }
        const output: RuntimeFlagEvaluateBatchOutput =
            await client.flags.evaluateBatch(batchInput, {
                idempotencyKey: 'idem-flags-batch',
            })
        expect(output).toMatchObject({
            etag: 'flags_conformance_1',
            version: 'flags_conformance_1',
            generatedAt: FIXED_GENERATED_AT,
            subjectId: 'subject-1',
        })
        expect(output.results).toHaveLength(2)
        expect(output.results[0]).toMatchObject({
            index: 0,
            key: 'checkout.new',
            ok: true,
            evaluation: {
                key: 'checkout.new',
                value: true,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: 'flag_1',
                scopeKind: 'platform',
            },
        })
        expect(output.results[1]).toMatchObject({
            index: 1,
            key: 'Bad Key',
            ok: false,
            error: {
                code: 'INVALID_ARGUMENT',
                reason: 'invalid_flag_key',
            },
        })
        const batchRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/flags/evaluate-batch'
        )
        expect(batchRequest?.headers['idempotency-key']).toBe(
            'idem-flags-batch'
        )
        await expect(
            client.flags.evaluateBatch(batchInput, {
                idempotencyKey: 'idem-flags-batch',
            })
        ).resolves.toEqual(output)
        await expectHttpError(
            client.flags.evaluateBatch(
                { items: [{ key: 'checkout.new', fallback: false }] },
                { idempotencyKey: 'idem-flags-batch' }
            ),
            409,
            'CONFLICT',
            'idempotency_conflict'
        )
        await expectHttpError(
            client.flags.evaluateBatch({ items: [] }),
            400,
            'INVALID_ARGUMENT',
            'invalid_evaluate_batch_input'
        )
        const subjectFromOptions = await client.flags.evaluateBatch(
            { items: [{ key: 'checkout.new', fallback: false }] },
            { subjectId: 'subject-2' }
        )
        expect(subjectFromOptions.subjectId).toBe('subject-2')
    })

    it('sends serialized request bodies and extra headers on unary calls and streams', async () => {
        const agent = await startAgent()
        const { client, recorded } = makeRecordingClient(agent)

        const emitInput = {
            points: [
                { name: 'container.cpu', kind: 'gauge' as const, value: 1 },
            ],
        }
        await client.metrics.emit(emitInput, {
            idempotencyKey: 'idem-body-emit',
            headers: { 'x-extra-header': 'emit' },
        })
        const setInput = {
            enabled: true,
            path: '/metrics',
            port: 9090,
            scheme: 'http' as const,
            intervalSeconds: 15,
            timeoutMs: 5000,
        }
        await client.metrics.scrapeConfig.set(setInput, {
            idempotencyKey: 'idem-body-set',
        })
        await client.metricsCollectors.run(
            'metric-history',
            { at: '2026-01-01T12:00:00.000Z' },
            { idempotencyKey: 'idem-body-run' }
        )
        const batchInput = {
            items: [{ key: 'checkout.new', fallback: false }],
        }
        await client.flags.evaluateBatch(batchInput, {
            idempotencyKey: 'idem-body-batch',
        })

        const bodyRequests = recorded.filter(
            (entry) => entry.body !== undefined
        )
        const byPath = (pathname: string, method = 'POST') =>
            bodyRequests
                .filter(
                    (entry) =>
                        entry.method === method &&
                        new URL(entry.url, 'http://deployer').pathname ===
                            pathname
                )
                .at(-1)
        expect(
            JSON.parse(String(byPath('/api/v1/metrics/emit')?.body))
        ).toEqual(emitInput)
        expect(
            JSON.parse(String(byPath('/api/v1/metrics/scrape-config')?.body))
        ).toEqual(setInput)
        expect(
            JSON.parse(
                String(
                    byPath('/api/v1/metrics/collectors/metric-history/run')
                        ?.body
                )
            )
        ).toEqual({ at: '2026-01-01T12:00:00.000Z' })
        expect(
            JSON.parse(String(byPath('/api/v1/flags/evaluate-batch')?.body))
        ).toEqual(batchInput)
        expect(
            lastRequest(agent, 'POST', '/api/v1/metrics/emit')?.headers[
                'x-extra-header'
            ]
        ).toBe('emit')

        const events = await collect(
            client.logs.tail(
                { follow: false, tail: 1 },
                {
                    headers: { 'x-stream-extra': 'tail' },
                    ifNoneMatch: 'stream-etag',
                }
            )
        )
        expect(events.map((event) => event.type)).toEqual(['line', 'end'])
        const tailRequest = lastRequest(agent, 'GET', '/api/v1/logs/tail')
        expect(tailRequest?.headers['x-stream-extra']).toBe('tail')
        expect(tailRequest?.headers[RUNTIME_IF_NONE_MATCH_HEADER]).toBe(
            'stream-etag'
        )

        const metricsEvents = await collect(
            client.metrics.stream(
                { tail: 1 },
                {
                    headers: { 'x-stream-extra': 'metrics' },
                    ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
                }
            )
        )
        expect(metricsEvents.map((event) => event.type)).toEqual([
            'sample',
            'end',
        ])
        const metricsRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/metrics/stream'
        )
        expect(metricsRequest?.headers['x-stream-extra']).toBe('metrics')
        expect(metricsRequest?.headers[RUNTIME_IF_MODIFIED_SINCE_HEADER]).toBe(
            'Thu, 01 Jan 2026 00:00:00 GMT'
        )
    })
})
