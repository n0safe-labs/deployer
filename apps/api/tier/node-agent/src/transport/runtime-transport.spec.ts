import { createHash, createHmac } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { UnixTransportShape } from '@deployer/effect-unix'
import { unixFetch } from '@deployer/effect-unix/testing'
import type { EffectHostShape } from '@deployer/nest-effect'
import { RuntimeClient, RuntimeHttpError } from '@deployer/runtime-sdk'

import type { AgentStore } from '../local/agent-store/agent-store'
import type { RuntimeGovernanceStoreShape } from '../local/runtime-audit-store/runtime-audit-store'
import type { MeshDirectoryShape } from '../modules/mesh/services/directory/directory.service'
import type { NodeIdentity } from '../modules/mesh/services/node-identity.service'
import type { NodeState } from '../modules/node/services/node-state/node-state.service'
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
 * A token in the frozen F01 workload credential format: HS256 over the two
 * encoded parts with the exact header `{alg: HS256, typ: DEPLOYER-WORKLOAD}`
 * and the frozen claim set, keyed by the platform secret's raw UTF-8 bytes.
 */
const mint = (claims: {
    readonly jti: string
    readonly service: string
    readonly workload: string
    readonly deployment: string
    readonly scopes: readonly string[]
}): string => {
    const payload = {
        aud: 'deployer-runtime',
        v: 1,
        jti: claims.jti,
        gen: 1,
        org: ORG_ID,
        project: 'proj-1',
        environment: 'production',
        environmentId: ENV_ID,
        service: claims.service,
        sub: claims.service,
        workload: claims.workload,
        deployment: claims.deployment,
        node: 'node-a',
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

const ORG_ID = '00000000-0000-4000-8000-000000000001'
const ENV_ID = '00000000-0000-4000-8000-000000000002'

const fullToken = mint({
    jti: 'credential-full',
    service: 'api',
    workload: 'api:production',
    deployment: 'dep-api-1',
    scopes: ['identity', 'discovery', 'config.read', 'flags.read'],
})

const limitedToken = mint({
    jti: 'credential-limited',
    service: 'limited',
    workload: 'limited:production',
    deployment: 'dep-limited-1',
    scopes: ['identity'],
})

const sha256 = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

const storedCredentials = [
    {
        credentialId: 'credential-full',
        tokenHash: sha256(fullToken),
        organizationId: ORG_ID,
        projectId: 'proj-1',
        workloadId: 'api:production',
        serviceId: 'api',
        deploymentId: 'dep-api-1',
        environment: 'production',
        nodeId: 'node-a',
        scopes: ['identity', 'discovery', 'config.read', 'flags.read'],
        status: 'active' as const,
        generation: 1,
        issuedAt: NOW_SECONDS * 1000,
        expiresAt: (NOW_SECONDS + TTL_SECONDS) * 1000,
        rotatedFrom: null,
        overlapExpiresAt: null,
        revokedAt: null,
    },
    {
        credentialId: 'credential-limited',
        tokenHash: sha256(limitedToken),
        organizationId: ORG_ID,
        projectId: 'proj-1',
        workloadId: 'limited:production',
        serviceId: 'limited',
        deploymentId: 'dep-limited-1',
        environment: 'production',
        nodeId: 'node-a',
        scopes: ['identity'],
        status: 'active' as const,
        generation: 1,
        issuedAt: NOW_SECONDS * 1000,
        expiresAt: (NOW_SECONDS + TTL_SECONDS) * 1000,
        rotatedFrom: null,
        overlapExpiresAt: null,
        revokedAt: null,
    },
]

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
    'MESH_NODE_ID',
    'NODE_AGENT_SOCKET_UID',
    'NODE_AGENT_SOCKET_GID',
    'DEPLOYER_APP_ORIGIN_RUNTIME',
    'NODE_AGENT_RUNTIME_POLICY_REMOTE',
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
    // The pin seeds a fresh store's identity (`AgentLocalModule`'s factory
    // calls `store.identity(pin)`), so the booted node is `node-a` — the
    // node every verified principal names.
    setEnv('MESH_NODE_ID', 'node-a')
    setEnv('NODE_AGENT_SOCKET_UID', String(process.getuid?.() ?? 1001))
    setEnv('NODE_AGENT_SOCKET_GID', String(process.getgid?.() ?? 1001))
    setEnv('NODE_AGENT_RUNTIME_POLICY_REMOTE', 'false')
}

type BootedRuntime = {
    readonly app: INestApplication
    readonly transport: UnixTransportShape
    readonly directory: MeshDirectoryShape
    readonly governance: RuntimeGovernanceStoreShape
    readonly host: EffectHostShape
    readonly moduleRef: TestingModule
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
 */
async function bootRuntimeTransport(): Promise<BootedRuntime> {
    vi.resetModules()
    await import('@orpc/effect/extensions/effect')
    await import('@deployer/shared/core/orpc/context')

    const { EffectHost, EffectHostModule, EffectRuntimeModule } =
        await import('@deployer/nest-effect')
    const { Test } = await import('@nestjs/testing')
    const { UnixTransport } = await import('@deployer/effect-unix')
    const { Effect } = await import('effect')
    const { MeshDirectory } =
        await import('../modules/mesh/services/directory/directory.service')
    const { RuntimeDiscoveryHealth } =
        await import('../modules/runtime/services/runtime-discovery-health.service')
    const { RuntimeGovernanceStore } =
        await import('../local/runtime-audit-store/runtime-audit-store')
    const { RuntimeTransportModule } =
        await import('./runtime-transport.module')

    const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [
            EffectRuntimeModule,
            EffectHostModule,
            RuntimeTransportModule,
        ],
    })
        .overrideProvider(RuntimeDiscoveryHealth)
        .useValue({ probe: () => Effect.succeed(true) })
        .compile()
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
        governance: moduleRef.get<RuntimeGovernanceStoreShape>(
            RuntimeGovernanceStore,
            { strict: false }
        ),
        host: moduleRef.get<EffectHostShape>(EffectHost, { strict: false }),
        moduleRef,
    }
}

/**
 * Configures the booted node the way setup does: `NodeState.configure` writes
 * the platform secret through the app's own store and identity, and the
 * verifier reads it back from `NodeState` on every request. Dynamic imports
 * keep this helper on the graph's module generation. The synced credential
 * projection is seeded the way the admin sync does, through
 * `AgentStore.replaceWorkloadCredentials`.
 */
async function seedPlatformSecret(moduleRef: TestingModule): Promise<void> {
    const { Effect } = await import('effect')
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
    await Effect.runPromise(
        nodeState
            .configure({ platformSecret: PLATFORM_SECRET })
            .pipe(
                Effect.provideService(AgentStoreTag, store),
                Effect.provideService(NodeIdentityTag, identity)
            )
    )
    await Effect.runPromise(
        store.replaceWorkloadCredentials(storedCredentials, Date.now())
    )
}

const httpStatusOf = async (call: Promise<unknown>): Promise<number> => {
    const error: unknown = await call.catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(RuntimeHttpError)
    if (error instanceof RuntimeHttpError) {
        return error.status
    }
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
    }, 180_000)

    afterAll(() => {
        restoreEnv()
        if (rootDir) {
            rmSync(rootDir, { recursive: true, force: true })
        }
    }, 180_000)

    describe('enabled', () => {
        let app: INestApplication
        let transport: UnixTransportShape
        let client: RuntimeClient
        let wrongTokenClient: RuntimeClient
        let limitedClient: RuntimeClient
        let booted = false
        let bootedRuntime: BootedRuntime

        beforeAll(async () => {
            setEnv('NODE_AGENT_RUNTIME_ENABLED', 'true')
            setCommonEnv({
                socketPath: enabledSocketPath,
                dataDir,
            })

            bootedRuntime = await bootRuntimeTransport()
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
            booted = true
        }, 180_000)

        afterAll(async () => {
            // Guarded so a failed boot is reported as itself, not masked by
            // a teardown error on clients that were never assigned.
            if (booted) {
                await client.close()
                await wrongTokenClient.close()
                await limitedClient.close()
                await app.close()
            }
        }, 180_000)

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
                    'usage',
                    'health',
                    'storage',
                    'database',
                    'secrets',
                    'processes',
                    'jobs',
                    'schedules',
                    'events',
                    'auth',
                    'access_log',
                    'gateway',
                    'network',
                    'webhooks',
                    'cdn',
                    'sidecars',
                ],
            })
        })

        it('returns whoami for the verified api principal', async () => {
            await expect(client.whoami()).resolves.toMatchObject({
                workloadId: 'api:production',
                serviceId: 'api',
                deploymentId: 'dep-api-1',
                projectId: 'proj-1',
                environment: 'production',
                organizationId: ORG_ID,
                environmentId: ENV_ID,
                node: 'node-a',
                scopes: ['identity', 'discovery', 'config.read', 'flags.read'],
                protocolVersion: 1,
                gen: 1,
                exp: expect.any(Number),
                jti: 'credential-full',
                aud: 'deployer-runtime',
                nodes: ['node-a'],
                features: [
                    'identity',
                    'discovery',
                    'config',
                    'flags',
                    'logs',
                    'metrics',
                    'usage',
                    'health',
                    'storage',
                    'database',
                    'secrets',
                    'processes',
                    'jobs',
                    'schedules',
                    'events',
                    'auth',
                    'access_log',
                    'gateway',
                    'network',
                    'webhooks',
                    'cdn',
                    'sidecars',
                ],
                quota: {
                    source: 'runtime_defaults',
                    requestWindowMs: 60_000,
                    requestMax: 120,
                    mutationWindowMs: 60_000,
                    mutationMax: 30,
                    maxConcurrency: 8,
                    maxStreams: 2,
                },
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
            await expect(limitedClient.whoami()).resolves.toMatchObject({
                workloadId: 'limited:production',
                serviceId: 'limited',
                deploymentId: 'dep-limited-1',
                projectId: 'proj-1',
                environment: 'production',
                organizationId: ORG_ID,
                environmentId: ENV_ID,
                node: 'node-a',
                scopes: ['identity'],
                protocolVersion: 1,
                gen: 1,
                exp: expect.any(Number),
                jti: 'credential-limited',
                aud: 'deployer-runtime',
                nodes: ['node-a'],
                features: [
                    'identity',
                    'discovery',
                    'config',
                    'flags',
                    'logs',
                    'metrics',
                    'usage',
                    'health',
                    'storage',
                    'database',
                    'secrets',
                    'processes',
                    'jobs',
                    'schedules',
                    'events',
                    'auth',
                    'access_log',
                    'gateway',
                    'network',
                    'webhooks',
                    'cdn',
                    'sidecars',
                ],
                quota: {
                    source: 'runtime_defaults',
                    requestWindowMs: 60_000,
                    requestMax: 120,
                    mutationWindowMs: 60_000,
                    mutationMax: 30,
                    maxConcurrency: 8,
                    maxStreams: 2,
                },
            })
        })

        it('rejects discovery for the identity-only token with 403 RuntimeHttpError', async () => {
            expect(await httpStatusOf(limitedClient.discovery.list({}))).toBe(
                403
            )
        })

        it('wires peer auth and access-log procedures with scope enforcement', async () => {
            const authHeaders = {
                authorization: `Bearer ${fullToken}`,
                'x-deployer-runtime-version': '1',
            }
            const peer = await unixFetch(
                enabledSocketPath,
                '/api/v1/auth/peer-assertion',
                {
                    method: 'POST',
                    headers: {
                        ...authHeaders,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        audience: 'peer',
                        targetServiceId: 'svc-other',
                        scopes: ['peer.read'],
                    }),
                }
            )
            expect(peer.status).toBe(403)
            expect(peer.json()).toMatchObject({
                code: 'PERMISSION_DENIED',
                requestId: peer.headers['x-request-id'],
            })

            const accessLog = await unixFetch(
                enabledSocketPath,
                '/api/v1/access-log',
                { headers: authHeaders }
            )
            expect(accessLog.status).toBe(403)
            expect(accessLog.json()).toMatchObject({
                code: 'PERMISSION_DENIED',
                requestId: accessLog.headers['x-request-id'],
            })
        })

        // The successful read is covered at the service level: this boot has
        // no Docker daemon, so the scope gate must refuse before any engine
        // call is attempted. `fullToken` deliberately lacks `logs.read`.
        it('rejects logs for the full token with 403 PERMISSION_DENIED before any Docker call', async () => {
            const response = await unixFetch(
                enabledSocketPath,
                '/api/v1/logs?limit=10',
                {
                    headers: {
                        authorization: `Bearer ${fullToken}`,
                        'x-deployer-runtime-version': '1',
                    },
                }
            )
            expect(response.status).toBe(403)
            expect(response.json()).toMatchObject({
                code: 'PERMISSION_DENIED',
                requestId: response.headers['x-request-id'],
            })
        })

        it('answers 426 with the canonical version envelope before bearer auth', async () => {
            const missing = await unixFetch(enabledSocketPath, '/api/v1/meta')
            expect(missing.status).toBe(426)
            expect(missing.json()).toMatchObject({
                code: 'FAILED_PRECONDITION',
                requestId: missing.headers['x-request-id'],
                minVersion: 1,
                maxVersion: 1,
            })
            expect(missing.headers['x-deployer-runtime-version-min']).toBe('1')
            expect(missing.headers['x-deployer-runtime-version-max']).toBe('1')

            const old = await unixFetch(enabledSocketPath, '/api/v1/meta', {
                headers: { 'x-deployer-runtime-version': '0' },
            })
            expect(old.status).toBe(426)
            expect(old.json()).toMatchObject({
                code: 'FAILED_PRECONDITION',
                actualVersion: '0',
            })
        })

        it('serves the canonical OpenAPI document at /openapi.json without auth', async () => {
            const response = await unixFetch(enabledSocketPath, '/openapi.json')
            expect(response.status).toBe(200)
            const doc = response.json<Record<string, any>>()
            expect(doc.openapi).toBe('3.1.0')
            expect(doc.info).toMatchObject({
                title: 'Deployer Runtime API',
                version: '1.0.0',
                'x-deployer-runtime-protocol': 1,
            })
            expect(doc['x-deployer-runtime-protocol']).toBe(1)
            const paths = Object.keys(doc.paths ?? {})
            expect(paths.length).toBeGreaterThan(0)
            expect(paths.every((path) => path.startsWith('/api/v1/'))).toBe(
                true
            )
            expect(paths).toEqual(
                expect.arrayContaining([
                    '/api/v1/meta',
                    '/api/v1/logs/stream',
                    '/api/v1/storage/volumes',
                    '/api/v1/storage/presign/get',
                    '/api/v1/storage/presign/put',
                    '/api/v1/storage/credentials/redeem',
                    '/api/v1/databases',
                    '/api/v1/databases/connection-helper',
                    '/api/v1/databases/rotate-credentials',
                    '/api/v1/databases/branches',
                    '/api/v1/databases/branches/{branchId}',
                    '/api/v1/secrets',
                    '/api/v1/secrets/read',
                    '/api/v1/secrets/rotate',
                    '/api/v1/processes',
                    '/api/v1/processes/{processId}',
                    '/api/v1/processes/{processId}/stop',
                    '/api/v1/processes/{processId}/restart',
                    '/api/v1/processes/{processId}/logs',
                    '/api/v1/processes/exec',
                    '/api/v1/processes/tasks',
                    '/api/v1/processes/tasks/{taskId}',
                    '/api/v1/jobs',
                    '/api/v1/jobs/{jobId}',
                    '/api/v1/jobs/{jobId}/await',
                    '/api/v1/schedules',
                    '/api/v1/schedules/{scheduleId}',
                    '/api/v1/schedules/{scheduleId}/update',
                    '/api/v1/schedules/{scheduleId}/pause',
                    '/api/v1/schedules/{scheduleId}/resume',
                    '/api/v1/schedules/{scheduleId}/run-now',
                    '/api/v1/schedules/{scheduleId}/runs',
                    '/api/v1/schedules/{scheduleId}/runs/{runId}',
                    '/api/v1/events',
                    '/api/v1/events/lifecycle',
                    '/api/v1/auth/peer-assertion',
                    '/api/v1/auth/peer/verify',
                    '/api/v1/access-log',
                ])
            )
            expect(doc.paths['/api/v1/databases/branches'].get).toBeDefined()
            expect(doc.paths['/api/v1/databases/branches'].post).toBeDefined()
            expect(
                doc.paths['/api/v1/databases/branches/{branchId}'].delete
            ).toBeDefined()
            expect(doc.components.parameters.RuntimeVersion).toMatchObject({
                name: 'X-Deployer-Runtime-Version',
                in: 'header',
                required: true,
            })
            for (const path of paths) {
                const operations = Object.entries(
                    doc.paths[path] as Record<string, any>
                ).filter(([key]) => key !== 'parameters')
                expect(operations.length).toBeGreaterThan(0)
                for (const [, operation] of operations) {
                    expect(operation.parameters).toEqual(
                        expect.arrayContaining([
                            { $ref: '#/components/parameters/RuntimeVersion' },
                        ])
                    )
                    expect(operation.responses['403']).toEqual({
                        $ref: '#/components/responses/PermissionDenied',
                    })
                    expect(operation.responses['426']).toEqual({
                        $ref: '#/components/responses/VersionMismatch',
                    })
                }
            }
            expect(doc.components.schemas.RuntimeErrorBody).toBeDefined()
            expect(doc.components.responses.VersionMismatch).toBeDefined()
            expect(
                doc.paths['/api/v1/logs/stream'].get.responses['200'].content[
                    'text/event-stream'
                ]
            ).toEqual({
                schema: { $ref: '#/components/schemas/RuntimeLogStream' },
            })

            const checkedIn = fileURLToPath(
                new URL(
                    '../../../../../../protocol/openapi.json',
                    import.meta.url
                )
            )
            if (existsSync(checkedIn)) {
                expect(doc).toEqual(JSON.parse(readFileSync(checkedIn, 'utf8')))
            }
        })

        it('enforces the wired runtime quota with 429 and retryAfterMs', async () => {
            let refused: RuntimeHttpError | undefined
            for (let attempt = 0; attempt < 140; attempt += 1) {
                const outcome = await client
                    .whoami()
                    .catch((error: unknown) => error)
                if (outcome instanceof RuntimeHttpError) {
                    refused = outcome
                    break
                }
            }
            expect(refused?.status).toBe(429)
            expect(refused?.code).toBe('RESOURCE_EXHAUSTED')
            const details = refused?.details as { reason?: unknown } | undefined
            expect(
                ['TOO_MANY_REQUESTS', 'QUOTA_EXCEEDED'].includes(
                    typeof details?.reason === 'string' ? details.reason : ''
                )
            ).toBe(true)
            expect(refused?.retryable).toBe(true)
            expect(
                refused?.retryAfterMs ??
                    (refused?.body as { retryAfterMs?: unknown } | undefined)
                        ?.retryAfterMs
            ).toEqual(expect.any(Number))
        })

        it('records app-door calls in the hash-chained runtime governance store', async () => {
            const { Effect } = await import('effect')
            const events = await Effect.runPromise(
                bootedRuntime.governance.auditEvents()
            )
            expect(events.length).toBeGreaterThan(0)
            expect(events.every((event) => event.nodeId === 'node-a')).toBe(
                true
            )
            expect(events.map((event) => event.decision)).toContain('allowed')
            expect(events.map((event) => event.decision)).toContain('denied')
            expect(
                events.some(
                    (event) =>
                        event.procedure === '/v1/meta/whoami' &&
                        event.action === 'meta.whoami' &&
                        event.status === 200
                )
            ).toBe(true)
            const verification = await Effect.runPromise(
                bootedRuntime.governance.verifyAudit()
            )
            expect(verification.ok).toBe(true)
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
        }, 180_000)

        afterAll(async () => {
            if (booted && disabledApp) {
                await disabledApp.close()
            }
        }, 180_000)

        it('binds no socket and reports closed', () => {
            expect(transport.socketPath).toBe(disabledSocketPath)
            expect(transport.state()).toBe('closed')
            expect(transport.isListening()).toBe(false)
            expect(existsSync(disabledSocketPath)).toBe(false)
        })
    })
})
