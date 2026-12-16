import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { RuntimeHttpError, RuntimeProtocolError } from './errors'
import { FakeRuntimeAgent } from './testing/fake-agent'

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

describe('G01 runtime SDK surface', () => {
    it('exposes deployment metadata and identity context', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        await expect(client.meta.deployment()).resolves.toEqual({
            organizationId: '00000000-0000-4000-8000-000000000001',
            projectId: 'prj_conformance',
            environmentId: '00000000-0000-4000-8000-000000000002',
            environment: 'test',
            deploymentId: 'dep_conformance',
            serviceId: 'svc_conformance',
            node: 'node_conformance',
            release: '2026.12.15-conformance',
            image: 'ghcr.io/deployer/conformance:1',
            replicas: 1,
            startedAt: '2026-01-01T00:00:00.000Z',
        })
        await expect(client.whoami()).resolves.toMatchObject({
            organizationId: '00000000-0000-4000-8000-000000000001',
            environmentId: '00000000-0000-4000-8000-000000000002',
        })
    })

    it('waits for a discoverable service and maps a 504 timeout', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        await expect(
            client.discovery.waitFor('worker', {
                timeoutMs: 1_000,
                pollIntervalMs: 50,
            })
        ).resolves.toMatchObject({ name: 'worker', replicas: 2 })
        const waitRequest = agent.requests
            .filter((request) => request.url.includes('/wait'))
            .at(-1)
        expect(waitRequest?.url).toContain('timeoutMs=1000')
        expect(waitRequest?.url).toContain('pollIntervalMs=50')

        const error = await client.discovery
            .waitFor('missing', { timeoutMs: 20, pollIntervalMs: 50 })
            .catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (error instanceof RuntimeHttpError) {
            expect(error.status).toBe(504)
            expect(error.code).toBe('DEADLINE_EXCEEDED')
        }
    })

    it('returns config snapshot via get and all and streams watch events', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const snapshot = await client.config.get()
        await expect(client.config.all()).resolves.toEqual(snapshot)
        expect(snapshot).toMatchObject({
            revision: 'rev_conformance_1',
            etag: 'cfg_conformance_1',
            env: { DEPLOYER_ENV: 'test' },
            settings: { logLevel: 'info' },
            redactedKeys: ['DATABASE_URL'],
        })

        const seenIds: string[] = []
        const events = await collect(
            client.config.watch(
                { after: 'rev_conformance_0' },
                { onEventId: (id) => seenIds.push(id) }
            )
        )
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            revision: 'rev_conformance_1',
            changedKeys: ['logLevel'],
        })
        expect(seenIds).toEqual(['rev_conformance_1'])
        const watchRequest = agent.requests
            .filter((request) => request.url.startsWith('/api/v1/config/watch'))
            .at(-1)
        expect(watchRequest?.url).toContain('after=rev_conformance_0')
        expect(watchRequest?.headers.accept).toBe('text/event-stream')
        expect(watchRequest?.headers.authorization).toBe(`Bearer ${TOKEN}`)
        expect(watchRequest?.headers['x-deployer-runtime-version']).toBe('1')
        expect(watchRequest?.headers['last-event-id']).toBe('rev_conformance_0')
    })

    it('supports configurable config watch events and cursor resumption', async () => {
        const agent = await startAgent({
            configWatchEvents: [
                {
                    revision: 'rev_1',
                    etag: 'cfg_1',
                    updatedAt: '2026-01-01T00:00:00.000Z',
                    changedKeys: ['a'],
                    env: {},
                    settings: {},
                    redactedKeys: [],
                },
                {
                    revision: 'rev_2',
                    etag: 'cfg_2',
                    updatedAt: '2026-01-01T00:00:01.000Z',
                    changedKeys: ['b'],
                    env: {},
                    settings: {},
                    redactedKeys: [],
                },
            ],
        })
        const client = makeClient(agent)
        const ids: string[] = []
        const events = await collect(
            client.config.watch(undefined, {
                onEventId: (id) => ids.push(id),
            })
        )
        expect(events.map((event) => event.revision)).toEqual([
            'rev_1',
            'rev_2',
        ])
        expect(ids).toEqual(['rev_1', 'rev_2'])
    })

    it('maps config feature refusals and scope failures to typed errors', async () => {
        const rejected = await startAgent({ rejectFeatures: ['config'] })
        const rejectedClient = makeClient(rejected)
        const error = await rejectedClient.config
            .all()
            .catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (error instanceof RuntimeProtocolError) {
            expect(error.reason).toBe('feature-unsupported')
            expect(error.feature).toBe('config')
        }

        const limited = await startAgent()
        const limitedClient = makeClient(limited, { token: 'test-token' })
        const denied = await limitedClient.config
            .all()
            .catch((reason: unknown) => reason)
        expect(denied).toBeInstanceOf(RuntimeHttpError)
        if (denied instanceof RuntimeHttpError) {
            expect(denied.status).toBe(403)
            expect(denied.code).toBe('PERMISSION_DENIED')
        }
    })

    it('evaluates flags with contract and docs-friendly inputs plus subject headers', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const snapshot = await client.flags.snapshot({ subjectId: 'user-42' })
        expect(snapshot.subjectId).toBe('user-42')
        expect(snapshot.flags).toEqual([
            expect.objectContaining({ key: 'checkout.new', value: true }),
        ])
        const snapshotRequest = agent.requests
            .filter((request) => request.url.startsWith('/api/v1/flags'))
            .at(-1)
        expect(snapshotRequest?.headers['x-deployer-subject-id']).toBe(
            'user-42'
        )

        await expect(
            client.flags.evaluate({
                key: 'checkout.new',
                fallback: false,
                subjectId: 'user-42',
            })
        ).resolves.toMatchObject({
            key: 'checkout.new',
            value: true,
            kind: 'boolean',
            source: 'flag',
            reason: 'matched',
        })
        const evaluateRequest = agent.requests
            .filter((request) => request.url === '/api/v1/flags/evaluate')
            .at(-1)
        expect(evaluateRequest?.method).toBe('POST')
        expect(evaluateRequest?.headers['x-deployer-subject-id']).toBe(
            'user-42'
        )

        await expect(
            client.flags.evaluate(
                'checkout.new',
                { fallback: false, subject: 'user_42' },
                { idempotencyKey: 'idem-flag-1' }
            )
        ).resolves.toMatchObject({ source: 'flag', reason: 'matched' })
        const friendlyRequest = agent.requests
            .filter((request) => request.url === '/api/v1/flags/evaluate')
            .at(-1)
        expect(friendlyRequest?.headers['x-deployer-subject-id']).toBe(
            'user_42'
        )
        expect(friendlyRequest?.headers['idempotency-key']).toBe('idem-flag-1')

        await expect(
            client.flags.evaluate('unknown.flag', {
                fallback: false,
                subject: { id: 'user-7' },
            })
        ).resolves.toEqual({
            key: 'unknown.flag',
            value: false,
            kind: 'boolean',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        })
        const unknownRequest = agent.requests
            .filter((request) => request.url === '/api/v1/flags/evaluate')
            .at(-1)
        expect(unknownRequest?.headers['x-deployer-subject-id']).toBe('user-7')
    })

    it('streams flag watch events with subject and resume cursor', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const ids: string[] = []
        const events = await collect(
            client.flags.watch(
                { after: 'flags_conformance_0', subjectId: 'user-9' },
                { onEventId: (id) => ids.push(id) }
            )
        )
        expect(events).toHaveLength(1)
        expect(events[0]?.subjectId).toBe('user-9')
        expect(ids).toEqual(['flags_conformance_1'])
        const watchRequest = agent.requests
            .filter((request) => request.url.startsWith('/api/v1/flags/watch'))
            .at(-1)
        expect(watchRequest?.url).toContain('after=flags_conformance_0')
        expect(watchRequest?.headers['x-deployer-subject-id']).toBe('user-9')
        expect(watchRequest?.headers.accept).toBe('text/event-stream')
    })

    it('sends subjectId and traceparent options on any unary call', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)
        const traceparent =
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

        await client.whoami({
            subjectId: 'user-1',
            traceparent,
            idempotencyKey: 'idem-1',
        })
        const request = agent.requests.at(-1)
        expect(request?.headers['x-deployer-subject-id']).toBe('user-1')
        expect(request?.headers.traceparent).toBe(traceparent)
        expect(request?.headers['idempotency-key']).toBe('idem-1')
    })

    it('refuses config and flags locally when the agent omits the feature', async () => {
        const agent = await startAgent({ features: ['identity', 'discovery'] })
        const client = makeClient(agent)

        const configError = await client.config
            .all()
            .catch((reason: unknown) => reason)
        expect(configError).toBeInstanceOf(RuntimeProtocolError)
        if (configError instanceof RuntimeProtocolError) {
            expect(configError.reason).toBe('feature-unsupported')
            expect(configError.feature).toBe('config')
        }

        const flagsError = await client.flags
            .evaluate('checkout.new', { fallback: false })
            .catch((reason: unknown) => reason)
        expect(flagsError).toBeInstanceOf(RuntimeProtocolError)
        if (flagsError instanceof RuntimeProtocolError) {
            expect(flagsError.feature).toBe('flags')
        }
        expect(
            agent.requests.every((request) => request.url === '/api/v1/meta')
        ).toBe(true)
    })

    it('maps server-side flags feature refusal to feature-unsupported', async () => {
        const agent = await startAgent({ rejectFeatures: ['flags'] })
        const client = makeClient(agent)
        const error = await client.flags
            .snapshot()
            .catch((reason: unknown) => reason)
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (error instanceof RuntimeProtocolError) {
            expect(error.feature).toBe('flags')
            expect(error.supportedFeatures).toContain('flags')
        }
    })

    it('cancels an in-flight watch on caller abort and client close', async () => {
        const agent = await startAgent({ delayMs: 200 })
        const client = makeClient(agent, { autoNegotiate: false })
        const controller = new AbortController()
        const watch = client.config.watch(undefined, {
            signal: controller.signal,
        })
        const iterator = watch[Symbol.asyncIterator]()
        const pending = iterator.next()
        controller.abort()
        await expect(pending).rejects.toMatchObject({ kind: 'aborted' })

        const secondClient = makeClient(agent, { autoNegotiate: false })
        const secondWatch = secondClient.flags.watch()
        const secondIterator = secondWatch[Symbol.asyncIterator]()
        const pendingClose = secondIterator.next()
        await secondClient.close()
        await expect(pendingClose).rejects.toMatchObject({ kind: 'aborted' })
    })
})
