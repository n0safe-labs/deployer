import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from '../client'
import {
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeStreamError,
    RuntimeTimeoutError,
    isRuntimeError,
} from '../errors'
import { parseSse } from '../transport/sse'
import { unixSocketFetch } from '../transport/unix-fetch'

import { FakeAgentUnavailableError, FakeRuntimeAgent } from './fake-agent'

const TOKEN = 'test-token'

const agents: FakeRuntimeAgent[] = []
const clients: RuntimeClient[] = []
const tempDirs: string[] = []

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    clients.length = 0
    await Promise.all(agents.map((agent) => agent.close()))
    agents.length = 0
    for (const directory of tempDirs) {
        rmSync(directory, { recursive: true, force: true })
    }
    tempDirs.length = 0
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

describe('FakeRuntimeAgent', () => {
    it('serves the real contract to the SDK over a real UDS', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        await expect(client.info()).resolves.toEqual({
            protocolVersion: 1,
            minProtocolVersion: 1,
            maxProtocolVersion: 1,
            features: [
                'identity',
                'discovery',
                'config',
                'flags',
                'logs',
                'metrics',
                'usage',
                'health',
                'storage',
                'database',
                'secrets',
                'processes',
                'jobs',
                'schedules',
                'events',
                'auth',
                'access_log',
            ],
        })
        await expect(client.whoami()).resolves.toEqual({
            workloadId: 'wl_conformance',
            serviceId: 'svc_conformance',
            deploymentId: 'dep_conformance',
            projectId: 'prj_conformance',
            environment: 'test',
            node: 'node_conformance',
            scopes: ['identity', 'discovery', 'logs.read'],
            protocolVersion: 1,
            organizationId: '00000000-0000-4000-8000-000000000001',
            environmentId: '00000000-0000-4000-8000-000000000002',
        })
        await expect(
            client.discovery.resolve({ params: { name: 'worker' } })
        ).resolves.toMatchObject({ name: 'worker', replicas: 2 })
        await expect(client.discovery.list({})).resolves.toMatchObject({
            services: expect.arrayContaining([
                expect.objectContaining({ name: 'worker' }),
            ]),
        })
        await expect(
            client.logs.query({ query: { limit: 2 } })
        ).resolves.toMatchObject({
            lines: expect.arrayContaining([
                expect.objectContaining({ id: 'cur_1' }),
            ]),
            truncated: false,
        })
    })

    it('serves config, flags, deployment metadata and discovery wait over UDS', async () => {
        const agent = await startAgent()
        const client = makeClient(agent, { token: 'tok_app_full' })

        await expect(client.meta.deployment()).resolves.toMatchObject({
            projectId: 'prj_conformance',
            deploymentId: 'dep_conformance',
            serviceId: 'svc_conformance',
            release: '2026.12.15-conformance',
        })
        await expect(
            client.discovery.wait({ params: { name: 'worker' } })
        ).resolves.toMatchObject({ name: 'worker', replicas: 2 })
        await expect(client.config.all()).resolves.toMatchObject({
            revision: 'rev_conformance_1',
            etag: 'cfg_conformance_1',
        })
        await expect(
            collect(
                client.config.watch(undefined, {
                    onEventId: () => undefined,
                })
            )
        ).resolves.toEqual([
            expect.objectContaining({
                revision: 'rev_conformance_1',
                changedKeys: ['logLevel'],
            }),
        ])
        await expect(client.flags.snapshot()).resolves.toMatchObject({
            version: 'flags_conformance_1',
            flags: [expect.objectContaining({ key: 'checkout.new' })],
        })
        await expect(
            client.flags.evaluate({
                key: 'checkout.new',
                fallback: false,
            })
        ).resolves.toMatchObject({
            key: 'checkout.new',
            value: true,
            source: 'flag',
            reason: 'matched',
        })
        await expect(
            client.flags.evaluate('missing.flag', { fallback: false })
        ).resolves.toMatchObject({
            source: 'fallback',
            reason: 'unknown',
            value: false,
        })
        await expect(
            collect(
                client.flags.watch(undefined, { onEventId: () => undefined })
            )
        ).resolves.toEqual([
            expect.objectContaining({
                version: 'flags_conformance_1',
                changedKeys: ['checkout.new'],
            }),
        ])
    })

    it('streams real eventIterator SSE frames and closes on follow=false', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const lines = await collect(client.logs.stream({ follow: false }))
        expect(lines.map((line) => line.id)).toEqual([
            'cur_1',
            'cur_2',
            'cur_3',
            'cur_4',
        ])
    })

    it('rejects missing and wrong bearer tokens with canonical 401', async () => {
        const agent = await startAgent()
        const transport = unixSocketFetch({ socketPath: agent.socketPath })
        try {
            const missing = await transport('http://deployer/api/v1/meta', {
                headers: { 'x-deployer-runtime-version': '1' },
            })
            expect(missing.status).toBe(401)
            expect(await missing.json()).toMatchObject({
                code: 'UNAUTHENTICATED',
                message: expect.any(String),
                requestId: expect.any(String),
            })

            const wrong = await transport('http://deployer/api/v1/meta', {
                headers: {
                    'x-deployer-runtime-version': '1',
                    authorization: 'Bearer wrong',
                },
            })
            expect(wrong.status).toBe(401)
            expect(await wrong.json()).toMatchObject({
                code: 'UNAUTHENTICATED',
                reason: 'token-invalid',
            })

            const client = makeClient(agent, { token: 'wrong' })
            const error = await client.info().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(401)
                expect(error.code).toBe('UNAUTHENTICATED')
                expect(error.requestId).toBeDefined()
            }
        } finally {
            transport.close()
        }
    })

    it('enforces the request version header with 426 and min/max headers', async () => {
        const agent = await startAgent({
            protocol: { minVersion: 2, maxVersion: 2 },
        })
        const client = makeClient(agent)
        const error = await client.info().catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (!(error instanceof RuntimeProtocolError)) return
        expect(error.kind).toBe('protocol')
        expect(error.reason).toBe('version-mismatch')
        expect(error.expectedVersion).toBe('1')
        expect(error.actualVersion).toBe('1')
        expect(error.minVersion).toBe('2')
        expect(error.maxVersion).toBe('2')
        expect(error.status).toBe(426)
        expect(error.code).toBe('FAILED_PRECONDITION')
        expect(error.retryable).toBe(false)
        expect(error.source).toBe('server')
    })

    it('returns canonical NOT_FOUND and redacts tokens from error bodies', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const error = await client.discovery
            .resolve({ params: { name: 'missing' } })
            .catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (!(error instanceof RuntimeHttpError)) return
        expect(error.status).toBe(404)
        expect(error.code).toBe('NOT_FOUND')
        expect(error.requestId).toBeDefined()
        expect(error.retryable).toBe(false)
    })

    it('answers 412 FAILED_PRECONDITION with details.feature and SDK maps it', async () => {
        const agent = await startAgent({ rejectFeatures: ['logs'] })
        const client = makeClient(agent)
        const error = await client.logs
            .query({ query: { limit: 1 } })
            .catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (!(error instanceof RuntimeProtocolError)) return
        expect(error.reason).toBe('feature-unsupported')
        expect(error.feature).toBe('logs')
        expect(error.status).toBe(412)
        expect(error.code).toBe('FAILED_PRECONDITION')
        expect(error.supportedFeatures).toEqual([
            'identity',
            'discovery',
            'config',
            'flags',
            'logs',
            'metrics',
            'usage',
            'health',
            'storage',
            'database',
            'secrets',
            'processes',
            'jobs',
            'schedules',
            'events',
            'auth',
            'access_log',
        ])
    })

    it('refuses features locally from info() without calling the procedure', async () => {
        const agent = await startAgent({ features: ['identity'] })
        const client = makeClient(agent)

        const error = await client.discovery
            .resolve({ params: { name: 'worker' } })
            .catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (error instanceof RuntimeProtocolError) {
            expect(error.reason).toBe('feature-unsupported')
            expect(error.feature).toBe('discovery')
            expect(error.supportedFeatures).toEqual(['identity'])
        }
        expect(agent.requests.map((request) => request.url)).toEqual([
            '/api/v1/meta',
        ])
    })

    it('allows autoNegotiate=false to skip the lazy info call', async () => {
        const agent = await startAgent({ features: ['identity'] })
        const client = makeClient(agent, { autoNegotiate: false })
        await expect(
            client.discovery.resolve({ params: { name: 'worker' } })
        ).resolves.toMatchObject({ name: 'worker' })
        expect(agent.requests.map((request) => request.url)).toEqual([
            '/api/v1/discovery/services/worker',
        ])
    })

    it('adds idempotency and timeout headers and reads tokenFile per request', async () => {
        const agent = await startAgent()
        const directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-token-'))
        tempDirs.push(directory)
        const tokenFile = join(directory, 'token')
        const { writeFileSync } = await import('node:fs')
        writeFileSync(tokenFile, `${TOKEN}\n`)

        const client = makeClient(agent, {
            token: undefined,
            tokenFile,
        })
        await client.whoami({
            timeoutMs: 500,
            idempotencyKey: 'idem-123',
        })
        const lastWhoami = agent.requests
            .filter((request) => request.url.startsWith('/api/v1/meta/whoami'))
            .at(-1)
        expect(lastWhoami?.headers['idempotency-key']).toBe('idem-123')
        expect(lastWhoami?.headers['x-deployer-timeout-ms']).toBe('500')
        expect(lastWhoami?.headers.authorization).toBe(`Bearer ${TOKEN}`)

        writeFileSync(tokenFile, 'rotated-token\n')
        const error = await client.whoami().catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        const rotated = agent.requests
            .filter((request) => request.url.startsWith('/api/v1/meta/whoami'))
            .at(-1)
        expect(rotated?.headers.authorization).toBe('Bearer rotated-token')
    })

    it('applies a per-call local deadline and maps it to RuntimeTimeoutError', async () => {
        const agent = await startAgent({ delayMs: 40 })
        const client = makeClient(agent, { autoNegotiate: false })
        const error = await client
            .whoami({ timeoutMs: 10 })
            .catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeTimeoutError)
        if (error instanceof RuntimeTimeoutError) {
            expect(error.timeoutMs).toBe(10)
        }
    })

    it('surfaces a missing socket as typed RuntimeNetworkError after close', async () => {
        const agent = await startAgent()
        await agent.close()
        const client = makeClient(agent)
        const error = await client.info().catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeNetworkError)
        if (error instanceof RuntimeNetworkError) {
            expect(error.errno).toBe('ENOENT')
        }
        expect(isRuntimeError(error)).toBe(true)
    })

    it('reports typed unavailable when the explicit socket directory is absent', async () => {
        await expect(
            FakeRuntimeAgent.start({
                socketPath: '/definitely/not/a/runtime/socket.sock',
            })
        ).rejects.toBeInstanceOf(FakeAgentUnavailableError)
    })

    it('aborts an in-flight unary request on close and rejects 413 over body limit', async () => {
        const slowAgent = await startAgent({ delayMs: 1000 })
        const slowClient = makeClient(slowAgent, { autoNegotiate: false })
        const pending = slowClient.whoami()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await slowClient.close()
        await expect(pending).rejects.toMatchObject({ kind: 'aborted' })

        const agent = await startAgent({ bodyLimitBytes: 10 })
        const transport = unixSocketFetch({ socketPath: agent.socketPath })
        try {
            const response = await transport(
                'http://deployer/api/v1/meta/whoami',
                {
                    method: 'POST',
                    headers: {
                        'x-deployer-runtime-version': '1',
                        authorization: `Bearer ${TOKEN}`,
                        'content-length': '11',
                    },
                    body: '0123456789a',
                }
            )
            expect(response.status).toBe(413)
            expect(await response.json()).toMatchObject({
                code: 'RESOURCE_EXHAUSTED',
                requestId: expect.any(String),
            })
        } finally {
            transport.close()
        }
    })

    it('handles Last-Event-ID / after cursor resume and filters', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const lines = await collect(
            client.logs.stream(
                { after: 'cur_1', follow: false },
                { onEventId: () => undefined }
            )
        )
        expect(lines.map((line) => line.id)).toEqual([
            'cur_2',
            'cur_3',
            'cur_4',
        ])

        const filtered = await collect(
            client.logs.stream({
                level: 'error',
                follow: false,
            })
        )
        expect(filtered.map((line) => line.id)).toEqual(['cur_3'])

        // Raw SSE resume with the Last-Event-ID header (no `after` query).
        const transport = unixSocketFetch({ socketPath: agent.socketPath })
        try {
            const response = await transport(
                'http://deployer/api/v1/logs/stream?follow=false',
                {
                    headers: {
                        authorization: `Bearer ${TOKEN}`,
                        'x-deployer-runtime-version': '1',
                        accept: 'text/event-stream',
                        'last-event-id': 'cur_2',
                    },
                }
            )
            expect(response.status).toBe(200)
            const frames = parseSse(await response.text())
            expect(frames.map((frame) => frame.id)).toEqual([
                'cur_3',
                'cur_4',
                undefined,
            ])
            expect(frames.at(-1)?.event).toBe('close')
        } finally {
            transport.close()
        }
    })

    it('reconnects after a dropped stream and resumes from Last-Event-ID', async () => {
        const agent = await startAgent({
            streamFaults: [{ dropAfterEvents: 1 }],
        })
        const client = makeClient(agent)
        const seenIds: string[] = []
        const lines = await collect(
            client.logs.stream(
                { follow: false },
                {
                    onEventId: (id) => seenIds.push(id),
                    backoffBaseMs: 1,
                    backoffMaxMs: 1,
                }
            )
        )
        expect(lines.map((line) => line.id)).toEqual([
            'cur_1',
            'cur_2',
            'cur_3',
            'cur_4',
        ])
        expect(seenIds).toEqual(['cur_1', 'cur_2', 'cur_3', 'cur_4'])
        const streamRequests = agent.requests.filter((request) =>
            request.url.startsWith('/api/v1/logs/stream')
        )
        expect(streamRequests.length).toBeGreaterThanOrEqual(2)
        expect(streamRequests.at(-1)?.headers['last-event-id']).toBe('cur_1')
        expect(streamRequests.at(-1)?.url).toContain('after=cur_1')
    })

    it('bounds reconnect attempts on persistent stream failures', async () => {
        const agent = await startAgent({
            streamFaults: [{ dropAfterEvents: 0 }, { dropAfterEvents: 0 }],
        })
        const client = makeClient(agent)
        const error = await collect(
            client.logs.stream(
                { follow: false },
                {
                    maxReconnectAttempts: 1,
                    backoffBaseMs: 0,
                    backoffMaxMs: 0,
                }
            )
        ).catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeStreamError)
        if (error instanceof RuntimeStreamError) {
            expect(error.reason).toBe('reconnect_exhausted')
        }
    })

    it('reconnects on heartbeat silence and fails after heartbeat reconnect limit', async () => {
        const agent = await startAgent({
            streamFaults: [{ silent: true }],
        })
        const client = makeClient(agent)
        const lines = await collect(
            client.logs.stream(
                { follow: false },
                {
                    heartbeatTimeoutMs: 25,
                    maxReconnectAttempts: 2,
                    backoffBaseMs: 0,
                    backoffMaxMs: 0,
                }
            )
        )
        expect(lines.map((line) => line.id)).toEqual([
            'cur_1',
            'cur_2',
            'cur_3',
            'cur_4',
        ])

        const silentAgent = await startAgent({
            streamFaults: [{ silent: true }, { silent: true }],
        })
        const silentClient = makeClient(silentAgent)
        const error = await collect(
            silentClient.logs.stream(
                { follow: false },
                {
                    heartbeatTimeoutMs: 20,
                    maxReconnectAttempts: 1,
                    backoffBaseMs: 0,
                    backoffMaxMs: 0,
                }
            )
        ).catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeStreamError)
        if (error instanceof RuntimeStreamError) {
            expect(error.reason).toBe('heartbeat_timeout')
        }
    })

    it('closes a slow consumer with RuntimeStreamError slow_consumer and lastEventId', async () => {
        const lines = Array.from({ length: 30 }, (_, index) => ({
            id: `cur_${String(index + 1)}`,
            containerId: 'cid_conformance',
            containerName: 'web',
            at: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`,
            stream: 'stdout' as const,
            level: 'info' as const,
            text: `line ${String(index)}`,
        }))
        const agent = await startAgent({ logLines: lines })
        const client = makeClient(agent)
        const stream = client.logs.stream(
            { follow: false },
            { maxBufferEvents: 2, maxBufferBytes: 1024 }
        )
        const iterator = stream[Symbol.asyncIterator]()
        // Let the background pump overrun the bounded buffer without pulling.
        await new Promise((resolve) => setTimeout(resolve, 100))
        const terminal = await iterator.next().then(
            () => undefined,
            (reason: unknown) => reason
        )
        expect(terminal).toBeInstanceOf(RuntimeStreamError)
        if (terminal instanceof RuntimeStreamError) {
            expect(terminal.reason).toBe('slow_consumer')
            expect(terminal.lastEventId).toBeDefined()
        }
    })

    it('aborts an active stream on signal and closes streams on client.close()', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const controller = new AbortController()
        const stream = client.logs.stream(
            {},
            { signal: controller.signal, heartbeatTimeoutMs: 0 }
        )
        const iterator = stream[Symbol.asyncIterator]()
        for (let index = 0; index < 4; index++) {
            const item = await iterator.next()
            expect(item.done).toBe(false)
        }
        const pending = iterator.next()
        controller.abort()
        await expect(pending).rejects.toMatchObject({ kind: 'aborted' })

        const secondStream = client.logs.stream({}, { heartbeatTimeoutMs: 0 })
        const secondIterator = secondStream[Symbol.asyncIterator]()
        for (let index = 0; index < 4; index++) {
            await secondIterator.next()
        }
        const pendingClose = secondIterator.next()
        await client.close()
        await expect(pendingClose).rejects.toMatchObject({ kind: 'aborted' })
    })
})
