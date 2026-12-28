/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the projection mount point before compiling the app; it is a runtime input, not a build input */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
    derivePurposeKeys,
    type RootSecretRing,
} from '@deployer/shared/core/modules/node-state/purpose-keys'

import type { MeshTransportService } from '@/transport/mesh-transport.service'

import type { INestApplication } from '@nestjs/common'

const PLATFORM_NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60'

const expectedProjectionPurposes = (rootRing: RootSecretRing) => {
    const derived = derivePurposeKeys(rootRing)
    const strip = (purpose: keyof typeof derived) => ({
        current: derived[purpose].current,
        previous: derived[purpose].previous.map((entry) => ({
            generation: entry.generation,
            key: entry.key,
        })),
    })
    return {
        session: strip('session'),
        column: strip('column'),
        claim: strip('claim'),
        ingress: strip('ingress'),
        workload: strip('workload'),
    }
}

const ENV_KEYS = [
    'NODE_AGENT_DATA_DIR',
    'NODE_AGENT_SECRETS_DIR',
    'NODE_AGENT_SECRET',
    'MESH_NODE_ID',
    'MESH_SEEDS',
    'NODE_AGENT_SOCKET',
    'NODE_AGENT_ADMIN_SOCKET',
    'NODE_AGENT_RUNTIME_ENABLED',
    'NODE_AGENT_RUNTIME_SOCKET',
    'NODE_AGENT_SOCKET_UID',
    'NODE_AGENT_SOCKET_GID',
    'MESH_GOSSIP_FANOUT',
    'MESH_GOSSIP_INTERVAL_MS',
    'MESH_DOORS_INTERVAL_MS',
    'MESH_DNS_ADDRESSES',
    'MESH_DNS_PORT',
    'MESH_SWARM_CIDR',
    'NODE_AGENT_DRAIN_TIMEOUT_MS',
    'MESH_ADVERTISE_URL',
] as const

/**
 * A restart with an existing record: the boot hook must publish `node-secrets.json` before the mesh transport binds its
 * sockets and starts its doors, and before the runtime transport binds its socket. Each transport's own
 * `onApplicationBootstrap` observes the file at its first instruction.
 */
describe('node secrets projection on boot', () => {
    let app: INestApplication | undefined
    let root = ''
    let secretsDir = ''
    const observedBeforeMeshTransport: boolean[] = []
    const observedBeforeRuntimeTransport: boolean[] = []
    const savedEnv = new Map<string, string | undefined>()

    beforeAll(async () => {
        root = mkdtempSync(join(tmpdir(), 'node-agent-projection-boot-'))
        const dataDir = join(root, 'data')
        secretsDir = join(root, 'node-secrets')
        for (const key of ENV_KEYS) {
            savedEnv.set(key, process.env[key])
            Reflect.deleteProperty(process.env, key)
        }
        process.env.NODE_AGENT_DATA_DIR = dataDir
        process.env.NODE_AGENT_SECRETS_DIR = secretsDir
        process.env.NODE_AGENT_RUNTIME_ENABLED = 'true'
        process.env.NODE_AGENT_RUNTIME_SOCKET = join(root, 'runtime.sock')
        // The socket-files port treats chown as fatal; name this process's own owner so binding needs no privilege.
        process.env.NODE_AGENT_SOCKET_UID = String(process.getuid?.() ?? 1001)
        process.env.NODE_AGENT_SOCKET_GID = String(process.getgid?.() ?? 1001)
        process.env.MESH_ADVERTISE_URL = 'ws://127.0.0.1:1/mesh/ws'
        process.env.MESH_GOSSIP_INTERVAL_MS = '100'
        process.env.MESH_DOORS_INTERVAL_MS = '100'
        process.env.NODE_AGENT_DRAIN_TIMEOUT_MS = '200'

        vi.resetModules()
        await import('@orpc/effect/extensions/effect')
        await import('@deployer/shared/core/orpc/context')
        const { Effect: EffectApi } = await import('effect')
        const { openAgentStore } =
            await import('@/local/agent-store/agent-store')
        const store = await openAgentStore(dataDir)
        const storedRecord = {
            nodeId: PLATFORM_NODE_ID,
            strategy: 'local',
            setupState: 'setup_done',
            deployerVersion: '1.2.3',
            upgradedAtVersion: null,
            databaseUrl: 'postgres://deployer:db@postgres:5432/deployer',
            databaseProvisioning: 'local',
            meshUrlsSnapshot: [],
            swarmConfig: {
                mode: 'join',
                policy: 'auto',
                advertiseAddr: null,
                joinToken: 'join-token-value',
                joinAddrs: [],
            },
            peerServiceToken: 'peer-token-value',
            peerServiceTokenExpiresAt: null,
            platformSecret: 'platform-secret-value',
            platformSecretUpdatedAt: null,
            platformSecretGeneration: 2,
            platformSecretPrevious: [
                { generation: 1, value: 'older-secret-value' },
            ],
            scanConfig: null,
            mesh: null,
            postSetupFlags: null,
            configuredAt: '2026-12-12T00:00:00.000Z',
            updatedAt: '2026-12-13T00:00:00.000Z',
        }
        await EffectApi.runPromise(
            store.putNodeConfig(JSON.stringify(storedRecord), Date.now())
        )
        await EffectApi.runPromise(store.close())

        const { createApiServerApp } = await import('@deployer/shared/server')
        const { NodeAgentServiceModule } = await import('@/app.module')
        const { MeshTransportService: Transport } =
            await import('@/transport/mesh-transport.service')
        const originalMesh = Transport.prototype.onApplicationBootstrap
        vi.spyOn(
            Transport.prototype,
            'onApplicationBootstrap'
        ).mockImplementation(async function (this: MeshTransportService) {
            observedBeforeMeshTransport.push(
                existsSync(join(secretsDir, 'node-secrets.json'))
            )
            await originalMesh.call(this)
        })
        // The runtime transport is enabled in this spec so the real socket-binding class is constructed;
        // `serviceLifecycle(UnixTransport)` drives its `onApplicationBootstrap` at application bootstrap.
        const { UnixTransport } = await import('@deployer/effect-unix')
        const runtimeProto = UnixTransport.live.prototype
        const originalRuntime = runtimeProto.onApplicationBootstrap
        vi.spyOn(runtimeProto, 'onApplicationBootstrap').mockImplementation(
            function (this: InstanceType<typeof UnixTransport.live>) {
                observedBeforeRuntimeTransport.push(
                    existsSync(join(secretsDir, 'node-secrets.json'))
                )
                return originalRuntime.call(this)
            }
        )
        app = await createApiServerApp(NodeAgentServiceModule)
        await app.listen(0, '127.0.0.1')
    }, 60_000)

    afterAll(async () => {
        vi.restoreAllMocks()
        await app?.close()
        for (const [key, value] of savedEnv) {
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
        if (root) rmSync(root, { recursive: true, force: true })
    }, 30_000)

    it('publishes the projection before mesh and runtime transports start, without the swarm or peer credentials', () => {
        // More than one Unix transport may bootstrap (runtime door, agents);
        // every one must have seen the projection, and at least one must run.
        expect(observedBeforeMeshTransport.length).toBeGreaterThan(0)
        expect(observedBeforeMeshTransport.every(Boolean)).toBe(true)
        expect(observedBeforeRuntimeTransport.length).toBeGreaterThan(0)
        expect(observedBeforeRuntimeTransport.every(Boolean)).toBe(true)

        const projection = JSON.parse(
            readFileSync(join(secretsDir, 'node-secrets.json'), 'utf8')
        ) as Record<string, unknown>
        expect(Object.keys(projection).sort()).toEqual(
            [
                'v',
                'generation',
                'writtenAt',
                'nodeId',
                'purposes',
                'databaseUrl',
                'node',
            ].sort()
        )
        expect(projection).toMatchObject({
            v: 2,
            generation: 2,
            nodeId: PLATFORM_NODE_ID,
            databaseUrl: 'postgres://deployer:db@postgres:5432/deployer',
            node: {
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                setupState: 'setup_done',
                swarmConfig: {
                    mode: 'join',
                    policy: 'auto',
                    advertiseAddr: null,
                    joinAddrs: [],
                },
            },
        })
        expect(projection.purposes).toEqual(
            expectedProjectionPurposes({
                generation: 2,
                value: 'platform-secret-value',
                previous: [{ generation: 1, value: 'older-secret-value' }],
            })
        )
        const serialized = JSON.stringify(projection)
        for (const excluded of [
            'platform-secret-value',
            'older-secret-value',
            'platformSecret',
            'join-token-value',
            'peer-token-value',
            'joinToken',
            'peerServiceToken',
        ]) {
            expect(serialized).not.toContain(excluded)
        }
    })
})
