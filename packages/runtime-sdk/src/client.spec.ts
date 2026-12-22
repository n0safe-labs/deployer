import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { OpenAPIHandler } from '@orpc/openapi/node'
import { implement } from '@orpc/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RuntimeClient } from './client'
import { runtimeAppContract } from './contract'
import {
    PlatformAbsentError,
    PlatformProtocolError,
    RuntimeAbortError,
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    isRuntimeError,
} from './errors'

import type { RuntimeClientOptions, RuntimeInfo, RuntimeWhoami } from './client'

const TOKEN = 'test-token'

const whoamiFixture: RuntimeWhoami = {
    workloadId: 'wl_api',
    serviceId: 'svc_api',
    deploymentId: 'dep_1',
    projectId: 'prj_1',
    environment: 'prod',
    node: 'node_a',
    scopes: ['logs.read'],
    protocolVersion: 1,
}

const infoFixture: RuntimeInfo = {
    protocolVersion: 1,
    minProtocolVersion: 1,
    maxProtocolVersion: 1,
    features: ['identity', 'discovery'],
}

const workerFixture = {
    name: 'worker',
    endpoint: 'http://worker:3000',
    healthy: true,
    replicas: 3,
    deploymentId: null,
}

/**
 * The agent as it really is: contract procedures behind the real
 * `OpenAPIHandler`, served over a real Unix socket by `node:http`.
 *
 * Nothing here mocks the transport. The failures this SDK must handle
 * (ENOENT, an error body, an abort) are socket and HTTP semantics, and a fake
 * fetch would hide exactly the cases the integration test exists for.
 */
const router = {
    meta: {
        info: implement(runtimeAppContract.meta.info).handler(
            () => infoFixture
        ),
        whoami: implement(runtimeAppContract.meta.whoami).handler(
            () => whoamiFixture
        ),
    },
    discovery: {
        resolve: implement(runtimeAppContract.discovery.resolve).handler(
            ({ input, errors }) => {
                if (input.params.name === 'missing') {
                    // Echo a credential in the message on purpose: the client
                    // must redact it before the caller ever sees the error.
                    throw errors.NOT_FOUND({
                        message: `Service missing was not found; presented Bearer ${TOKEN}.`,
                        data: {
                            statusCode: 404,
                            code: 'NOT_FOUND',
                            message: 'Service not found',
                            orpcCode: 'NOT_FOUND',
                        },
                    })
                }
                return { ...workerFixture, name: input.params.name }
            }
        ),
        list: implement(runtimeAppContract.discovery.list).handler(() => ({
            services: [workerFixture],
        })),
    },
}

const handler = new OpenAPIHandler(router)

describe('RuntimeClient over a real Unix socket', () => {
    let directory: string
    let socketPath: string
    let server: Server
    let clients: RuntimeClient[]
    let authHeaders: string[]
    let requestUrls: string[]

    beforeEach(async () => {
        vi.unstubAllEnvs()
        // The host may itself be a Deployer workload, or a developer's shell may
        // export these. Every test starts from an explicitly absent platform.
        vi.stubEnv('DEPLOYER_RUNTIME_SOCKET', '')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN', '')
        vi.stubEnv('DEPLOYER_RUNTIME_PROTOCOL', '')

        directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-'))
        socketPath = join(directory, 'runtime.sock')
        clients = []
        authHeaders = []
        requestUrls = []

        server = createServer((request, response) => {
            const authorization = request.headers.authorization
            if (authorization !== undefined) authHeaders.push(authorization)
            requestUrls.push(request.url ?? '')
            void handler
                .handle(request, response, {
                    prefix: '/api',
                    context: {},
                })
                .then((result) => {
                    if (!result.matched) response.writeHead(404).end()
                })
        })
        await new Promise<void>((resolve) => {
            server.listen(socketPath, resolve)
        })
    })

    afterEach(async () => {
        await Promise.all(clients.map((client) => client.close()))
        clients = []
        // The SDK keeps connections alive; drop them before `close()` waits.
        server.closeAllConnections()
        await new Promise<void>((resolve) => {
            server.close(() => {
                resolve()
            })
        })
        rmSync(directory, { recursive: true, force: true })
        vi.unstubAllEnvs()
    })

    const makeClient = (options?: RuntimeClientOptions): RuntimeClient => {
        const client = new RuntimeClient(options)
        clients.push(client)
        return client
    }

    it('sends whoami with the bearer credential and returns the identity', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const me = await client.whoami()

        expect(me).toEqual(whoamiFixture)
        // Lazy negotiation calls meta.info once before the first non-info call.
        expect(authHeaders).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`])
        expect(requestUrls).toEqual(['/api/v1/meta', '/api/v1/meta/whoami'])
    }, 10_000)

    it('reads the protocol range from info', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        await expect(client.info()).resolves.toEqual(infoFixture)
    }, 10_000)

    it('resolves a service by name on its contract path', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const service = await client.discovery.resolve({
            params: { name: 'worker' },
        })

        expect(service).toEqual(workerFixture)
        expect(requestUrls.at(-1)).toBe('/api/v1/discovery/services/worker')
    }, 10_000)

    it('lists services through the collection path', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        await expect(client.discovery.list({})).resolves.toEqual({
            services: [workerFixture],
        })
    }, 10_000)

    it('turns a contract error into a redacted RuntimeHttpError', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const error = await client.discovery
            .resolve({ params: { name: 'missing' } })
            .then(
                () => undefined,
                (reason: unknown) => reason
            )

        expect(isRuntimeError(error)).toBe(true)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (!(error instanceof RuntimeHttpError)) {
            throw new Error('expected a RuntimeHttpError')
        }
        expect(error.status).toBe(404)
        expect(error.code).toBe('NOT_FOUND')
        expect(error.retryable).toBe(false)
        expect(error.message).not.toContain(TOKEN)
        expect(error.message).toContain('[REDACTED]')
    }, 10_000)

    it('reports availability from the socket file and the credential', async () => {
        const live = makeClient({ socketPath, token: TOKEN })
        const missingSocket = makeClient({
            socketPath: join(directory, 'missing.sock'),
            token: TOKEN,
        })
        const missingToken = makeClient({
            socketPath,
            tokenFile: join(directory, 'missing-token'),
        })

        expect(live.isAvailable()).toBe(true)
        expect(missingSocket.isAvailable()).toBe(false)
        expect(missingToken.isAvailable()).toBe(false)
    }, 10_000)

    it('fails before I/O when no token can be found', async () => {
        const client = makeClient({
            socketPath,
            token: '',
            tokenFile: join(directory, 'missing-token'),
        })

        await expect(client.info()).rejects.toBeInstanceOf(PlatformAbsentError)
        expect(requestUrls).toEqual([])
    }, 10_000)

    it('fails with PlatformAbsentError when no socket is configured', async () => {
        const client = makeClient()

        expect(client.isAvailable()).toBe(false)
        await expect(client.info()).rejects.toBeInstanceOf(PlatformAbsentError)
        expect(requestUrls).toEqual([])
    }, 10_000)

    it('rejects a declared protocol it does not speak before any request', async () => {
        vi.stubEnv('DEPLOYER_RUNTIME_PROTOCOL', '2')
        const client = makeClient({ socketPath, token: TOKEN })

        const error = await client.info().then(
            () => undefined,
            (reason: unknown) => reason
        )

        expect(error).toBeInstanceOf(PlatformProtocolError)
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (!(error instanceof RuntimeProtocolError)) {
            throw new Error('expected a RuntimeProtocolError')
        }
        expect(error.expectedVersion).toBe('1')
        expect(error.actualVersion).toBe('2')
        expect(error.source).toBe('platform')
        expect(error.reason).toBe('version-mismatch')
        expect(error.retryable).toBe(false)
        expect(client.isAvailable()).toBe(false)
        expect(requestUrls).toEqual([])
    }, 10_000)

    it('closes idempotently and refuses calls afterwards', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        await client.close()
        await client.close()

        expect(client.isAvailable()).toBe(false)
        await expect(client.info()).rejects.toBeInstanceOf(RuntimeAbortError)
    }, 10_000)

    it('falls back to the injected socket and token environment', async () => {
        vi.stubEnv('DEPLOYER_RUNTIME_SOCKET', socketPath)
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN', 'env-token')
        vi.stubEnv(
            'DEPLOYER_RUNTIME_TOKEN_FILE',
            join(directory, 'missing-token')
        )
        const client = makeClient()

        expect(client.isAvailable()).toBe(true)
        await expect(client.whoami()).resolves.toEqual(whoamiFixture)
        expect(authHeaders.at(-1)).toBe('Bearer env-token')
    }, 10_000)

    it('surfaces a missing socket file as RuntimeNetworkError ENOENT', async () => {
        const client = makeClient({
            socketPath: join(directory, 'missing.sock'),
            token: TOKEN,
        })

        expect(client.isAvailable()).toBe(false)

        const error = await client.info().then(
            () => undefined,
            (reason: unknown) => reason
        )

        expect(error).toBeInstanceOf(RuntimeNetworkError)
        if (!(error instanceof RuntimeNetworkError)) {
            throw new Error('expected a RuntimeNetworkError')
        }
        expect(error.errno).toBe('ENOENT')
    }, 10_000)

    it('disposes through Symbol.asyncDispose', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        await client[Symbol.asyncDispose]()

        expect(client.isAvailable()).toBe(false)
    }, 10_000)
})
