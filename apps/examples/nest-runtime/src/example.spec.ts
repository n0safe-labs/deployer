/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the example socket/token env vars before compiling the app; they are runtime inputs, not build inputs */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { UnixTransport } from '@deployer/effect-unix'
import type { UnixTransportShape } from '@deployer/effect-unix'
import { unixFetch } from '@deployer/effect-unix/testing'
import {
    RuntimeClient,
    RuntimeHttpError,
    type RuntimeLogLine,
} from '@deployer/runtime-sdk'

import { AppModule } from './app.module'
import {
    EXAMPLE_LOG_LINES,
    EXAMPLE_METRICS_SNAPSHOT,
    EXAMPLE_SERVICES,
} from './runtime/services/runtime.service'
import {
    EXAMPLE_FULL_SCOPES,
    EXAMPLE_NO_LOGS_PRINCIPAL,
    EXAMPLE_NO_LOGS_SCOPES,
    EXAMPLE_NO_LOGS_TOKEN,
    EXAMPLE_PRINCIPAL,
    EXAMPLE_TOKEN,
} from './transport/token-verifier'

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
    let limitedClient: RuntimeClient
    let wrongTokenClient: RuntimeClient
    let socketPath: string
    let socketDir: string
    let booted = false

    beforeAll(async () => {
        // Short directory/socket names: the compiled-in Unix socket path limit
        // is 100 UTF-8 bytes on macOS.
        socketDir = mkdtempSync(join(tmpdir(), 'nrt-'))
        socketPath = join(socketDir, 's.sock')
        // Both reads happen at instantiation, not at import: the transport
        // factory resolves the socket path and `TokenVerifier` captures the
        // expected tokens in its constructor. Setting the environment here,
        // before `compile()`, is what points the binding at the temp socket
        // (and pins the tokens the clients below present).
        process.env.RUNTIME_EXAMPLE_SOCKET = socketPath
        process.env.RUNTIME_EXAMPLE_TOKEN = EXAMPLE_TOKEN
        process.env.RUNTIME_EXAMPLE_TOKEN_NO_LOGS = EXAMPLE_NO_LOGS_TOKEN

        const moduleRef = await Test.createTestingModule({
            imports: [AppModule],
        }).compile()
        app = moduleRef.createNestApplication()
        // `init()` runs the bootstrap hooks, and `serviceLifecycle` binds
        // the Unix transport there. No `listen()`: nothing here opens TCP.
        await app.init()

        client = new RuntimeClient({ socketPath, token: EXAMPLE_TOKEN })
        limitedClient = new RuntimeClient({
            socketPath,
            token: EXAMPLE_NO_LOGS_TOKEN,
        })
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
            await limitedClient.close()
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
            features: [
                'identity',
                'discovery',
                'config',
                'flags',
                'logs',
                'metrics',
                'jobs',
            ],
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
            scopes: [...EXAMPLE_FULL_SCOPES],
            protocolVersion: 1,
        })
    })

    it('returns whoami for the no-logs token with its narrower scopes', async () => {
        await expect(limitedClient.whoami()).resolves.toEqual({
            workloadId: EXAMPLE_NO_LOGS_PRINCIPAL.workloadId,
            serviceId: EXAMPLE_NO_LOGS_PRINCIPAL.serviceId,
            deploymentId: EXAMPLE_NO_LOGS_PRINCIPAL.deploymentId,
            projectId: EXAMPLE_NO_LOGS_PRINCIPAL.projectId,
            environment: EXAMPLE_NO_LOGS_PRINCIPAL.environment,
            node: EXAMPLE_NO_LOGS_PRINCIPAL.node,
            scopes: [...EXAMPLE_NO_LOGS_SCOPES],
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
        expect(res.body).toContain('/v1/logs')
        expect(res.body).toContain('/v1/metrics')
    })

    it('returns the deterministic log fixture for the default query', async () => {
        await expect(client.logs.query({ query: {} })).resolves.toEqual({
            lines: [...EXAMPLE_LOG_LINES],
            truncated: false,
        })
    })

    it('returns the newest log line and marks truncation when limit is 1', async () => {
        await expect(
            client.logs.query({ query: { limit: 1 } })
        ).resolves.toEqual({
            lines: [EXAMPLE_LOG_LINES[EXAMPLE_LOG_LINES.length - 1]],
            truncated: true,
        })
    })

    it('streams log lines lazily and closes when the reader stops early', async () => {
        const stream = client.logs.stream({ query: { tail: 200 } })
        const iterator = stream[Symbol.asyncIterator]()
        await expect(iterator.next()).resolves.toEqual({
            done: false,
            value: EXAMPLE_LOG_LINES[0],
        })
        await iterator.return?.()
        const next = await iterator.next()
        expect(next.done).toBe(true)
    })

    it('streams every fixture log line and closes', async () => {
        const lines: RuntimeLogLine[] = []
        for await (const line of client.logs.stream({
            query: { tail: 200 },
        })) {
            lines.push(line)
        }
        expect(lines).toEqual([...EXAMPLE_LOG_LINES])
    })

    it('rejects logs.query for the no-logs token with 403 FORBIDDEN', async () => {
        const error: unknown = await limitedClient.logs
            .query({ query: { limit: 10 } })
            .catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (error instanceof RuntimeHttpError) {
            expect(error.status).toBe(403)
            expect(error.code).toBe('FORBIDDEN')
            expect(error.message).toBe(
                'The Deployer Runtime API answered 403 (FORBIDDEN) for logs.query: Workload token lacks required scope: logs.read'
            )
        }
    })

    it('rejects the log stream lazily for the no-logs token with 403 FORBIDDEN', async () => {
        // Obtaining the iterable must not open the stream or throw; the scope
        // refusal lands on the first pull.
        const stream = limitedClient.logs.stream({ query: { tail: 10 } })
        const iterator = stream[Symbol.asyncIterator]()
        const error: unknown = await iterator
            .next()
            .catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (error instanceof RuntimeHttpError) {
            expect(error.status).toBe(403)
            expect(error.code).toBe('FORBIDDEN')
            expect(error.message).toBe(
                'The Deployer Runtime API answered 403 (FORBIDDEN) for logs.stream: Workload token lacks required scope: logs.read'
            )
        }
    })

    it('returns the deterministic metrics snapshot', async () => {
        await expect(client.metrics.snapshot({})).resolves.toEqual(
            EXAMPLE_METRICS_SNAPSHOT
        )
    })

    it('allows metrics for the no-logs token', async () => {
        await expect(limitedClient.metrics.snapshot({})).resolves.toEqual(
            EXAMPLE_METRICS_SNAPSHOT
        )
    })
})
