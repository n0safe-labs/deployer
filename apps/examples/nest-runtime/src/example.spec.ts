/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the example socket/token env vars before compiling the app; they are runtime inputs, not build inputs */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { UnixTransport } from '@deployer/effect-unix'
import type { UnixTransportShape } from '@deployer/effect-unix'
import { unixFetch } from '@deployer/effect-unix/testing'
import { RuntimeClient, RuntimeHttpError } from '@deployer/runtime-sdk'

import { AppModule } from './app.module'
import { EXAMPLE_SERVICES } from './runtime/services/runtime.service'
import { EXAMPLE_PRINCIPAL } from './transport/token-verifier'

import type { INestApplication } from '@nestjs/common'

/**
 * End to end over the real Nest binding and a real Unix socket.
 *
 * This is deliberately not the `@deployer/effect-unix/testing` harness: the
 * app module compiles exactly as in `main.ts`, `app.init()` runs the
 * lifecycle that binds the socket, and the assertions speak the wire
 * protocol through `@deployer/runtime-sdk`. There is no TCP `listen()` —
 * the Unix transport is the server.
 */
describe('example Nest runtime over Unix socket', () => {
    let app: INestApplication
    let client: RuntimeClient
    let wrongTokenClient: RuntimeClient
    let socketPath: string
    let socketDir: string
    let booted = false

    beforeAll(async () => {
        socketDir = mkdtempSync(join(tmpdir(), 'nest-runtime-example-'))
        socketPath = join(socketDir, 'runtime.sock')
        // Both reads happen at instantiation, not at import: the transport
        // factory resolves the socket path and `TokenVerifier` captures the
        // expected token in its constructor. Setting the environment here,
        // before `compile()`, is what points the binding at the temp socket
        // (and pins the token the clients below present).
        process.env.RUNTIME_EXAMPLE_SOCKET = socketPath
        process.env.RUNTIME_EXAMPLE_TOKEN = 'example-token'

        const moduleRef = await Test.createTestingModule({
            imports: [AppModule],
        }).compile()
        app = moduleRef.createNestApplication()
        // `init()` runs the bootstrap hooks, and `serviceLifecycle` binds
        // the Unix transport there. No `listen()`: nothing here opens TCP.
        await app.init()

        client = new RuntimeClient({ socketPath, token: 'example-token' })
        wrongTokenClient = new RuntimeClient({
            socketPath,
            token: 'wrong-token',
        })
        booted = true
    }, 30_000)

    afterAll(async () => {
        // Guarded so a failed boot is reported as itself, not masked by a
        // teardown `TypeError` on clients that were never assigned.
        if (booted) {
            await client.close()
            await wrongTokenClient.close()
            await app.close()
        }
        if (socketDir) {
            rmSync(socketDir, { recursive: true, force: true })
        }
    }, 30_000)

    it('binds the Unix transport at the configured socket path', () => {
        const transport = app.get<UnixTransportShape>(UnixTransport)
        expect(transport.socketPath).toBe(socketPath)
        expect(transport.isListening()).toBe(true)
    })

    it('returns info', async () => {
        await expect(client.info()).resolves.toEqual({
            protocolVersion: 1,
            minProtocolVersion: 1,
            maxProtocolVersion: 1,
            features: ['identity', 'discovery'],
        })
    })

    it('returns whoami for the verified principal', async () => {
        await expect(client.whoami()).resolves.toEqual({
            workloadId: EXAMPLE_PRINCIPAL.workloadId,
            serviceId: EXAMPLE_PRINCIPAL.serviceId,
            deploymentId: EXAMPLE_PRINCIPAL.deploymentId,
            projectId: EXAMPLE_PRINCIPAL.projectId,
            environment: EXAMPLE_PRINCIPAL.environment,
            node: EXAMPLE_PRINCIPAL.node,
            scopes: [...EXAMPLE_PRINCIPAL.scopes],
            protocolVersion: 1,
        })
    })

    it('resolves a known service and lists services', async () => {
        const worker = EXAMPLE_SERVICES.find(
            (service) => service.name === 'worker'
        )
        await expect(
            client.discovery.resolve({ params: { name: 'worker' } })
        ).resolves.toEqual(worker)
        await expect(client.discovery.list({})).resolves.toEqual({
            services: EXAMPLE_SERVICES,
        })
    })

    it('returns 404 for an unknown service', async () => {
        const error: unknown = await client.discovery
            .resolve({ params: { name: 'nope' } })
            .catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (error instanceof RuntimeHttpError) {
            expect(error.status).toBe(404)
        }
    })

    it('rejects a wrong token with 401 RuntimeHttpError', async () => {
        const error: unknown = await wrongTokenClient
            .whoami()
            .catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (error instanceof RuntimeHttpError) {
            expect(error.status).toBe(401)
        }
    })

    it('serves the OpenAPI document without auth', async () => {
        const res = await unixFetch(socketPath, '/openapi.json')
        expect(res.status).toBe(200)
        expect(res.body).toContain('/v1/meta/whoami')
    })
})
