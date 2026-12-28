/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the runtime-door env vars before compiling the app; they are runtime inputs, not build inputs */
import { createHmac } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'

import { unixFetch } from '@deployer/effect-unix/testing'
import { RuntimeClient, RuntimeHttpError } from '@deployer/runtime-sdk'

import { RuntimeGatewayError } from '../modules/runtime/services/runtime-gateway.service'

import type { UnixTransportShape } from '@deployer/effect-unix'
import type { EffectHostShape } from '@deployer/nest-effect'
import type {
    RuntimeAppJob,
    RuntimeConfigSnapshot,
    RuntimeFlagsEvaluations,
    RuntimeJobRun,
    RuntimeJobSchedule,
    RuntimeLogsPage,
} from '@deployer/runtime-app-contracts'
import type { AgentStore } from '../local/agent-store/agent-store'
import type { MeshDirectoryShape } from '../modules/mesh/services/directory/directory.service'
import type { NodeIdentity } from '../modules/mesh/services/node-identity.service'
import type { NodeState } from '../modules/node/services/node-state/node-state.service'
import type { RuntimeGatewayShape } from '../modules/runtime/services/runtime-gateway.service'
import type { DockerEngineShape } from '../network/doors/docker-engine/docker-engine'
import type { LogFrame } from '../network/doors/log-frames/log-frames'

import type { INestApplication } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

/** The secret seeded into the booted node; the verifier checks every token against it. */
const PLATFORM_SECRET = 'test-secret'

/** Epoch seconds and the seven-day span `mintWorkloadToken` writes. */
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const TTL_SECONDS = 7 * 24 * 60 * 60

const HEADER = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' } as const

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

/**
 * A token in `mintWorkloadToken`'s format (`apps/api/tier/runtime`), copied
 * rather than imported across apps: HS256 over the two encoded parts, keyed
 * by the platform secret's raw UTF-8 bytes.
 */
const mint = (claims: {
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string | null
    readonly environment: string
    readonly scopes: readonly string[]
}): string => {
    const payload = {
        aud: 'deployer-runtime',
        sub: claims.serviceId,
        deployment: claims.deploymentId,
        project: claims.projectId,
        environment: claims.environment,
        scopes: claims.scopes,
        iat: NOW_SECONDS,
        exp: NOW_SECONDS + TTL_SECONDS,
    }
    const signingInput = `${encode(HEADER)}.${encode(payload)}`
    const signature = createHmac('sha256', Buffer.from(PLATFORM_SECRET, 'utf8'))
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

const fullToken = mint({
    serviceId: 'api',
    deploymentId: 'dep-api-1',
    projectId: 'proj-1',
    environment: 'production',
    scopes: [
        'identity',
        'discovery',
        'config.read',
        'flags.read',
        'jobs.read',
        'jobs.run',
        'metrics.read',
    ],
})

const limitedToken = mint({
    serviceId: 'limited',
    deploymentId: 'dep-limited-1',
    projectId: 'proj-1',
    environment: 'production',
    scopes: ['identity'],
})

/** The one principal allowed to follow `dep-api-1`'s log stream. */
const logsToken = mint({
    serviceId: 'api',
    deploymentId: 'dep-api-1',
    projectId: 'proj-1',
    environment: 'production',
    scopes: ['identity', 'logs.read'],
})

/**
 * Engine list calls across boots, so a gated metrics read can prove it never
 * reached Docker and a served one proves it did.
 */
let dockerListCalls = 0

/**
 * Every env key this spec touches, saved before the first boot and restored
 * after the last. `NODE_AGENT_SOCKET_UID/GID` go beyond the runtime-door
 * four on purpose: `RuntimeTransportModule` passes
 * `resolveSocketOwnership(...)` — default `0:0` — to the transport, and the
 * socket-files port treats a failed `chown` as fatal, so a non-root spec
 * process naming any other owner cannot bind. Naming this process's own
 * uid/gid makes that chown a no-op that succeeds.
 */
const ENV_KEYS = [
    'NODE_AGENT_RUNTIME_ENABLED',
    'NODE_AGENT_RUNTIME_SOCKET',
    'NODE_AGENT_DATA_DIR',
    'NODE_AGENT_SECRETS_DIR',
    'MESH_NODE_ID',
    'NODE_AGENT_SOCKET_UID',
    'NODE_AGENT_SOCKET_GID',
] as const

type EnvKey = (typeof ENV_KEYS)[number]

let savedEnv: Partial<Record<EnvKey, string>> = {}

const saveEnv = (): void => {
    savedEnv = {}
    for (const key of ENV_KEYS) {
        const value = process.env[key]
        if (value !== undefined) {
            savedEnv[key] = value
        }
    }
}

const restoreEnv = (): void => {
    for (const key of ENV_KEYS) {
        const value = savedEnv[key]
        if (value === undefined) {
            Reflect.deleteProperty(process.env, key)
        } else {
            process.env[key] = value
        }
    }
}

const setEnv = (key: EnvKey, value: string): void => {
    process.env[key] = value
}

/** The deployment env both boots share, apart from enabled + socket path. */
const setCommonEnv = (paths: {
    readonly socketPath: string
    readonly dataDir: string
}): void => {
    setEnv('NODE_AGENT_RUNTIME_SOCKET', paths.socketPath)
    setEnv('NODE_AGENT_DATA_DIR', paths.dataDir)
    // The projection volume is deployment state; keep spec writes inside the temp root.
    setEnv('NODE_AGENT_SECRETS_DIR', join(paths.dataDir, '..', 'node-secrets'))
    // The pin seeds a fresh store's identity (`AgentLocalModule`'s factory
    // calls `store.identity(pin)`), so the booted node is `node-a` — the
    // node every verified principal names.
    setEnv('MESH_NODE_ID', 'node-a')
    setEnv('NODE_AGENT_SOCKET_UID', String(process.getuid?.() ?? 1001))
    setEnv('NODE_AGENT_SOCKET_GID', String(process.getgid?.() ?? 1001))
}

type BootedRuntime = {
    readonly app: INestApplication
    readonly transport: UnixTransportShape
    readonly directory: MeshDirectoryShape
    readonly host: EffectHostShape
    readonly moduleRef: TestingModule
}

const frame = (stream: LogFrame['stream'], line: string): LogFrame => ({
    stream,
    line,
})

/** The engine's frames, yielded in order; each call serves a fresh iterator. */
async function* framesOf(
    ...values: readonly LogFrame[]
): AsyncGenerator<LogFrame> {
    // Async to match the engine's streamed iterator.
    await Promise.resolve()
    for (const value of values) yield value
}

/**
 * The engine the enabled boot serves: one container of `dep-api-1` and a
 * followed two-line stream. `containerStats` answers an unreadable sample, so
 * the metrics boot test still sees the container omitted and one list call.
 */
const enabledEngine: DockerEngineShape = {
    inspectContainer: () => Effect.succeed(null),
    listContainers: () => {
        dockerListCalls += 1
        return Effect.succeed([
            {
                id: 'c1',
                names: ['api.1'],
                labels: { 'deployer.deployment_id': 'dep-api-1' },
                running: true,
            },
        ])
    },
    containerLogs: () =>
        Effect.succeed(
            framesOf(
                frame('stdout', 'first line'),
                frame('stderr', 'WARN second line')
            )
        ),
    containerStats: () => Effect.succeed({}),
    execInContainer: () =>
        Effect.succeed({ exitCode: 0, output: '', timedOut: false }),
    swarmNodeId: () => Effect.succeed(null),
    listNetworks: () => Effect.succeed([]),
    listServices: () => Effect.succeed([]),
    listTasks: () => Effect.succeed([]),
    createContainer: () => Effect.succeed(''),
    startContainer: () => Effect.void,
    removeContainer: () => Effect.void,
    imageExists: () => Effect.succeed(false),
    pullImage: () => Effect.void,
    networkExists: () => Effect.succeed(false),
    findPortHolder: () => Effect.succeed(null),
}

/**
 * Boots `[EffectRuntimeModule, EffectHostModule, RuntimeTransportModule]`
 * — the minimal graph the runtime door needs, against the real
 * `MeshDomainModule` it imports transitively:
 *
 * - Dynamic imports after `vi.resetModules()`, in the boot-agent style, so
 *   every Nest/Effect class the app graph holds is the same generation as
 *   the spec's own dynamic imports (the secret seeding below); the static
 *   `RuntimeClient` is Nest-free and needs no such care.
 *   `NODE_AGENT_DATA_DIR` is a fresh temp dir, so identity/credential are
 *   generated for this boot alone.
 * - The two preloads patch `@orpc/server` for `procedure().effect()`
 *   (mesh + runtime controllers), re-imported after each reset because a
 *   reset hands the new graph a fresh, unpatched copy (boot-agent/main).
 * - `EffectRuntimeModule`: `effectHostProvider()` injects `EffectRuntime`,
 *   and neither `RuntimeTransportModule` nor its transitive imports
 *   (`RuntimeModule` → `MeshDomainModule`/`AgentLocalModule`) provide it;
 *   the real `app.module.ts` imports it at the root for the same reason.
 * - `EffectHostModule` (extra finding): `MeshDomainModule`'s
 *   `serviceLifecycle(EgressExecutor)`, the observability module's
 *   `SERVICE_READINESS` factory and `NodeMetricsController` all inject
 *   `EffectHost` from modules that neither provide nor import it. The
 *   runtime transport's own `effectHostProvider()` is module-scoped and
 *   unexported, so it cannot satisfy them — the global host module the
 *   real root imports is what can.
 * - With `engine`, `DockerEngine` is overridden with that in-memory engine, so
 *   reads answer without a daemon and every list call is counted in
 *   `dockerListCalls`.
 */
async function bootRuntimeTransport(
    options: {
        readonly engine?: DockerEngineShape
        readonly gateway?: RuntimeGatewayShape
    } = {}
): Promise<BootedRuntime> {
    vi.resetModules()
    await import('@orpc/effect/extensions/effect')
    await import('@deployer/shared/core/orpc/context')

    const { EffectHost, EffectHostModule, EffectRuntimeModule } =
        await import('@deployer/nest-effect')
    const { Test } = await import('@nestjs/testing')
    const { UnixTransport } = await import('@deployer/effect-unix')
    const { MeshDirectory } =
        await import('../modules/mesh/services/directory/directory.service')
    const { RuntimeTransportModule } =
        await import('./runtime-transport.module')

    const builder = Test.createTestingModule({
        imports: [
            EffectRuntimeModule,
            EffectHostModule,
            RuntimeTransportModule,
        ],
    })

    if (options.engine !== undefined) {
        const { DockerEngine } =
            await import('../network/doors/docker-engine/docker-engine')
        builder.overrideProvider(DockerEngine).useValue(options.engine)
    }

    if (options.gateway !== undefined) {
        const { RuntimeGateway } =
            await import('../modules/runtime/services/runtime-gateway.service')
        builder.overrideProvider(RuntimeGateway).useValue(options.gateway)
    }

    const moduleRef: TestingModule = await builder.compile()
    const app = moduleRef.createNestApplication()
    // `init()` runs the lifecycle that binds the Unix socket; there is no
    // TCP `listen()` — the transport is the only server here.
    await app.init()

    return {
        app,
        transport: moduleRef.get<UnixTransportShape>(UnixTransport, {
            strict: false,
        }),
        // `MeshDirectory` is provided by `MeshDomainModule`, which exports
        // nothing, and `EffectHost` reaches this graph through either the
        // global host module or the transport module's own provider — both
        // delegation-identical. `strict: false` is what lets the test graph
        // reach either; both delegate to the same app-wide runtime.
        directory: moduleRef.get<MeshDirectoryShape>(MeshDirectory, {
            strict: false,
        }),
        host: moduleRef.get<EffectHostShape>(EffectHost, { strict: false }),
        moduleRef,
    }
}

/**
 * Configures the booted node the way setup does: `NodeState.configure` writes
 * the platform secret through the app's own store and identity, and the
 * verifier reads it back from `NodeState` on every request. Dynamic imports
 * keep this helper on the graph's module generation — no token file exists any
 * more, so this is the whole seeding the door needs.
 */
async function seedPlatformSecret(moduleRef: TestingModule): Promise<void> {
    // Aliased so the fresh import does not shadow the spec's static `Effect`
    // (this helper stays on the graph's own module generation).
    const { Effect: EffectApi } = await import('effect')
    const { AgentStore: AgentStoreTag } =
        await import('../local/agent-store/agent-store')
    const { NodeIdentity: NodeIdentityTag } =
        await import('../modules/mesh/services/node-identity.service')
    const { NodeState: NodeStateTag } =
        await import('../modules/node/services/node-state/node-state.service')

    const nodeState = moduleRef.get<NodeState['Service']>(NodeStateTag, {
        strict: false,
    })
    const store = moduleRef.get<AgentStore['Service']>(AgentStoreTag, {
        strict: false,
    })
    const identity = moduleRef.get<NodeIdentity['Service']>(NodeIdentityTag, {
        strict: false,
    })

    // Only the secret: the stored `nodeId` must be a UUID and this graph's
    // identity is the `MESH_NODE_ID` pin ('node-a'), so leaving it null is the
    // valid record here. The verifier reads the secret and nothing else.
    await EffectApi.runPromise(
        nodeState
            .configure({ platformSecret: PLATFORM_SECRET })
            .pipe(
                EffectApi.provideService(AgentStoreTag, store),
                EffectApi.provideService(NodeIdentityTag, identity)
            )
    )
}

const CONFIG_SNAPSHOT: RuntimeConfigSnapshot = {
    deploymentId: 'dep-api-1',
    serviceId: 'api',
    projectId: 'proj-1',
    environment: 'production',
    environmentId: 'env-1',
    environmentName: 'Production',
    environmentKind: 'production',
    variables: [
        {
            key: 'FEATURE',
            source: 'project',
            scope: 'runtime',
            secret: false,
            value: 'on',
        },
    ],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const FLAGS_EVALUATIONS: RuntimeFlagsEvaluations = {
    evaluations: [
        {
            key: 'new-ui',
            value: true,
            kind: 'boolean',
            source: 'flag',
            reason: 'matched',
            flagId: 'flag-1',
            scopeKind: 'project',
        },
    ],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const JOB_SCHEDULE: RuntimeJobSchedule = {
    id: 'job-1',
    serviceId: 'api',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'bun run nightly',
    steps: null,
    retries: 0,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'skip',
    retryBackoffSeconds: 30,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
    rowVersion: 1,
    refusal: null,
    nextRunAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
}

const JOB_RUN: RuntimeJobRun = {
    id: 'run-1',
    scheduleId: 'job-1',
    status: 'success',
    trigger: 'clock',
    actor: null,
    scheduledFor: null,
    attempt: 1,
    hasLogs: false,
    startedAt: null,
    finishedAt: null,
    exitCode: 0,
    containerId: null,
    error: null,
    createdAt: '2026-01-01T00:00:00.000Z',
}

const APP_JOB: RuntimeAppJob = {
    id: 'job-9',
    serviceId: 'api',
    deploymentId: 'dep-api-1',
    status: 'queued',
    command: 'bun run backup',
    result: null,
    error: null,
    attempt: 1,
    maxAttempts: 1,
    timeoutSeconds: 60,
    ttlSeconds: 120,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    expiresAt: '2026-01-01T00:02:00.000Z',
}

type GatewayCall =
    | { readonly method: 'config'; readonly token: string }
    | {
          readonly method: 'flags'
          readonly token: string
          readonly input: {
              readonly keys?: string
              readonly subjectId?: string
          }
      }
    | { readonly method: 'jobs'; readonly token: string }
    | {
          readonly method: 'jobRuns'
          readonly token: string
          readonly input: { readonly id: string; readonly limit: number }
      }
    | {
          readonly method: 'jobEnqueue'
          readonly token: string
          readonly input: {
              readonly command: string
              readonly payload: Record<string, unknown>
              readonly idempotencyKey?: string
              readonly timeoutSeconds?: number
          }
      }
    | {
          readonly method: 'jobGet'
          readonly token: string
          readonly input: string
      }

let gatewayCalls: GatewayCall[] = []
let gatewayFailure: RuntimeGatewayError | undefined

const fakeGatewayResult = <A>(
    value: A
): Effect.Effect<A, RuntimeGatewayError> =>
    gatewayFailure === undefined
        ? Effect.succeed(value)
        : Effect.fail(gatewayFailure)

const fakeGateway: RuntimeGatewayShape = {
    config: (token) => {
        gatewayCalls.push({ method: 'config', token })
        return fakeGatewayResult(CONFIG_SNAPSHOT)
    },
    flags: (token, input) => {
        gatewayCalls.push({ method: 'flags', token, input })
        return fakeGatewayResult(FLAGS_EVALUATIONS)
    },
    jobs: (token) => {
        gatewayCalls.push({ method: 'jobs', token })
        return fakeGatewayResult({ jobs: [JOB_SCHEDULE] })
    },
    jobRuns: (token, input) => {
        gatewayCalls.push({ method: 'jobRuns', token, input })
        return fakeGatewayResult({ runs: [JOB_RUN] })
    },
    jobEnqueue: (token, input) => {
        gatewayCalls.push({ method: 'jobEnqueue', token, input })
        return fakeGatewayResult(APP_JOB)
    },
    jobGet: (token, input) => {
        gatewayCalls.push({ method: 'jobGet', token, input })
        return fakeGatewayResult(APP_JOB)
    },
}

const httpStatusOf = async (call: Promise<unknown>): Promise<number> => {
    const error: unknown = await call.catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(RuntimeHttpError)
    if (error instanceof RuntimeHttpError) {
        return error.status
    }
    return -1
}

/**
 * The status of a stream call's first `next()`. Event-iterator requests start
 * lazily, so a gated stream rejects at the first pull, not at the call.
 */
const streamStatusOf = async (
    stream: AsyncIterable<unknown>
): Promise<number> => {
    const iterator = stream[Symbol.asyncIterator]()
    const outcome: unknown = await iterator
        .next()
        .catch((caught: unknown) => caught)
    if (outcome instanceof RuntimeHttpError) {
        return outcome.status
    }
    // It yielded when it was expected to fail: close the request before the
    // assertion so nothing is left running.
    await iterator.return?.()
    expect(outcome).toBeInstanceOf(RuntimeHttpError)
    return -1
}

describe('runtime transport', () => {
    let rootDir = ''
    let dataDir = ''
    let enabledSocketPath = ''
    let disabledSocketPath = ''

    beforeAll(() => {
        saveEnv()
        rootDir = mkdtempSync(join(tmpdir(), 'node-agent-runtime-'))
        dataDir = join(rootDir, 'data')
        enabledSocketPath = join(rootDir, 'runtime.sock')
        disabledSocketPath = join(rootDir, 'disabled-runtime.sock')
    }, 30_000)

    afterAll(() => {
        restoreEnv()
        if (rootDir) {
            rmSync(rootDir, { recursive: true, force: true })
        }
    }, 30_000)

    describe('enabled', () => {
        let app: INestApplication
        let transport: UnixTransportShape
        let client: RuntimeClient
        let wrongTokenClient: RuntimeClient
        let limitedClient: RuntimeClient
        let logsClient: RuntimeClient
        let booted = false

        const rawGet = (path: string, token?: string) =>
            unixFetch(enabledSocketPath, path, {
                headers:
                    token === undefined
                        ? { accept: 'application/json' }
                        : {
                              authorization: `Bearer ${token}`,
                              accept: 'application/json',
                          },
            })

        const rawPost = (
            path: string,
            token: string,
            body: Record<string, unknown>
        ) =>
            unixFetch(enabledSocketPath, path, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${token}`,
                    accept: 'application/json',
                    'content-type': 'application/json',
                },
                body: JSON.stringify(body),
            })

        beforeAll(async () => {
            setEnv('NODE_AGENT_RUNTIME_ENABLED', 'true')
            setCommonEnv({
                socketPath: enabledSocketPath,
                dataDir,
            })

            const bootedRuntime = await bootRuntimeTransport({
                engine: enabledEngine,
                gateway: fakeGateway,
            })
            app = bootedRuntime.app
            transport = bootedRuntime.transport

            // The verifier checks each token's HS256 signature against this
            // node's platform secret, so configure the node before the first
            // request (the real setup path, not an env var).
            await seedPlatformSecret(bootedRuntime.moduleRef)

            // Seed one replica through the real directory, on the app
            // runtime, so discovery has something to resolve.
            await bootedRuntime.host.run(
                bootedRuntime.directory.register({
                    service: 'api',
                    replicaId: 'api-1',
                    address: 'http://api:3000',
                    load: 1,
                    keys: [],
                    ttlMs: 600_000,
                })
            )

            client = new RuntimeClient({
                socketPath: enabledSocketPath,
                token: fullToken,
            })
            wrongTokenClient = new RuntimeClient({
                socketPath: enabledSocketPath,
                token: 'wrong-token',
            })
            limitedClient = new RuntimeClient({
                socketPath: enabledSocketPath,
                token: limitedToken,
            })
            logsClient = new RuntimeClient({
                socketPath: enabledSocketPath,
                token: logsToken,
            })
            booted = true
        }, 30_000)

        beforeEach(() => {
            gatewayCalls = []
            gatewayFailure = undefined
        })

        afterAll(async () => {
            // Guarded so a failed boot is reported as itself, not masked by
            // a teardown error on clients that were never assigned.
            if (booted) {
                await client.close()
                await wrongTokenClient.close()
                await limitedClient.close()
                await logsClient.close()
                await app.close()
            }
        }, 30_000)

        it('binds the Unix transport at the configured socket path', () => {
            expect(transport.socketPath).toBe(enabledSocketPath)
            expect(transport.isListening()).toBe(true)
            expect(transport.state()).toBe('listening')
            expect(existsSync(enabledSocketPath)).toBe(true)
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

        it('returns whoami for the verified api principal', async () => {
            await expect(client.whoami()).resolves.toEqual({
                workloadId: 'api:dep-api-1',
                serviceId: 'api',
                deploymentId: 'dep-api-1',
                projectId: 'proj-1',
                environment: 'production',
                node: 'node-a',
                scopes: [
                    'identity',
                    'discovery',
                    'config.read',
                    'flags.read',
                    'jobs.read',
                    'jobs.run',
                    'metrics.read',
                ],
                protocolVersion: 1,
            })
        })

        it('resolves the seeded api replica', async () => {
            await expect(
                client.discovery.resolve({ params: { name: 'api' } })
            ).resolves.toEqual({
                name: 'api',
                endpoint: 'http://api:3000',
                healthy: true,
                replicas: 1,
                deploymentId: null,
            })
        })

        it('lists the seeded api service', async () => {
            await expect(client.discovery.list({})).resolves.toEqual({
                services: [
                    {
                        name: 'api',
                        endpoint: 'http://api:3000',
                        healthy: true,
                        replicas: 1,
                        deploymentId: null,
                    },
                ],
            })
        })

        it('rejects a wrong token with 401 RuntimeHttpError', async () => {
            expect(await httpStatusOf(wrongTokenClient.whoami())).toBe(401)
        })

        it('still answers whoami for the identity-only token', async () => {
            await expect(limitedClient.whoami()).resolves.toEqual({
                workloadId: 'limited:dep-limited-1',
                serviceId: 'limited',
                deploymentId: 'dep-limited-1',
                projectId: 'proj-1',
                environment: 'production',
                node: 'node-a',
                scopes: ['identity'],
                protocolVersion: 1,
            })
        })

        it('rejects discovery for the identity-only token with 403 RuntimeHttpError', async () => {
            expect(await httpStatusOf(limitedClient.discovery.list({}))).toBe(
                403
            )
        })

        // The successful read is covered at the service level: the scope gate
        // must refuse before any engine call is attempted. `fullToken`
        // deliberately lacks `logs.read`.
        it('rejects logs for the full token with 403 RuntimeHttpError before any Docker call', async () => {
            expect(
                await httpStatusOf(client.logs.query({ query: { limit: 10 } }))
            ).toBe(403)
        })

        it('rejects the log stream for the identity-only token with 403 before any Docker call', async () => {
            dockerListCalls = 0
            expect(
                await streamStatusOf(
                    limitedClient.logs.stream({ query: { tail: 10 } })
                )
            ).toBe(403)
            expect(dockerListCalls).toBe(0)
        })

        it('streams both frames of the scoped deployment and closes', async () => {
            dockerListCalls = 0
            const lines: RuntimeLogsPage['lines'] = []
            for await (const line of logsClient.logs.stream({
                query: { tail: 10 },
            })) {
                lines.push(line)
            }

            expect(lines.map((line) => line.text)).toEqual([
                'first line',
                'WARN second line',
            ])
            expect(lines.map((line) => line.containerId)).toEqual(['c1', 'c1'])
            expect(lines.map((line) => line.containerName)).toEqual([
                'api.1',
                'api.1',
            ])
            expect(lines.map((line) => line.level)).toEqual(['info', 'warn'])
            expect(lines.map((line) => line.stream)).toEqual([
                'stdout',
                'stderr',
            ])
            // The loop above ending IS the proof the server closed the
            // response; one list call proves the gate let the read through.
            expect(dockerListCalls).toBe(1)
        })

        it('rejects metrics for the identity-only token with 403 RuntimeHttpError before any Docker call', async () => {
            dockerListCalls = 0
            expect(await httpStatusOf(limitedClient.metrics.snapshot({}))).toBe(
                403
            )
            expect(dockerListCalls).toBe(0)
        })

        it('answers an empty metrics snapshot for a deployment with no containers on this node', async () => {
            dockerListCalls = 0
            const snapshot = await client.metrics.snapshot({})
            expect(snapshot.containers).toEqual([])
            expect(Number.isNaN(Date.parse(snapshot.at))).toBe(false)
            expect(dockerListCalls).toBe(1)
        })

        it('rejects config, flags, jobs, job runs and app jobs without scopes before calling the gateway', async () => {
            const responses = await Promise.all([
                rawGet('/api/v1/config', limitedToken),
                rawGet('/api/v1/flags', limitedToken),
                rawGet('/api/v1/jobs', limitedToken),
                rawGet('/api/v1/jobs/job-1/runs', limitedToken),
                rawGet('/api/v1/jobs/job-9', limitedToken),
                rawPost('/api/v1/jobs', limitedToken, {
                    command: 'echo hi',
                    payload: {},
                }),
            ])

            expect(responses.map((response) => response.status)).toEqual([
                403, 403, 403, 403, 403, 403,
            ])
            expect(gatewayCalls).toEqual([])
        })

        it('forwards config with the caller token and returns the owner snapshot', async () => {
            const response = await rawGet('/api/v1/config', fullToken)

            expect(response.status).toBe(200)
            expect(response.json()).toEqual(CONFIG_SNAPSHOT)
            expect(gatewayCalls).toEqual([
                { method: 'config', token: fullToken },
            ])
        })

        it('forwards flags query values, and normalises a missing query', async () => {
            const filtered = await rawGet(
                '/api/v1/flags?keys=new-ui&subjectId=user-1',
                fullToken
            )
            expect(filtered.status).toBe(200)
            expect(filtered.json()).toEqual(FLAGS_EVALUATIONS)

            const bare = await rawGet('/api/v1/flags', fullToken)
            expect(bare.status).toBe(200)
            expect(gatewayCalls).toEqual([
                {
                    method: 'flags',
                    token: fullToken,
                    input: { keys: 'new-ui', subjectId: 'user-1' },
                },
                { method: 'flags', token: fullToken, input: {} },
            ])
        })

        it('forwards jobs and job runs, defaulting the runs limit to 50', async () => {
            const jobs = await rawGet('/api/v1/jobs', fullToken)
            expect(jobs.status).toBe(200)
            expect(jobs.json()).toEqual({ jobs: [JOB_SCHEDULE] })

            const bounded = await rawGet(
                '/api/v1/jobs/job-1/runs?limit=10',
                fullToken
            )
            expect(bounded.status).toBe(200)
            expect(bounded.json()).toEqual({ runs: [JOB_RUN] })

            const defaulted = await rawGet('/api/v1/jobs/job-1/runs', fullToken)
            expect(defaulted.status).toBe(200)

            expect(gatewayCalls).toEqual([
                { method: 'jobs', token: fullToken },
                {
                    method: 'jobRuns',
                    token: fullToken,
                    input: { id: 'job-1', limit: 10 },
                },
                {
                    method: 'jobRuns',
                    token: fullToken,
                    input: { id: 'job-1', limit: 50 },
                },
            ])
        })

        it('forwards job enqueue and get with the caller token and returns the job', async () => {
            const body = {
                command: 'bun run backup',
                payload: { dryRun: false },
                idempotencyKey: 'backup-1',
                timeoutSeconds: 60,
            }
            const enqueued = await rawPost('/api/v1/jobs', fullToken, body)

            expect(enqueued.status).toBe(200)
            expect(enqueued.json()).toEqual(APP_JOB)

            const fetched = await rawGet('/api/v1/jobs/job-9', fullToken)
            expect(fetched.status).toBe(200)
            expect(fetched.json()).toEqual(APP_JOB)

            expect(gatewayCalls).toEqual([
                {
                    method: 'jobEnqueue',
                    token: fullToken,
                    input: body,
                },
                {
                    method: 'jobGet',
                    token: fullToken,
                    input: 'job-9',
                },
            ])
        })

        it('maps an unavailable owner to 502 without echoing the caller token', async () => {
            gatewayFailure = new RuntimeGatewayError('unavailable')

            const response = await rawGet('/api/v1/config', fullToken)

            expect(response.status).toBe(502)
            expect(response.body).not.toContain(fullToken)
        })

        it('preserves owner forbidden and unauthorized as 403 and 401', async () => {
            gatewayFailure = new RuntimeGatewayError('forbidden')
            const forbidden = await rawGet('/api/v1/config', fullToken)
            expect(forbidden.status).toBe(403)

            gatewayFailure = new RuntimeGatewayError('unauthorized')
            const unauthorized = await rawGet('/api/v1/config', fullToken)
            expect(unauthorized.status).toBe(401)
        })

        it('rejects a missing or malformed bearer credential with 401', async () => {
            const missing = await rawGet('/api/v1/config')
            expect(missing.status).toBe(401)

            const malformed = await unixFetch(
                enabledSocketPath,
                '/api/v1/config',
                {
                    headers: {
                        authorization: 'Basic abc',
                        accept: 'application/json',
                    },
                }
            )
            expect(malformed.status).toBe(401)
            expect(gatewayCalls).toEqual([])
        })
    })

    describe('disabled', () => {
        let transport: UnixTransportShape
        let booted = false
        let disabledApp: INestApplication | undefined

        beforeAll(async () => {
            Reflect.deleteProperty(process.env, 'NODE_AGENT_RUNTIME_ENABLED')
            // The same data dir as the enabled boot: the identity and the
            // seeded platform secret are already there. Nothing on the
            // disabled door verifies a token, so it needs no other setup.
            setCommonEnv({
                socketPath: disabledSocketPath,
                dataDir,
            })

            const bootedRuntime = await bootRuntimeTransport()
            disabledApp = bootedRuntime.app
            transport = bootedRuntime.transport
            booted = true
        }, 30_000)

        afterAll(async () => {
            if (booted && disabledApp) {
                await disabledApp.close()
            }
        }, 30_000)

        it('binds no socket and reports closed', () => {
            expect(transport.socketPath).toBe(disabledSocketPath)
            expect(transport.state()).toBe('closed')
            expect(transport.isListening()).toBe(false)
            expect(existsSync(disabledSocketPath)).toBe(false)
        })
    })
})
