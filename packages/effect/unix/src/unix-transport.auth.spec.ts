import { afterEach, describe, expect, it, vi } from 'vitest'

import { UnixAuthError } from './auth/auth.errors'
import { TestUnixTransport } from './testing/test-socket'

import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type {
    TestUnixAuthProvider,
    TestUnixTransportOptions,
} from './testing/test-socket'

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

const SPEC = {
    openapi: '3.1.0',
    info: { title: 'Runtime API', version: '1.0.0' },
    paths: {},
}

const running: TestUnixTransport[] = []

/**
 * The auth routes answer before the handler, so an empty router proves the
 * order: a request that reaches `/api/ping` without a provider would 404.
 */
async function start(
    auth: TestUnixAuthProvider,
    overrides: Partial<TestUnixTransportOptions> = {}
): Promise<TestUnixTransport> {
    const transport = await TestUnixTransport.start({
        router: {},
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

describe('workload auth on the unix transport', () => {
    it('answers /health without a token and never calls the provider', async () => {
        const verify = vi.fn(() => Promise.resolve(PRINCIPAL))
        const transport = await start({ verify })

        const response = await transport.fetch('/health')

        expect(response.status).toBe(200)
        expect(response.json()).toMatchObject({
            status: 'ok',
            state: 'listening',
        })
        expect(verify).not.toHaveBeenCalled()
    })

    it('rejects a request with no Authorization header', async () => {
        const verify = vi.fn(() => Promise.resolve(PRINCIPAL))
        const transport = await start({ verify })

        const response = await transport.fetch('/api/ping')

        expect(response.status).toBe(401)
        expect(response.json()).toMatchObject({
            code: 'UNAUTHENTICATED',
            requestId: expect.any(String),
        })
        expect(verify).not.toHaveBeenCalled()
    })

    it('rejects another authorization scheme as a malformed bearer', async () => {
        const transport = await start({
            verify: () => Promise.resolve(PRINCIPAL),
        })

        const response = await transport.fetch('/api/ping', {
            headers: { authorization: 'Basic dXNlcjpwYXNz' },
        })

        expect(response.status).toBe(401)
        expect(response.json()).toMatchObject({ code: 'UNAUTHENTICATED' })
    })

    it("maps a provider's UnixAuthError to its canonical status and code with reason", async () => {
        const transport = await start({
            verify: () =>
                Promise.reject(
                    new UnixAuthError({
                        status: 403,
                        code: 'SCOPE_MISSING',
                        message: 'The workload may not call this route.',
                    })
                ),
        })

        const response = await transport.fetch('/api/ping', {
            headers: { authorization: 'Bearer some-token' },
        })

        expect(response.status).toBe(403)
        expect(response.json()).toMatchObject({
            code: 'PERMISSION_DENIED',
            reason: 'SCOPE_MISSING',
            message: 'The workload may not call this route.',
            requestId: expect.any(String),
        })
    })

    it('hides an unknown provider failure behind a generic 500', async () => {
        const transport = await start({
            verify: () => Promise.reject(new Error('token=super-secret-token')),
        })

        const response = await transport.fetch('/api/ping', {
            headers: { authorization: 'Bearer some-token' },
        })

        expect(response.status).toBe(500)
        expect(response.json()).toMatchObject({
            code: 'INTERNAL',
            message: 'Internal server error',
        })
        expect(response.body).not.toContain('super-secret-token')
        expect(response.body).not.toContain('token=')
        expect(response.body).not.toContain(' at ')
    })

    it('never echoes the presented token in a rejection body', async () => {
        const transport = await start({
            verify: () =>
                Promise.reject(
                    new UnixAuthError({
                        status: 401,
                        code: 'UNAUTHENTICATED',
                        message: 'The credential is not valid.',
                    })
                ),
        })

        const response = await transport.fetch('/api/ping', {
            headers: { authorization: 'Bearer secret-token-value' },
        })

        expect(response.status).toBe(401)
        expect(response.body).not.toContain('secret-token-value')
    })

    it('serves a provided OpenAPI document without a token', async () => {
        const transport = await start(
            { verify: () => Promise.resolve(PRINCIPAL) },
            { spec: SPEC, specPath: '/openapi.json' }
        )

        const response = await transport.fetch('/openapi.json')

        expect(response.status).toBe(200)
        expect(response.json()).toEqual(SPEC)
    })
})
