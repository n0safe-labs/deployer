import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { RuntimeHttpError, RuntimeProtocolError } from './errors'
import { FakeRuntimeAgent } from './testing/fake-agent'
import { unixSocketFetch } from './transport/unix-fetch'

const TOKEN = 'tok_app_full'

const agents: FakeRuntimeAgent[] = []
const clients: RuntimeClient[] = []

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    clients.length = 0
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

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
    const result: T[] = []
    for await (const item of iterable) result.push(item)
    return result
}

describe('G02 runtime SDK surface', () => {
    it('emits logs with body and idempotency key and replays the same result', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const input = {
            lines: [
                {
                    level: 'info' as const,
                    stream: 'stdout' as const,
                    message: 'emit one',
                    fields: { k: 'v' },
                },
            ],
        }

        const result = await client.logs.emit(input, {
            idempotencyKey: 'idem-log-1',
        })
        expect(result).toMatchObject({
            accepted: 1,
            duplicates: 0,
            firstId: 'emitted_1',
            lastId: 'emitted_1',
            receivedAt: '2026-01-02T00:00:00.000Z',
        })
        const request = agent.requests
            .filter((item) => item.url === '/api/v1/logs/emit')
            .at(-1)
        expect(request?.method).toBe('POST')
        expect(request?.headers['idempotency-key']).toBe('idem-log-1')

        await expect(
            client.logs.emit(input, { idempotencyKey: 'idem-log-1' })
        ).resolves.toEqual(result)
        expect(
            agent.requests.filter((item) => item.url === '/api/v1/logs/emit')
        ).toHaveLength(2)
    })

    it('pages persisted log history and maps cursor errors', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const page = await client.logs.history({ level: 'info', limit: 10 })
        expect(page.lines.map((line) => line.id)).toEqual(['hist_1', 'hist_3'])
        expect(page.nextCursor).toBeNull()
        expect(page.truncated).toBe(false)
        const request = agent.requests
            .filter((item) => item.url.startsWith('/api/v1/logs/history?'))
            .at(-1)
        expect(request?.url).toContain('level=info')
        expect(request?.url).toContain('limit=10')

        const invalid = await client.logs
            .history({ cursor: 'bad' })
            .catch((reason: unknown) => reason)
        expect(invalid).toBeInstanceOf(RuntimeHttpError)
        if (invalid instanceof RuntimeHttpError) {
            expect(invalid.status).toBe(400)
            expect(invalid.code).toBe('INVALID_ARGUMENT')
        }

        const expired = await client.logs
            .history({ cursor: 'hist_0' })
            .catch((reason: unknown) => reason)
        expect(expired).toBeInstanceOf(RuntimeHttpError)
        if (expired instanceof RuntimeHttpError) {
            expect(expired.status).toBe(412)
            expect(expired.code).toBe('FAILED_PRECONDITION')
        }
    })

    it('streams persisted log history and resumes from a cursor', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const ids: string[] = []

        const lines = await collect(
            client.logs.historyStream(
                { after: 'hist_1' },
                { onEventId: (id) => ids.push(id) }
            )
        )
        expect(lines.map((line) => line.id)).toEqual(['hist_2', 'hist_3'])
        expect(ids).toEqual(['hist_2', 'hist_3'])
        const streamRequest = agent.requests
            .filter((item) =>
                item.url.startsWith('/api/v1/logs/history/stream')
            )
            .at(-1)
        expect(streamRequest?.url).toContain('after=hist_1')
        expect(streamRequest?.headers['last-event-id']).toBe('hist_1')

        const resumed = await collect(client.logs.resume('hist_3'))
        expect(resumed.map((line) => line.id)).toEqual(['hist_4'])
        expect(resumed[0]).toMatchObject({
            message: 'live tail',
            source: 'live',
        })

        const invalid = await collect(
            client.logs.historyStream({ after: 'bad' })
        ).catch((reason: unknown) => reason)
        expect(invalid).toBeInstanceOf(RuntimeHttpError)
        if (invalid instanceof RuntimeHttpError) {
            expect(invalid.status).toBe(400)
            expect(invalid.code).toBe('INVALID_ARGUMENT')
        }

        const expired = await collect(
            client.logs.historyStream({ after: 'hist_0' })
        ).catch((reason: unknown) => reason)
        expect(expired).toBeInstanceOf(RuntimeHttpError)
        if (expired instanceof RuntimeHttpError) {
            expect(expired.status).toBe(412)
            expect(expired.code).toBe('FAILED_PRECONDITION')
        }
    })

    it('reads metrics catalog, series with JSON labels, and scrape descriptor', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const catalog = await client.metrics.catalog()
        expect(catalog.serviceId).toBe('svc_conformance')
        expect(catalog.metrics.map((metric) => metric.name)).toEqual([
            'container.cpu',
            'container.memory',
        ])

        const series = await client.metrics.series({
            metric: 'container.cpu',
            range: '1h',
        })
        expect(series).toMatchObject({
            metric: 'container.cpu',
            source: 'raw',
            coverage: 'full',
            sampleCount: 6,
        })
        expect(series.points).toHaveLength(2)

        const empty = await client.metrics.series({
            metric: 'container.cpu',
            labels: { empty: '1' },
        })
        expect(empty).toMatchObject({
            source: 'none',
            coverage: 'none',
            sampleCount: 0,
            points: [],
        })
        const labelsRequest = agent.requests
            .filter((item) => item.url.startsWith('/api/v1/metrics/series'))
            .at(-1)
        expect(
            new URL(
                labelsRequest?.url ?? '',
                'http://deployer'
            ).searchParams.get('labels')
        ).toBe('{"empty":"1"}')

        const unknown = await client.metrics
            .series({ metric: 'unknown.metric' })
            .catch((reason: unknown) => reason)
        expect(unknown).toBeInstanceOf(RuntimeHttpError)
        if (unknown instanceof RuntimeHttpError) {
            expect(unknown.status).toBe(404)
            expect(unknown.code).toBe('NOT_FOUND')
        }

        const scrape = await client.metrics.scrape()
        expect(scrape).toMatchObject({
            configured: true,
            source: 'service',
            descriptor: {
                enabled: true,
                path: '/metrics',
                port: 9090,
            },
        })
    })

    it('reads usage and handles the no-samples fixture', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const usage = await client.usage.get()
        expect(usage).toMatchObject({
            range: '24h',
            bucketSeconds: 60,
            sampleCount: 2,
            totals: { requests: 5 },
            quota: {
                source: 'runtime_defaults',
                used: { requests: 5, mutations: 1 },
                remaining: { requests: 115, mutations: 29 },
            },
        })
        const request = agent.requests
            .filter((item) => item.url.startsWith('/api/v1/usage'))
            .at(-1)
        expect(request?.url).toBe('/api/v1/usage')

        const transport = unixSocketFetch({ socketPath: agent.socketPath })
        try {
            const response = await transport(
                'http://deployer/api/v1/usage?range=7d',
                {
                    headers: {
                        authorization: `Bearer ${TOKEN}`,
                        'x-deployer-runtime-version': '1',
                        'x-deployer-test-case': 'no-samples',
                    },
                }
            )
            expect(response.status).toBe(200)
            await expect(response.json()).resolves.toMatchObject({
                range: '7d',
                series: [],
                totals: null,
                sampleCount: 0,
            })
        } finally {
            transport.close()
        }
    })

    it('reads health history and reports readiness transitions idempotently', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const initial = await client.health.get()
        expect(initial).toMatchObject({
            serviceId: 'svc_conformance',
            state: 'ready',
            source: 'report',
            latestReport: {
                id: 'hrec_1',
                readiness: 'ready',
                transition: 'first',
            },
            nextCursor: null,
        })
        expect(initial.reports).toHaveLength(1)

        const input = {
            runner: 'node-agent',
            reportedAt: '2026-01-01T00:05:00.000Z',
            components: [
                {
                    name: 'api',
                    liveness: 'alive' as const,
                    readiness: 'degraded' as const,
                    dependencies: [{ name: 'db', status: 'unknown' as const }],
                },
            ],
        }
        const report = await client.health.report(input, {
            idempotencyKey: 'idem-health-1',
        })
        expect(report).toMatchObject({
            id: 'hrec_2',
            runner: 'node-agent',
            liveness: 'alive',
            readiness: 'degraded',
            transition: 'changed',
            previousReadiness: 'ready',
            receivedAt: '2026-01-02T00:00:00.000Z',
        })
        const reportRequest = agent.requests
            .filter((item) => item.url === '/api/v1/health/report')
            .at(-1)
        expect(reportRequest?.headers['idempotency-key']).toBe('idem-health-1')

        await expect(
            client.health.report(input, { idempotencyKey: 'idem-health-1' })
        ).resolves.toEqual(report)
        const updated = await client.health.get({ limit: 10 })
        expect(updated).toMatchObject({
            state: 'degraded',
            latestReport: { id: 'hrec_2', readiness: 'degraded' },
        })
        expect(updated.reports).toHaveLength(2)

        const unsupported = await client.health
            .report({
                runner: 'bogus',
                components: [
                    {
                        name: 'api',
                        liveness: 'alive',
                        readiness: 'ready',
                    },
                ],
            })
            .catch((reason: unknown) => reason)
        expect(unsupported).toBeInstanceOf(RuntimeHttpError)
        if (unsupported instanceof RuntimeHttpError) {
            expect(unsupported.status).toBe(412)
            expect(unsupported.code).toBe('FAILED_PRECONDITION')
        }
    })

    it('gates metrics, usage and health locally on advertised features', async () => {
        const agent = await startAgent({ features: ['identity', 'logs'] })
        const client = makeClient(agent)

        for (const call of [
            () => client.metrics.catalog(),
            () => client.usage.get(),
            () => client.health.get(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (error instanceof RuntimeProtocolError) {
                expect(error.reason).toBe('feature-unsupported')
            }
        }
        expect(
            agent.requests.every((request) => request.url === '/api/v1/meta')
        ).toBe(true)
    })
})
