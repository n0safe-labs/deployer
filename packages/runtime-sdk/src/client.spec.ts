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
    RuntimeAbortError,
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    isRuntimeError,
} from './errors'

import type {
    RuntimeAppJob,
    RuntimeClientOptions,
    RuntimeConfigSnapshot,
    RuntimeFlagsEvaluations,
    RuntimeInfo,
    RuntimeJobRun,
    RuntimeJobSchedule,
    RuntimeLogLine,
    RuntimeWhoami,
} from './client'
import type { RuntimeAppClient } from './contract'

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

type RuntimeLogsPage = Awaited<ReturnType<RuntimeAppClient['logs']['query']>>

const logsPageFixture: RuntimeLogsPage = {
    lines: [
        {
            id: 'line_1',
            containerId: 'container_1',
            containerName: 'worker-1',
            at: '2026-12-14T00:00:00.000Z',
            stream: 'stdout',
            level: 'info',
            text: 'listening on :3000',
        },
    ],
    truncated: false,
}

// Two explicit lines, not an index into the page fixture: the stream must be
// proven to yield each line it receives, not to echo a reused object.
const streamedLineFixtures: [RuntimeLogLine, RuntimeLogLine] = [
    {
        id: 'line_2',
        containerId: 'container_1',
        containerName: 'worker-1',
        at: '2026-12-14T00:00:01.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'handling request',
    },
    {
        id: 'line_3',
        containerId: 'container_1',
        containerName: 'worker-1',
        at: '2026-12-14T00:00:02.000Z',
        stream: 'stderr',
        level: 'warn',
        text: 'retrying upstream',
    },
]

type RuntimeMetricsSnapshot = Awaited<
    ReturnType<RuntimeAppClient['metrics']['snapshot']>
>

const metricsSnapshotFixture: RuntimeMetricsSnapshot = {
    containers: [
        {
            containerId: 'container_1',
            containerName: 'worker-1',
            cpuUsage: 12.34,
            memoryUsage: 52_428_800,
            memoryLimit: 134_217_728,
            at: '2026-12-14T00:00:00.000Z',
        },
    ],
    at: '2026-12-14T00:00:00.000Z',
}

const configSnapshotFixture: RuntimeConfigSnapshot = {
    deploymentId: 'dep_1',
    serviceId: 'svc_api',
    projectId: 'prj_1',
    environment: 'prod',
    environmentId: 'env_1',
    environmentName: 'Production',
    environmentKind: 'production',
    variables: [
        {
            key: 'DATABASE_URL',
            source: 'project',
            scope: 'runtime',
            secret: false,
            value: 'postgres://db/app',
        },
        {
            key: 'API_KEY',
            source: 'service',
            scope: 'both',
            secret: true,
            value: null,
        },
    ],
    generatedAt: '2026-12-14T00:00:00.000Z',
}

const flagsEvaluationsFixture: RuntimeFlagsEvaluations = {
    evaluations: [
        {
            key: 'new-ui',
            value: true,
            kind: 'boolean',
            source: 'flag',
            reason: 'matched',
            flagId: 'flag_1',
            scopeKind: 'project',
        },
        {
            key: 'pricing',
            value: { tier: 'pro' },
            kind: 'json',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        },
    ],
    generatedAt: '2026-12-14T00:00:00.000Z',
}

const jobScheduleFixture: RuntimeJobSchedule = {
    id: 'job_1',
    serviceId: 'svc_api',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: null,
    steps: [
        {
            name: 'migrate',
            image: null,
            command: 'bun run migrate',
            timeoutSeconds: 60,
        },
    ],
    retries: 2,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'skip',
    retryBackoffSeconds: 30,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
    rowVersion: 1,
    refusal: null,
    nextRunAt: '2026-12-15T03:00:00.000Z',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
}

const appJobFixture: RuntimeAppJob = {
    id: 'app_job_1',
    serviceId: 'svc_api',
    deploymentId: 'dep_1',
    status: 'queued',
    command: 'bun run backup',
    result: null,
    error: null,
    attempt: 1,
    maxAttempts: 1,
    timeoutSeconds: 60,
    ttlSeconds: 120,
    createdAt: '2026-12-14T00:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    expiresAt: '2026-12-14T00:02:00.000Z',
}

const jobRunFixture: RuntimeJobRun = {
    id: 'run_1',
    scheduleId: 'job_1',
    status: 'success',
    trigger: 'clock',
    actor: null,
    scheduledFor: '2026-12-14T03:00:00.000Z',
    attempt: 1,
    hasLogs: true,
    startedAt: '2026-12-14T03:00:01.000Z',
    finishedAt: '2026-12-14T03:00:05.000Z',
    exitCode: 0,
    containerId: 'container_1',
    error: null,
    createdAt: '2026-12-14T03:00:00.000Z',
}

// Set by the handlers and reset per test; the router is built once, so the
// sink lives at module scope.
let capturedLimit: number | undefined
let capturedJobLimit: number | undefined
let capturedEnqueueBody: unknown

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
    config: {
        get: implement(runtimeAppContract.config.get).handler(
            () => configSnapshotFixture
        ),
    },
    flags: {
        evaluate: implement(runtimeAppContract.flags.evaluate).handler(
            ({ input, errors }) => {
                if (input.query?.subjectId === 'forbidden') {
                    throw errors.FORBIDDEN({
                        message:
                            'Workload token lacks required scope: flags.read',
                        data: {
                            statusCode: 403,
                            code: 'FORBIDDEN',
                            message:
                                'Workload token lacks required scope: flags.read',
                            orpcCode: 'FORBIDDEN',
                        },
                    })
                }
                return flagsEvaluationsFixture
            }
        ),
    },
    jobs: {
        list: implement(runtimeAppContract.jobs.list).handler(() => ({
            jobs: [jobScheduleFixture],
        })),
        listRuns: implement(runtimeAppContract.jobs.listRuns).handler(
            ({ input, errors }) => {
                capturedJobLimit = input.query.limit
                if (input.params.id === 'upstream') {
                    throw errors.BAD_GATEWAY({
                        message: 'Could not read job runs: docker down',
                        data: {
                            statusCode: 502,
                            code: 'BAD_GATEWAY',
                            message: 'Could not read job runs: docker down',
                            orpcCode: 'BAD_GATEWAY',
                        },
                    })
                }
                return { runs: [jobRunFixture] }
            }
        ),
        enqueue: implement(runtimeAppContract.jobs.enqueue).handler(
            ({ input }) => {
                capturedEnqueueBody = input
                return appJobFixture
            }
        ),
        get: implement(runtimeAppContract.jobs.get).handler(
            ({ input, errors }) => {
                if (input.params.id === 'missing') {
                    throw errors.NOT_FOUND({
                        message: "App job 'missing' not found",
                        data: {
                            statusCode: 404,
                            code: 'NOT_FOUND',
                            message: "App job 'missing' not found",
                            orpcCode: 'NOT_FOUND',
                        },
                    })
                }
                return appJobFixture
            }
        ),
    },
    logs: {
        query: implement(runtimeAppContract.logs.query).handler(({ input }) => {
            capturedLimit = input.query.limit
            return logsPageFixture
        }),
        stream: implement(runtimeAppContract.logs.stream).handler(
            async function* () {
                // An async generator, not an array: the handler must answer an
                // iterator so the OpenAPI handler writes `text/event-stream`,
                // exactly like the agent.
                await Promise.resolve()
                yield streamedLineFixtures[0]
                yield streamedLineFixtures[1]
            }
        ),
    },
    metrics: {
        snapshot: implement(runtimeAppContract.metrics.snapshot).handler(
            () => metricsSnapshotFixture
        ),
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
        capturedLimit = undefined
        capturedJobLimit = undefined
        capturedEnqueueBody = undefined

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
        expect(authHeaders).toEqual([`Bearer ${TOKEN}`])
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

    it('reads the config snapshot on its contract path with the bearer credential', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const snapshot = await client.config.get({})

        expect(snapshot).toEqual(configSnapshotFixture)
        expect(requestUrls.at(-1)).toBe('/api/v1/config')
        expect(authHeaders.at(-1)).toBe(`Bearer ${TOKEN}`)
    }, 10_000)

    it('evaluates flags with optional query encoding and returns evaluations', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const filtered = await client.flags.evaluate({
            query: { keys: 'a,b', subjectId: 'user-1' },
        })

        expect(filtered).toEqual(flagsEvaluationsFixture)
        expect(requestUrls.at(-1)).toBe(
            '/api/v1/flags?keys=a%2Cb&subjectId=user-1'
        )
        expect(authHeaders.at(-1)).toBe(`Bearer ${TOKEN}`)

        const unfiltered = await client.flags.evaluate({})

        expect(unfiltered).toEqual(flagsEvaluationsFixture)
        expect(requestUrls.at(-1)).toBe('/api/v1/flags')

        const emptyQuery = await client.flags.evaluate({ query: {} })

        expect(emptyQuery).toEqual(flagsEvaluationsFixture)
        expect(requestUrls.at(-1)).toBe('/api/v1/flags')
    }, 10_000)

    it('lists job schedules and job runs on their contract paths', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const jobs = await client.jobs.list({})

        expect(jobs).toEqual({ jobs: [jobScheduleFixture] })
        expect(requestUrls.at(-1)).toBe('/api/v1/jobs')

        const runs = await client.jobs.listRuns({
            params: { id: 'job 1' },
            query: { limit: 10 },
        })

        expect(runs).toEqual({ runs: [jobRunFixture] })
        expect(capturedJobLimit).toBe(10)
        expect(requestUrls.at(-1)).toBe('/api/v1/jobs/job%201/runs?limit=10')
        expect(authHeaders.at(-1)).toBe(`Bearer ${TOKEN}`)

        const defaultRuns = await client.jobs.listRuns({
            params: { id: 'job-1' },
            query: {},
        })

        expect(defaultRuns).toEqual({ runs: [jobRunFixture] })
        expect(capturedJobLimit).toBe(50)
        expect(requestUrls.at(-1)).toBe('/api/v1/jobs/job-1/runs')
    }, 10_000)

    it('enqueues a durable app job on POST /api/v1/jobs and polls it on GET /api/v1/jobs/{id}', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const body = {
            command: 'bun run backup',
            payload: { dryRun: false },
            idempotencyKey: 'backup-1',
            timeoutSeconds: 60,
        }
        const job = await client.jobs.enqueue(body)

        expect(job).toEqual(appJobFixture)
        expect(requestUrls.at(-1)).toBe('/api/v1/jobs')
        expect(authHeaders.at(-1)).toBe(`Bearer ${TOKEN}`)
        expect(capturedEnqueueBody).toEqual(body)

        const fetched = await client.jobs.get({ params: { id: 'job 1' } })

        expect(fetched).toEqual(appJobFixture)
        expect(requestUrls.at(-1)).toBe('/api/v1/jobs/job%201')
        expect(authHeaders.at(-1)).toBe(`Bearer ${TOKEN}`)
    }, 10_000)

    it('maps 404 for an unknown app job', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const error = await client.jobs
            .get({ params: { id: 'missing' } })
            .then(
                () => undefined,
                (reason: unknown) => reason
            )

        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (!(error instanceof RuntimeHttpError)) {
            throw new Error('expected a RuntimeHttpError')
        }
        expect(error.status).toBe(404)
        expect(error.code).toBe('NOT_FOUND')
    }, 10_000)

    it('maps 403 and 502 contract errors on the new procedures', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const forbidden = await client.flags
            .evaluate({ query: { subjectId: 'forbidden' } })
            .then(
                () => undefined,
                (reason: unknown) => reason
            )

        expect(forbidden).toBeInstanceOf(RuntimeHttpError)
        if (!(forbidden instanceof RuntimeHttpError)) {
            throw new Error('expected a RuntimeHttpError')
        }
        expect(forbidden.status).toBe(403)
        expect(forbidden.code).toBe('FORBIDDEN')
        expect(forbidden.retryable).toBe(false)

        const badGateway = await client.jobs
            .listRuns({ params: { id: 'upstream' }, query: { limit: 10 } })
            .then(
                () => undefined,
                (reason: unknown) => reason
            )

        expect(badGateway).toBeInstanceOf(RuntimeHttpError)
        if (!(badGateway instanceof RuntimeHttpError)) {
            throw new Error('expected a RuntimeHttpError')
        }
        expect(badGateway.status).toBe(502)
        expect(badGateway.code).toBe('BAD_GATEWAY')
        expect(badGateway.retryable).toBe(true)
    }, 10_000)

    it('reads a log window on its contract path', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const page = await client.logs.query({ query: { limit: 10 } })

        expect(page).toEqual(logsPageFixture)
        expect(capturedLimit).toBe(10)
        expect(requestUrls).toContain('/api/v1/logs?limit=10')
    }, 10_000)

    it('follows the log stream as an async iterable on its contract path', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const lines: RuntimeLogLine[] = []
        for await (const line of client.logs.stream({ query: { tail: 2 } })) {
            lines.push(line)
        }

        expect(lines).toEqual(streamedLineFixtures)
        expect(requestUrls.at(-1)).toMatch(/^\/api\/v1\/logs\/stream\?/)
        expect(requestUrls.at(-1)).toContain('tail=2')
    }, 10_000)

    it('stops a followed stream when the reader breaks', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const seen: RuntimeLogLine[] = []
        for await (const line of client.logs.stream({ query: { tail: 2 } })) {
            seen.push(line)
            break
        }

        expect(seen).toEqual([streamedLineFixtures[0]])
    }, 10_000)

    it('reads the deployment metrics snapshot on its contract path', async () => {
        const client = makeClient({ socketPath, token: TOKEN })

        const snapshot = await client.metrics.snapshot({})

        expect(snapshot).toEqual(metricsSnapshotFixture)
        expect(requestUrls.at(-1)).toBe('/api/v1/metrics')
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

        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (!(error instanceof RuntimeProtocolError)) {
            throw new Error('expected a RuntimeProtocolError')
        }
        expect(error.expectedVersion).toBe('1')
        expect(error.actualVersion).toBe('2')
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
