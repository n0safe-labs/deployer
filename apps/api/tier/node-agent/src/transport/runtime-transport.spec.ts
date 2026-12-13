/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the runtime-door env vars before compiling the app; they are runtime inputs, not build inputs */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { RuntimeClient, RuntimeHttpError } from '@deployer/runtime-sdk'

import type { UnixTransportShape } from '@deployer/effect-unix'
import type { EffectHostShape } from '@deployer/nest-effect'

import type { MeshDirectoryShape } from '../modules/mesh/services/directory/directory.service'

import type { INestApplication } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

const FAR_FUTURE = 4_102_444_800_000

const sha256 = (token: string): string =>
    createHash('sha256').update(token).digest('hex')

const testTokenEntry = {
    tokenHash: sha256('test-token'),
    workloadId: 'wl-api',
    serviceId: 'api',
    deploymentId: 'dep-api-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-a',
    scopes: ['identity', 'discovery'],
    expiresAt: FAR_FUTURE,
}

const limitedTokenEntry = {
    tokenHash: sha256('limited-token'),
    workloadId: 'wl-limited',
    serviceId: 'limited',
    deploymentId: 'dep-limited-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-a',
    scopes: ['identity'],
    expiresAt: FAR_FUTURE,
}

/**
 * Every env key this spec touches, saved before the first boot and restored
 * after the last. `NODE_AGENT_SOCKET_UID/GID` go beyond the runtime-door
 * five on purpose: `RuntimeTransportModule` passes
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
    readonly tokensFile: string
    readonly dataDir: string
}): void => {
    setEnv('NODE_AGENT_RUNTIME_SOCKET', paths.socketPath)
    setEnv('NODE_AGENT_RUNTIME_TOKENS_FILE', paths.tokensFile)
    setEnv('NODE_AGENT_DATA_DIR', paths.dataDir)
    // The pin seeds a fresh store's identity (`AgentLocalModule`'s factory
    // calls `store.identity(pin)`), so the booted node is `node-a` — the
    // node both token entries are pinned to.
    setEnv('MESH_NODE_ID', 'node-a')
    setEnv('NODE_AGENT_SOCKET_UID', String(process.getuid?.() ?? 1001))
    setEnv('NODE_AGENT_SOCKET_GID', String(process.getgid?.() ?? 1001))
}

type BootedRuntime = {
    readonly app: INestApplication
    readonly transport: UnixTransportShape
    readonly directory: MeshDirectoryShape
    readonly host: EffectHostShape
}

/**
 * Boots `[EffectRuntimeModule, EffectHostModule, RuntimeTransportModule]`
 * — the minimal graph the runtime door needs, against the real
 * `MeshDomainModule` it imports transitively:
 *
 * - Dynamic imports after `vi.resetModules()`, in the boot-agent style, so
 *   every Nest/Effect class the app graph holds is the same generation as
 *   the tokens this helper resolves with; the static `RuntimeClient` is
 *   Nest-free and needs no such care. `NODE_AGENT_DATA_DIR` is a fresh
 *   temp dir, so identity/credential are generated for this boot alone.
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
    }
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
    let tokensFile = ''
    let enabledSocketPath = ''
    let disabledSocketPath = ''

    beforeAll(() => {
        saveEnv()
        rootDir = mkdtempSync(join(tmpdir(), 'node-agent-runtime-'))
        dataDir = join(rootDir, 'data')
        tokensFile = join(rootDir, 'tokens.json')
        writeFileSync(
            tokensFile,
            JSON.stringify([testTokenEntry, limitedTokenEntry])
        )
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
                tokensFile,
                dataDir,
            })

            const bootedRuntime = await bootRuntimeTransport()
            app = bootedRuntime.app
            transport = bootedRuntime.transport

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
                token: 'test-token',
            })
            wrongTokenClient = new RuntimeClient({
                socketPath: enabledSocketPath,
                token: 'wrong-token',
            })
            limitedClient = new RuntimeClient({
                socketPath: enabledSocketPath,
                token: 'limited-token',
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
                features: ['identity', 'discovery'],
            })
        })

        it('returns whoami for the verified test-token principal', async () => {
            await expect(client.whoami()).resolves.toEqual({
                workloadId: testTokenEntry.workloadId,
                serviceId: testTokenEntry.serviceId,
                deploymentId: testTokenEntry.deploymentId,
                projectId: testTokenEntry.projectId,
                environment: testTokenEntry.environment,
                node: testTokenEntry.node,
                scopes: [...testTokenEntry.scopes],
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
                workloadId: limitedTokenEntry.workloadId,
                serviceId: limitedTokenEntry.serviceId,
                deploymentId: limitedTokenEntry.deploymentId,
                projectId: limitedTokenEntry.projectId,
                environment: limitedTokenEntry.environment,
                node: limitedTokenEntry.node,
                scopes: [...limitedTokenEntry.scopes],
                protocolVersion: 1,
            })
        })

        it('rejects discovery for the identity-only token with 403 RuntimeHttpError', async () => {
            expect(await httpStatusOf(limitedClient.discovery.list({}))).toBe(
                403
            )
        })
    })

    describe('disabled', () => {
        let transport: UnixTransportShape
        let booted = false
        let disabledApp: INestApplication | undefined

        beforeAll(async () => {
            Reflect.deleteProperty(process.env, 'NODE_AGENT_RUNTIME_ENABLED')
            setCommonEnv({
                socketPath: disabledSocketPath,
                tokensFile,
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
