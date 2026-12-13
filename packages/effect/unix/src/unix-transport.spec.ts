import { existsSync } from 'node:fs'

import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { implement } from '@orpc/server'
import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { UnixAuthError } from './auth/auth.errors'
import { TestUnixTransport } from './testing/test-socket'

import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type {
    TestUnixAuthProvider,
    TestUnixTransportOptions,
} from './testing/test-socket'
import type { UnixContext } from './unix-transport.options'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_1',
    serviceId: 'svc_api',
    deploymentId: 'dep_1',
    projectId: 'prj_1',
    environment: 'test',
    node: 'node_a',
    scopes: ['runtime:read'],
    expiresAt: Date.now() + 60_000,
}

/**
 * One provider for the whole file: the transport owns the rejection shape, so
 * this fixture only has to say which token is good.
 */
const auth: TestUnixAuthProvider = {
    verify({ token }) {
        if (token !== 'test-token') {
            return Promise.reject(
                new UnixAuthError({
                    status: 401,
                    code: 'UNAUTHORIZED',
                    message: 'A valid workload token is required.',
                })
            )
        }
        return Promise.resolve(PRINCIPAL)
    },
}

const contract = {
    ping: oc.meta(openapi({ method: 'GET', path: '/ping' })).output(
        z.object({
            ok: z.literal(true),
            requestId: z.string(),
            workloadId: z.string(),
        })
    ),
    fail: oc
        .meta(openapi({ method: 'GET', path: '/fail' }))
        .errors({ CONFLICT: { message: 'The resource is claimed' } }),
}

/**
 * The router under test. `$context<UnixContext>()` is what types the handler's
 * context; the plain object is a router, so no cast is needed at the harness
 * call.
 */
const router = {
    ping: implement(contract.ping)
        .$context<UnixContext>()
        .handler(({ context }) => ({
            ok: true as const,
            requestId: context.requestId,
            workloadId: context.workload.workloadId,
        })),
    fail: implement(contract.fail)
        .$context<UnixContext>()
        .handler(({ errors }) => {
            throw errors.CONFLICT()
        }),
}

const OPENAPI_DOCUMENT = {
    openapi: '3.1.0',
    info: { title: 'Runtime API', version: '1.0.0' },
    paths: { '/ping': { get: { responses: {} } } },
}

const running: TestUnixTransport[] = []

/** Starts a harness and registers it for the after-each cleanup. */
async function start(
    overrides: Partial<TestUnixTransportOptions> = {}
): Promise<TestUnixTransport> {
    const transport = await TestUnixTransport.start({
        router,
        auth,
        ...overrides,
    })
    running.push(transport)
    return transport
}

afterEach(async () => {
    const transports = running.splice(0)
    for (const transport of transports) {
        await transport.stop()
    }
})

describe('UnixTransport over a real socket', () => {
    it('serves an OpenAPI procedure at the prefix', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/ping', {
            headers: { authorization: 'Bearer test-token' },
        })

        expect(response.status).toBe(200)
        expect(response.headers['content-type']).toMatch(/application\/json/)
        expect(response.headers['x-deployer-runtime-version']).toBe('1')
        expect(response.json()).toMatchObject({
            ok: true,
            requestId: expect.any(String),
            workloadId: 'wl_1',
        })
        expect(transport.service.state()).toBe('listening')
        expect(transport.service.isListening()).toBe(true)
    })

    it('generates a request id and echoes it into the context', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/ping', {
            headers: { authorization: 'Bearer test-token' },
        })
        const requestId = response.headers['x-request-id']

        expect(requestId).toMatch(/^[0-9a-f-]{36}$/)
        expect(response.json()).toMatchObject({ requestId })
    })

    it('propagates a caller request id that is safe', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/ping', {
            headers: {
                authorization: 'Bearer test-token',
                'x-request-id': 'trace-abc.1',
            },
        })

        expect(response.headers['x-request-id']).toBe('trace-abc.1')
        expect(response.json()).toMatchObject({ requestId: 'trace-abc.1' })
    })

    it('replaces an unsafe caller request id instead of echoing it', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/ping', {
            headers: {
                authorization: 'Bearer test-token',
                'x-request-id': 'bad id',
            },
        })

        expect(response.headers['x-request-id']).not.toBe('bad id')
        expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
    })

    it('answers 404 for a path the router does not serve', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/nope', {
            headers: { authorization: 'Bearer test-token' },
        })

        expect(response.status).toBe(404)
        expect(response.json()).toMatchObject({
            code: 'NOT_FOUND',
            message: expect.any(String),
            requestId: expect.any(String),
        })
    })

    it('does not treat a string prefix as a path boundary', async () => {
        const transport = await start()

        const response = await transport.fetch('/api2/ping', {
            headers: { authorization: 'Bearer test-token' },
        })

        expect(response.status).toBe(404)
        expect(response.json()).toMatchObject({ code: 'NOT_FOUND' })
    })

    it('serves the OpenAPI document only when one was provided', async () => {
        const withoutDocument = await start()
        const absent = await withoutDocument.fetch('/api/openapi.json', {
            headers: { authorization: 'Bearer test-token' },
        })
        expect(absent.status).toBe(404)

        const withDocument = await start({
            spec: OPENAPI_DOCUMENT,
            specPath: '/openapi.json',
        })
        const document = await withDocument.fetch('/openapi.json')

        expect(document.status).toBe(200)
        expect(document.json()).toEqual(OPENAPI_DOCUMENT)
    })

    it('answers 413 when the declared body exceeds the limit', async () => {
        const transport = await start({ transport: { bodyLimitBytes: 64 } })

        const response = await transport.fetch('/api/ping', {
            method: 'POST',
            headers: {
                authorization: 'Bearer test-token',
                'content-type': 'application/json',
                'content-length': '256',
            },
            body: JSON.stringify({ data: 'x'.repeat(240) }),
        })

        expect(response.status).toBe(413)
        expect(response.json()).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            requestId: expect.any(String),
        })
    })

    it('serves a typed error from a procedure', async () => {
        const transport = await start()

        const response = await transport.fetch('/api/fail', {
            headers: { authorization: 'Bearer test-token' },
        })

        expect(response.status).toBe(409)
        expect(response.body).toContain('CONFLICT')
    })

    it('close() unlinks the socket and the ready file, idempotently', async () => {
        const transport = await start()
        expect(existsSync(transport.readyFilePath)).toBe(true)

        await Effect.runPromise(transport.service.close())
        expect(existsSync(transport.socketPath)).toBe(false)
        expect(existsSync(transport.readyFilePath)).toBe(false)
        expect(transport.service.state()).toBe('closed')
        expect(transport.service.isListening()).toBe(false)

        await expect(
            Effect.runPromise(transport.service.close())
        ).resolves.toBeUndefined()
    })
})
