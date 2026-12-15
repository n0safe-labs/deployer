import { eventIterator, oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { implement, ORPCError, withEventMeta } from '@orpc/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { UnixAuthError } from './auth/auth.errors'
import { TestUnixTransport } from './testing/test-socket'
import { unixFetch } from './testing/unix-fetch'

import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type {
    TestUnixAuthProvider,
    TestUnixTransportOptions,
} from './testing/test-socket'
import type { UnixContext } from './unix-transport.options'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_protocol',
    serviceId: 'svc_protocol',
    deploymentId: 'dep_protocol',
    projectId: 'prj_protocol',
    environment: 'test',
    node: 'node_protocol',
    scopes: ['identity', 'discovery', 'logs.read'],
    expiresAt: Date.now() + 60_000,
}

const AUTH_HEADERS = { authorization: 'Bearer protocol-token' }

const pingContract = oc
    .meta(openapi({ method: 'GET', path: '/ping' }))
    .output(z.object({ ok: z.literal(true) }))

const slowContract = oc
    .meta(openapi({ method: 'GET', path: '/slow' }))
    .output(z.object({ ok: z.literal(true) }))

const deniedContract = oc
    .meta(openapi({ method: 'GET', path: '/denied' }))
    .output(z.object({ ok: z.literal(true) }))

const streamContract = oc
    .meta(openapi({ method: 'GET', path: '/stream' }))
    .output(eventIterator(z.object({ id: z.string(), text: z.string() })))

const router = {
    ping: implement(pingContract)
        .$context<UnixContext>()
        .handler(() => ({ ok: true as const })),
    slow: implement(slowContract)
        .$context<UnixContext>()
        .handler(async () => {
            await new Promise((resolve) => setTimeout(resolve, 150))
            return { ok: true as const }
        }),
    denied: implement(deniedContract)
        .$context<UnixContext>()
        .handler(() => {
            throw new ORPCError('PERMISSION_DENIED', {
                message: 'The workload is not allowed',
                data: {
                    statusCode: 403,
                    code: 'PERMISSION_DENIED',
                    message: 'The workload is not allowed',
                    orpcCode: 'PERMISSION_DENIED',
                    details: {
                        feature: 'logs',
                        supportedFeatures: ['identity', 'discovery'],
                    },
                },
            })
        }),
    stream: implement(streamContract)
        .$context<UnixContext>()
        .handler(async function* ({ context }) {
            await Promise.resolve()
            const after = context.request.headers['last-event-id']
            if (after !== 'c1') {
                yield withEventMeta({ id: 'c1', text: 'one' }, { id: 'c1' })
            }
            yield withEventMeta({ id: 'c2', text: 'two' }, { id: 'c2' })
        }),
}

const running: TestUnixTransport[] = []

async function start(
    overrides: Partial<TestUnixTransportOptions> = {}
): Promise<TestUnixTransport> {
    const transport = await TestUnixTransport.start({
        router: router as never,
        auth: { verify: () => Promise.resolve(PRINCIPAL) },
        ...overrides,
    })
    running.push(transport)
    return transport
}

afterEach(async () => {
    for (const transport of running.splice(0)) await transport.stop()
})

describe('runtime protocol version negotiation', () => {
    it('answers 426 for a missing version header before auth or handler', async () => {
        const verify = vi.fn(() => Promise.resolve(PRINCIPAL))
        const handler = vi.fn(() => ({ ok: true as const }))
        const transport = await TestUnixTransport.start({
            router: {
                ping: implement(pingContract)
                    .$context<UnixContext>()
                    .handler(handler),
            } as never,
            auth: { verify },
        })
        running.push(transport)

        const response = await unixFetch(transport.socketPath, '/api/ping', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(426)
        expect(response.headers['x-deployer-runtime-version']).toBe('1')
        expect(response.headers['x-deployer-runtime-version-min']).toBe('1')
        expect(response.headers['x-deployer-runtime-version-max']).toBe('1')
        expect(response.headers['x-request-id']).toBeTypeOf('string')
        const body = response.json<Record<string, unknown>>()
        expect(body).toMatchObject({
            code: 'FAILED_PRECONDITION',
            message: expect.any(String),
            requestId: response.headers['x-request-id'],
            minVersion: 1,
            maxVersion: 1,
        })
        expect(body).not.toHaveProperty('actualVersion')
        expect(verify).not.toHaveBeenCalled()
        expect(handler).not.toHaveBeenCalled()
    })

    it('answers 426 before bearer auth when both version and token are missing', async () => {
        const transport = await start()

        const response = await unixFetch(transport.socketPath, '/api/ping')

        expect(response.status).toBe(426)
        expect(response.json()).toMatchObject({
            code: 'FAILED_PRECONDITION',
        })
    })

    it('answers 426 for non-numeric, too-old and too-new versions', async () => {
        const transport = await start()

        for (const [value, actual] of [
            ['abc', 'abc'],
            ['0', '0'],
            ['2', '2'],
        ] as const) {
            const response = await unixFetch(
                transport.socketPath,
                '/api/ping',
                {
                    headers: {
                        ...AUTH_HEADERS,
                        'x-deployer-runtime-version': value,
                    },
                }
            )
            expect(response.status).toBe(426)
            expect(response.json()).toMatchObject({
                code: 'FAILED_PRECONDITION',
                minVersion: 1,
                maxVersion: 1,
                actualVersion: actual,
            })
            expect(response.headers['x-deployer-runtime-version-min']).toBe('1')
            expect(response.headers['x-deployer-runtime-version-max']).toBe('1')
        }
    })

    it('accepts the required version and still enforces bearer auth after it', async () => {
        const transport = await start()

        const missingToken = await unixFetch(
            transport.socketPath,
            '/api/ping',
            {
                headers: { 'x-deployer-runtime-version': '1' },
            }
        )
        expect(missingToken.status).toBe(401)
        expect(missingToken.json()).toMatchObject({
            code: 'UNAUTHENTICATED',
        })

        const ok = await transport.fetch('/api/ping', {
            headers: AUTH_HEADERS,
        })
        expect(ok.status).toBe(200)
        expect(ok.headers['x-deployer-runtime-version']).toBe('1')
        expect(ok.headers['x-request-id']).toBeTypeOf('string')
    })

    it('runs body limit before version negotiation and prefix before both', async () => {
        const transport = await start({
            transport: { bodyLimitBytes: 64 },
        })

        const tooLarge = await unixFetch(transport.socketPath, '/api/ping', {
            method: 'POST',
            headers: {
                ...AUTH_HEADERS,
                'content-type': 'application/json',
                'content-length': '256',
            },
            body: JSON.stringify({ data: 'x'.repeat(240) }),
        })
        expect(tooLarge.status).toBe(413)
        expect(tooLarge.json()).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
        })
        expect(tooLarge.headers.connection).toBe('close')

        const outside = await unixFetch(transport.socketPath, '/other')
        expect(outside.status).toBe(404)
        expect(outside.json()).toMatchObject({ code: 'NOT_FOUND' })
    })

    it('can disable enforcement and advertises the configured version', async () => {
        const transport = await start({
            transport: {
                protocol: {
                    version: 2,
                    minVersion: 1,
                    maxVersion: 2,
                    enforce: false,
                },
            },
        })

        const raw = await unixFetch(transport.socketPath, '/api/ping', {
            headers: AUTH_HEADERS,
        })
        expect(raw.status).toBe(200)
        expect(raw.headers['x-deployer-runtime-version']).toBe('2')
    })
})

describe('runtime transport canonical errors and deadline', () => {
    it('sends the canonical envelope for contract ORPC errors with request id and details', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/denied', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(403)
        const body = response.json<Record<string, unknown>>()
        expect(body).toMatchObject({
            code: 'PERMISSION_DENIED',
            message: 'The workload is not allowed',
            requestId: response.headers['x-request-id'],
            details: {
                feature: 'logs',
                supportedFeatures: ['identity', 'discovery'],
            },
        })
        expect(body).toHaveProperty('data')
    })

    it('maps detailed auth errors to canonical codes with original reason', async () => {
        const auth: TestUnixAuthProvider = {
            verify: () =>
                Promise.reject(
                    new UnixAuthError({
                        status: 401,
                        code: 'WORKLOAD_TOKEN_EXPIRED',
                        message: 'The workload token expired.',
                    })
                ),
        }
        const transport = await start({ auth })

        const response = await transport.fetch('/api/ping', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(401)
        expect(response.json()).toMatchObject({
            code: 'UNAUTHENTICATED',
            reason: 'WORKLOAD_TOKEN_EXPIRED',
            requestId: response.headers['x-request-id'],
        })
    })

    it('answers 504 DEADLINE_EXCEEDED when the handler has not started a response by the deadline', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/slow', {
            headers: {
                ...AUTH_HEADERS,
                'x-deployer-timeout-ms': '20',
            },
        })

        expect(response.status).toBe(504)
        expect(response.json()).toMatchObject({
            code: 'DEADLINE_EXCEEDED',
            retryable: false,
            reason: 'deadline_exceeded',
            requestId: response.headers['x-request-id'],
        })
    })

    it('rejects a malformed timeout header with 400 INVALID_ARGUMENT', async () => {
        const transport = await start()

        for (const value of ['abc', '0', '-1']) {
            const response = await transport.fetch('/api/ping', {
                headers: {
                    ...AUTH_HEADERS,
                    'x-deployer-timeout-ms': value,
                },
            })
            expect(response.status).toBe(400)
            expect(response.json()).toMatchObject({
                code: 'INVALID_ARGUMENT',
                requestId: response.headers['x-request-id'],
            })
        }
    })
})

describe('runtime transport SSE', () => {
    it('streams eventIterator output with event ids and SSE response headers', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/stream', {
            headers: {
                ...AUTH_HEADERS,
                accept: 'text/event-stream',
            },
        })

        expect(response.status).toBe(200)
        expect(response.headers['content-type']).toMatch(/text\/event-stream/)
        expect(response.headers['cache-control']).toBe('no-cache')
        expect(response.headers['x-accel-buffering']).toBe('no')
        expect(response.headers['x-deployer-runtime-version']).toBe('1')
        expect(response.headers['x-request-id']).toBeTypeOf('string')
        expect(response.body).toContain('id: c1')
        expect(response.body).toContain('id: c2')
        expect(response.body).toContain('"text":"one"')
        expect(response.body).toContain('"text":"two"')
    })

    it('passes Last-Event-ID to the SSE handler for resume', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/stream', {
            headers: {
                ...AUTH_HEADERS,
                accept: 'text/event-stream',
                'last-event-id': 'c1',
            },
        })

        expect(response.status).toBe(200)
        expect(response.body).not.toContain('id: c1')
        expect(response.body).toContain('id: c2')
        expect(response.body).toContain('"text":"two"')
    })
})
