/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the runtime-door env vars before compiling the app; they are runtime inputs, not build inputs */
import { createHash, createHmac } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { RuntimeClient, RuntimeHttpError } from '@deployer/runtime-sdk'

import type { UnixTransportShape } from '@deployer/effect-unix'
import type { EffectHostShape } from '@deployer/nest-effect'

import type { AgentStore } from '../local/agent-store/agent-store'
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
    scopes: ['identity', 'discovery'],
})

const limitedToken = mint({
    serviceId: 'limited',
    deploymentId: 'dep-limited-1',
    projectId: 'proj-1',
    environment: 'production',
    scopes: ['identity'],
})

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
    'NODE_AGENT_RUNTIME_TOKENS_FILE',
    'NODE_AGENT_DATA_DIR',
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
    const { MeshDirectory } =
        await import('../modules/mesh/services/directory/directory.service')
    const { RuntimeTransportModule } =
        await import('./runtime-transport.module')

    const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [
            EffectRuntimeModule,
            EffectHostModule,
            RuntimeTransportModule,
        ],
    }).compile()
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
        let booted = false

        beforeAll(async () => {
            setEnv('NODE_AGENT_RUNTIME_ENABLED', 'true')
            setCommonEnv({
                socketPath: enabledSocketPath,
                dataDir,
            })

            // The runtime door verifies workload tokens against the agent's
            // token registry file (digests only, never plaintext). Write the
            // two tokens this spec uses, then boot.
            const tokensFile = join(rootDir, 'workload-tokens.json')
            writeFileSync(
                tokensFile,
                JSON.stringify([
                    {
                        workloadId: 'api:dep-api-1',
                        tokenHash: createHash('sha256')
                            .update(fullToken)
                            .digest('hex'),
                        serviceId: 'api',
                        deploymentId: 'dep-api-1',
                        projectId: 'proj-1',
                        environment: 'production',
                        scopes: ['identity', 'discovery'],
                        expiresAt: Date.now() + TTL_SECONDS * 1000,
                    },
                    {
                        workloadId: 'limited:dep-limited-1',
                        tokenHash: createHash('sha256')
                            .update(limitedToken)
                            .digest('hex'),
                        serviceId: 'limited',
                        deploymentId: 'dep-limited-1',
                        projectId: 'proj-1',
                        environment: 'production',
                        scopes: ['identity'],
                        expiresAt: Date.now() + TTL_SECONDS * 1000,
                    },
                ])
            )
            setEnv('NODE_AGENT_RUNTIME_TOKENS_FILE', tokensFile)

            const bootedRuntime = await bootRuntimeTransport()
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
        }, 30_000)

        afterAll(async () => {
            // Guarded so a failed boot is reported as itself, not masked by
            // a teardown error on clients that were never assigned.
            if (booted) {
                await client.close()
                await wrongTokenClient.close()
                await limitedClient.close()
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
                features: ['identity', 'discovery', 'logs'],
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
                scopes: ['identity', 'discovery'],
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

        // The successful read is covered at the service level: this boot has
        // no Docker daemon, so the scope gate must refuse before any engine
        // call is attempted. `fullToken` deliberately lacks `logs.read`.
        it('rejects logs for the full token with 403 RuntimeHttpError before any Docker call', async () => {
            expect(
                await httpStatusOf(client.logs.query({ query: { limit: 10 } }))
            ).toBe(403)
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
