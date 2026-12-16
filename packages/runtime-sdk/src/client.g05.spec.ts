import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { RuntimeHttpError, RuntimeProtocolError } from './errors'
import { FakeRuntimeAgent } from './testing/fake-agent'
import { unixSocketFetch } from './transport/unix-fetch'

import type {
    AccessLogQuery,
    AccessLogResponse,
    PeerAssertionMintOutput,
    PeerAssertionVerifyOutput,
} from './index'

const TOKEN = 'tok_app_full'
const ASSERTION =
    'eyJ2IjoxLCJraW5kIjoicGVlci13b3JrbG9hZCJ9.Y29uZm9ybWFuY2Utc2lnbmF0dXJl'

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

function makeClientWithTestCase(
    agent: FakeRuntimeAgent,
    testCase: string
): { readonly client: RuntimeClient; readonly close: () => void } {
    const transport = unixSocketFetch({ socketPath: agent.socketPath })
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token: TOKEN,
        fetch: (url, init) => {
            const headers = new Headers(init.headers)
            headers.set('x-deployer-test-case', testCase)
            return transport(url, { ...init, headers })
        },
    })
    clients.push(client)
    return {
        client,
        close: () => {
            transport.close()
        },
    }
}

function reasonOf(error: unknown): unknown {
    return typeof error === 'object' && error !== null
        ? (error as { readonly body?: { readonly reason?: unknown } }).body
              ?.reason
        : undefined
}

describe('G05 runtime SDK surface', () => {
    it('mints and verifies peer workload assertions through the typed client', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const minted: PeerAssertionMintOutput = await client.peer.assertion({
            audience: 'peer',
            targetServiceId: 'svc_target',
            scopes: ['peer.read'],
            ttlSeconds: 60,
        })
        expect(minted).toEqual({
            assertion: ASSERTION,
            tokenType: 'Bearer',
            audience: 'peer',
            sourceServiceId: 'svc_conformance',
            targetServiceId: 'svc_target',
            expiresAt: '2026-01-02T00:01:00.000Z',
            keyId: 'pk_conformance_1',
            keyGeneration: 1,
        })
        const mintRequest = agent.requests
            .filter((request) => request.url === '/api/v1/auth/peer-assertion')
            .at(-1)
        expect(mintRequest?.method).toBe('POST')
        expect(mintRequest?.headers.authorization).toBe(`Bearer ${TOKEN}`)

        const verified: PeerAssertionVerifyOutput = await client.peer.verify({
            assertion: minted.assertion,
            audience: 'peer',
        })
        expect(verified).toMatchObject({
            verified: true,
            sourceServiceId: 'svc_source',
            targetServiceId: 'svc_conformance',
            scopes: ['peer.read'],
            keyId: 'pk_conformance_1',
        })
        const verifyRequest = agent.requests
            .filter((request) => request.url === '/api/v1/auth/peer/verify')
            .at(-1)
        expect(verifyRequest?.method).toBe('POST')

        const replayed = await client.peer.assertion(
            {
                audience: 'peer',
                targetServiceId: 'svc_target',
                scopes: ['peer.read'],
            },
            { idempotencyKey: 'idem-peer-mint' }
        )
        expect(replayed.keyId).toBe('pk_conformance_1')
        const idempotentRequest = agent.requests
            .filter((request) => request.url === '/api/v1/auth/peer-assertion')
            .at(-1)
        expect(idempotentRequest?.headers['idempotency-key']).toBe(
            'idem-peer-mint'
        )
        const conflict = await client.peer
            .assertion(
                {
                    audience: 'peer',
                    targetServiceId: 'svc_other',
                    scopes: ['peer.read'],
                },
                { idempotencyKey: 'idem-peer-mint' }
            )
            .catch((reason: unknown) => reason)
        expect(conflict).toBeInstanceOf(RuntimeHttpError)
        if (conflict instanceof RuntimeHttpError) {
            expect(conflict.status).toBe(409)
            expect(conflict.code).toBe('CONFLICT')
            expect(reasonOf(conflict)).toBe('idempotency_conflict')
        }
    })

    it('maps peer assertion refusals to canonical typed errors', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const grant = await client.peer
            .assertion({
                audience: 'peer',
                targetServiceId: 'svc_ungranted',
                scopes: ['peer.read'],
            })
            .catch((reason: unknown) => reason)
        expect(grant).toBeInstanceOf(RuntimeHttpError)
        if (grant instanceof RuntimeHttpError) {
            expect(grant.status).toBe(403)
            expect(grant.code).toBe('PERMISSION_DENIED')
            expect(reasonOf(grant)).toBe('grant_missing')
        }

        const malformed = await client.peer
            .verify({ assertion: 'not-a-token', audience: 'peer' })
            .catch((reason: unknown) => reason)
        expect(malformed).toBeInstanceOf(RuntimeHttpError)
        if (malformed instanceof RuntimeHttpError) {
            expect(malformed.status).toBe(401)
            expect(malformed.code).toBe('UNAUTHENTICATED')
            expect(reasonOf(malformed)).toBe('malformed')
        }

        for (const [testCase, status, code, reason] of [
            ['expired', 401, 'UNAUTHENTICATED', 'expired'],
            ['revoked', 403, 'PERMISSION_DENIED', 'assertion_revoked'],
        ] as const) {
            const scoped = makeClientWithTestCase(agent, testCase)
            try {
                const error = await scoped.client.peer
                    .verify({ assertion: ASSERTION, audience: 'peer' })
                    .catch((reason: unknown) => reason)
                expect(error).toBeInstanceOf(RuntimeHttpError)
                if (error instanceof RuntimeHttpError) {
                    expect(error.status).toBe(status)
                    expect(error.code).toBe(code)
                    expect(reasonOf(error)).toBe(reason)
                }
            } finally {
                scoped.close()
            }
        }

        const unavailable = makeClientWithTestCase(agent, 'unavailable')
        try {
            const error = await unavailable.client.peer
                .verify({ assertion: ASSERTION, audience: 'peer' })
                .catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(503)
                expect(error.code).toBe('UNAVAILABLE')
                expect(error.retryable).toBe(true)
                expect(reasonOf(error)).toBe('peer_unavailable')
            }
        } finally {
            unavailable.close()
        }
    })

    it('queries own-service access-log aggregates and maps refusals', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const query: AccessLogQuery = { window: '1h', limit: 2 }
        const response: AccessLogResponse = await client.accessLog.query(query)
        expect(response).toMatchObject({
            serviceId: 'svc_conformance',
            window: '1h',
            from: '2026-01-01T23:00:00.000Z',
            to: '2026-01-02T00:00:00.000Z',
            totalRequests: 1,
            statusClasses: { '2xx': 1 },
            hostnames: [{ hostname: 'api.example.com', requests: 1 }],
            paths: [{ path: '/api/orders', requests: 1 }],
            events: [
                expect.objectContaining({
                    id: 'al_1',
                    hostname: 'api.example.com',
                    status: 200,
                    statusClass: '2xx',
                }),
            ],
        })
        const queryRequest = agent.requests
            .filter((request) => request.url.startsWith('/api/v1/access-log'))
            .at(-1)
        expect(queryRequest?.method).toBe('GET')
        expect(queryRequest?.url).toContain('window=1h')
        expect(queryRequest?.url).toContain('limit=2')

        for (const [call, status, code, reason] of [
            [
                () => client.accessLog.query({ cursor: 'malformed' }),
                400,
                'INVALID_ARGUMENT',
                'invalid_cursor',
            ],
            [
                () => client.accessLog.query({ cursor: 'al_0' }),
                412,
                'FAILED_PRECONDITION',
                'cursor_expired',
            ],
            [
                () => client.accessLog.query({ hostname: 'other.example.com' }),
                403,
                'PERMISSION_DENIED',
                'host_not_owned',
            ],
        ] as const) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(status)
                expect(error.code).toBe(code)
                expect(reasonOf(error)).toBe(reason)
            }
        }

        const unconfigured = makeClientWithTestCase(
            agent,
            'source-unconfigured'
        )
        try {
            const error = await unconfigured.client.accessLog
                .query()
                .catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(412)
                expect(reasonOf(error)).toBe('access_log_source_unconfigured')
                expect(error.details).toMatchObject({
                    dependency: 'traefik-access-log',
                })
            }
        } finally {
            unconfigured.close()
        }

        const unavailable = makeClientWithTestCase(agent, 'unavailable')
        try {
            const error = await unavailable.client.accessLog
                .query()
                .catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(503)
                expect(error.code).toBe('UNAVAILABLE')
                expect(error.retryable).toBe(true)
                expect(reasonOf(error)).toBe('access_log_unavailable')
            }
        } finally {
            unavailable.close()
        }
    })

    it('reads rotated tokenFile credentials for peer and access-log calls', async () => {
        const agent = await startAgent()
        const directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-g05-token-'))
        tempDirs.push(directory)
        const tokenFile = join(directory, 'token')
        writeFileSync(tokenFile, `${TOKEN}\n`)

        const client = makeClient(agent, { token: undefined, tokenFile })
        const whoami = await client.whoami()
        expect(whoami.scopes).toEqual(
            expect.arrayContaining([
                'auth.peer',
                'auth.verify',
                'access_log.read',
            ])
        )
        await expect(
            client.peer.assertion({
                audience: 'peer',
                targetServiceId: 'svc_target',
                scopes: ['peer.read'],
            })
        ).resolves.toMatchObject({ keyId: 'pk_conformance_1' })
        await expect(client.accessLog.query()).resolves.toMatchObject({
            serviceId: 'svc_conformance',
        })
        const last = agent.requests.at(-1)
        expect(last?.headers.authorization).toBe(`Bearer ${TOKEN}`)

        writeFileSync(tokenFile, 'tok_valid\n')
        const missingScope = await client.accessLog
            .query()
            .catch((reason: unknown) => reason)
        expect(missingScope).toBeInstanceOf(RuntimeHttpError)
        if (missingScope instanceof RuntimeHttpError) {
            expect(missingScope.status).toBe(403)
            expect(missingScope.code).toBe('PERMISSION_DENIED')
        }
    })

    it('enforces G05 scopes, feature refusals and local feature gating', async () => {
        const agent = await startAgent()
        const limited = makeClient(agent, { token: 'tok_valid' })
        for (const call of [
            () =>
                limited.peer.assertion({
                    audience: 'peer',
                    targetServiceId: 'svc_target',
                    scopes: ['peer.read'],
                }),
            () =>
                limited.peer.verify({
                    assertion: ASSERTION,
                    audience: 'peer',
                }),
            () => limited.accessLog.query(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(403)
                expect(error.code).toBe('PERMISSION_DENIED')
            }
        }

        const rejected = await startAgent({
            rejectFeatures: ['auth', 'access_log'],
        })
        const rejectedClient = makeClient(rejected)
        for (const call of [
            () =>
                rejectedClient.peer.verify({
                    assertion: ASSERTION,
                    audience: 'peer',
                }),
            () => rejectedClient.accessLog.query(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (error instanceof RuntimeProtocolError) {
                expect(error.reason).toBe('feature-unsupported')
                expect(error.status).toBe(412)
            }
        }

        const gated = await startAgent({ features: ['identity'] })
        const gatedClient = makeClient(gated)
        await expect(gatedClient.info()).resolves.toMatchObject({
            features: ['identity'],
        })
        for (const call of [
            () =>
                gatedClient.peer.assertion({
                    audience: 'peer',
                    targetServiceId: 'svc_target',
                    scopes: ['peer.read'],
                }),
            () => gatedClient.accessLog.query(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (error instanceof RuntimeProtocolError) {
                expect(error.reason).toBe('feature-unsupported')
                expect(error.supportedFeatures).toEqual(['identity'])
            }
        }
        expect(
            gated.requests.every((request) => request.url === '/api/v1/meta')
        ).toBe(true)
    })
})
