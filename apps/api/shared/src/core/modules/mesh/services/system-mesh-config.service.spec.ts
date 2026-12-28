import { Effect, Logger } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SystemMeshConfigService } from './system-mesh-config.service'

import {
    noopNodeMeshConfigRepository,
    type NodeMeshConfigRepositoryShape,
    type NodeMeshConfigRow,
} from '../repositories/node-mesh-config.repository'

import type { NodeRecord, NodeRecordConfig } from './node-record.client'

const ROW_NODE_ID = '11111111-1111-4111-8111-111111111111'
const AGENT_NODE_ID = '22222222-2222-4222-8222-222222222222'

type ServiceOptions = {
    readonly meshConfigs?: NodeMeshConfigRepositoryShape
    readonly agent?: {
        readonly read?: () => Effect.Effect<NodeRecord | null, unknown>
        readonly write?: (
            patch: Partial<NodeRecordConfig>
        ) => Effect.Effect<unknown, unknown>
    }
    readonly env?: {
        readonly appUrl?: () => string | undefined
        readonly bootstrapPeers?: () => string | undefined
    }
}

function serviceWith(
    row: { nodeId: string; meshUrlsSnapshot?: readonly string[] } | null,
    mesh: { find?: () => unknown; upsert?: (data: unknown) => unknown } = {},
    options: ServiceOptions = {}
) {
    const nodeConfig = {
        find: () => Effect.succeed(row),
        upsert: () => Effect.succeed(row),
    } as never
    const meshConfigs =
        options.meshConfigs ??
        ({
            find: () =>
                Effect.succeed(
                    mesh.find ? mesh.find() : { syncIntervalMs: 10_000 }
                ),
            upsert: (data: unknown) =>
                Effect.succeed(mesh.upsert ? mesh.upsert(data) : null),
        } as never)
    const service = new SystemMeshConfigService.live({
        nodeConfig,
        meshConfigs,
        env: {
            appUrl: options.env?.appUrl ?? (() => undefined),
            bootstrapPeers: options.env?.bootstrapPeers ?? (() => undefined),
        },
        // No agent on the test host: the record reads null and nothing is mirrored.
        agent: {
            read: options.agent?.read ?? (() => Effect.succeed(null)),
            write: options.agent?.write ?? (() => Effect.succeed(null)),
        },
    })
    return Object.assign(service, {
        start: () => Effect.runPromise(service.onModuleInit()),
    })
}

function captureLogs() {
    const entries: { level: string; message: string }[] = []
    const layer = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            entries.push({
                level: logLevel,
                message: String(message),
            })
        }),
    ])
    return {
        layer,
        errors: () =>
            entries.filter(
                (entry) => entry.level === 'Error' || entry.level === 'Fatal'
            ),
    }
}

/** The row the local table holds: deliberately different from the mesh section the agent serves. */
const LOCAL_ROW: NodeMeshConfigRow = {
    id: 1,
    nodeServerUrl: 'https://local.example.com',
    bootstrapPeersEncrypted: 'wss://local-peer',
    syncIntervalMs: 10_000,
    trustStrictMinAckRatio: '1',
    trustStrictMaxAckAgeSeconds: 300,
    trustStrictRolloutWaveSize: 3,
    trustStrictAutoRollback: false,
    controlEnvelopeTrustRequired: false,
    createdAt: '2026-10-30T10:00:00.000Z',
    updatedAt: '2026-10-30T10:00:00.000Z',
}

const AGENT_RECORD: NodeRecord = {
    agentId: 'agent-a',
    configured: true,
    config: {
        nodeId: AGENT_NODE_ID,
        strategy: 'remote',
        setupState: 'setup_done',
        deployerVersion: '2.0.0',
        upgradedAtVersion: null,
        databaseUrl: null,
        databaseProvisioning: null,
        meshUrlsSnapshot: [],
        swarmConfig: null,
        peerServiceToken: null,
        peerServiceTokenExpiresAt: null,
        platformSecret: null,
        platformSecretUpdatedAt: null,
        platformSecretGeneration: 1,
        platformSecretPrevious: [],
        scanConfig: null,
        mesh: {
            nodeServerUrl: 'https://agent.example.com',
            bootstrapPeers: 'wss://agent-peer',
            syncIntervalMs: 5_000,
            trustStrictMinAckRatio: '0.75',
            trustStrictMaxAckAgeSeconds: 120,
            trustStrictRolloutWaveSize: 2,
            trustStrictAutoRollback: true,
            controlEnvelopeTrustRequired: true,
        },
        postSetupFlags: null,
        configuredAt: '2026-10-30T09:00:00.000Z',
        updatedAt: '2026-10-30T09:30:00.000Z',
    },
}

const AGENT_RECORD_WITHOUT_MESH: NodeRecord = {
    ...AGENT_RECORD,
    config: AGENT_RECORD.config ? { ...AGENT_RECORD.config, mesh: null } : null,
}

const PERSISTED_ROW: NodeMeshConfigRow = {
    ...LOCAL_ROW,
    nodeServerUrl: 'https://persisted.example.com',
    bootstrapPeersEncrypted: 'wss://persisted-peer',
}

afterEach(() => {
    Reflect.deleteProperty(process.env, 'MESH_NODE_ID')
})

describe('SystemMeshConfigService.getNodeId', () => {
    it('takes the platform node id from the node config the repository resolves (agent first, file second)', async () => {
        const service = serviceWith({ nodeId: ROW_NODE_ID })

        await service.start()

        expect(service.getNodeId()).toBe(ROW_NODE_ID)
    })

    it('never creates a node id from the environment: an unconfigured node has none', async () => {
        process.env.MESH_NODE_ID = 'node-from-env'
        const service = serviceWith(null)

        await service.start()

        expect(service.getNodeId()).toBe('')
    })
})

describe('SystemMeshConfigService mesh config source', () => {
    it("takes the mesh section of the node agent's record over the local row, and writes nothing locally", async () => {
        const upsert = vi.fn(() => LOCAL_ROW)
        const service = serviceWith(
            { nodeId: ROW_NODE_ID },
            { find: () => LOCAL_ROW, upsert }
        )

        await Effect.runPromise(service.applyAgentRecord(AGENT_RECORD))

        expect(service.getNodeId()).toBe(AGENT_NODE_ID)
        expect(service.getNodeServerUrl()).toBe('https://agent.example.com')
        expect(service.getBootstrapPeers()).toBe('wss://agent-peer')
        expect(service.getSyncIntervalMs()).toBe(5_000)
        expect(service.getTrustStrictMinAckRatio()).toBe(0.75)
        expect(service.getTrustStrictMaxAckAgeSeconds()).toBe(120)
        expect(service.getTrustStrictRolloutWaveSize()).toBe(2)
        expect(service.getTrustStrictAutoRollback()).toBe(true)
        expect(service.getControlEnvelopeTrustRequired()).toBe(true)
        // The agent owns the record: the local row is neither read over it nor rewritten behind its back.
        expect(upsert).not.toHaveBeenCalled()
    })
})

describe('SystemMeshConfigService projection boot (local database disabled)', () => {
    it('resolves the mesh from the agent without touching the neutral repository or logging an error', async () => {
        const find = vi.fn(() => Effect.succeed(null))
        const upsert = vi.fn(() => Effect.succeed(null))
        const write = vi.fn(() => Effect.succeed(null))
        const service = serviceWith(
            { nodeId: ROW_NODE_ID },
            {},
            {
                meshConfigs: { find, upsert },
                agent: {
                    read: () => Effect.succeed(AGENT_RECORD),
                    write,
                },
                env: { appUrl: () => 'https://env.example.com' },
            }
        )
        const logs = captureLogs()

        await Effect.runPromise(
            service.onModuleInit().pipe(Effect.provide(logs.layer))
        )

        expect(service.getNodeServerUrl()).toBe('https://agent.example.com')
        expect(service.getBootstrapPeers()).toBe('wss://agent-peer')
        expect(service.getSyncIntervalMs()).toBe(5_000)
        expect(find).not.toHaveBeenCalled()
        expect(upsert).not.toHaveBeenCalled()
        expect(write).not.toHaveBeenCalled()
        expect(logs.errors()).toEqual([])
    })

    it('resolves defaults from env and node config with no agent mesh, mirrors them to the agent, and logs no error', async () => {
        const write = vi.fn((_patch: Partial<NodeRecordConfig>) =>
            Effect.succeed({})
        )
        const service = serviceWith(
            {
                nodeId: ROW_NODE_ID,
                meshUrlsSnapshot: ['wss://snapshot-peer'],
            },
            {},
            {
                meshConfigs: noopNodeMeshConfigRepository,
                agent: {
                    read: () => Effect.succeed(AGENT_RECORD_WITHOUT_MESH),
                    write,
                },
                env: {
                    appUrl: () => 'https://env.example.com',
                    bootstrapPeers: () => 'wss://env-peer',
                },
            }
        )
        const logs = captureLogs()

        await Effect.runPromise(
            service.onModuleInit().pipe(Effect.provide(logs.layer))
        )

        expect(service.getNodeServerUrl()).toBe('https://env.example.com')
        expect(service.getBootstrapPeers()).toBe('wss://snapshot-peer')
        expect(service.getSyncIntervalMs()).toBe(10_000)
        expect(service.getTrustStrictMinAckRatio()).toBe(1)
        expect(service.getTrustStrictMaxAckAgeSeconds()).toBe(300)
        expect(service.getTrustStrictRolloutWaveSize()).toBe(3)
        expect(service.getTrustStrictAutoRollback()).toBe(false)
        expect(service.getControlEnvelopeTrustRequired()).toBe(false)
        expect(write).toHaveBeenCalledTimes(1)
        expect(write).toHaveBeenCalledWith({
            mesh: {
                nodeServerUrl: 'https://env.example.com',
                bootstrapPeers: 'wss://snapshot-peer',
                syncIntervalMs: 10_000,
                trustStrictMinAckRatio: '1',
                trustStrictMaxAckAgeSeconds: 300,
                trustStrictRolloutWaveSize: 3,
                trustStrictAutoRollback: false,
                controlEnvelopeTrustRequired: false,
            },
        })
        expect(logs.errors()).toEqual([])
    })

    it('boots with an absent agent record and disabled local database without logging an error', async () => {
        const service = serviceWith(
            { nodeId: ROW_NODE_ID },
            {},
            {
                meshConfigs: noopNodeMeshConfigRepository,
                env: {
                    bootstrapPeers: () => 'wss://env-peer',
                },
            }
        )
        const logs = captureLogs()

        await Effect.runPromise(
            service.onModuleInit().pipe(Effect.provide(logs.layer))
        )

        expect(service.getNodeServerUrl()).toBeNull()
        expect(service.getBootstrapPeers()).toBe('wss://env-peer')
        expect(logs.errors()).toEqual([])
    })
})

describe('SystemMeshConfigService local database mirroring', () => {
    it('returns an existing SQLite row and mirrors it to the agent when the agent has no mesh', async () => {
        const upsert = vi.fn(() => null)
        const write = vi.fn((_patch: Partial<NodeRecordConfig>) =>
            Effect.succeed({})
        )
        const service = serviceWith(
            { nodeId: ROW_NODE_ID },
            { find: () => LOCAL_ROW, upsert },
            {
                agent: {
                    read: () => Effect.succeed(AGENT_RECORD_WITHOUT_MESH),
                    write,
                },
            }
        )

        await service.start()

        expect(upsert).not.toHaveBeenCalled()
        expect(service.getNodeServerUrl()).toBe('https://local.example.com')
        expect(service.getBootstrapPeers()).toBe('wss://local-peer')
        expect(write).toHaveBeenCalledTimes(1)
        expect(write).toHaveBeenCalledWith({
            mesh: {
                nodeServerUrl: LOCAL_ROW.nodeServerUrl,
                bootstrapPeers: LOCAL_ROW.bootstrapPeersEncrypted,
                syncIntervalMs: LOCAL_ROW.syncIntervalMs,
                trustStrictMinAckRatio: LOCAL_ROW.trustStrictMinAckRatio,
                trustStrictMaxAckAgeSeconds:
                    LOCAL_ROW.trustStrictMaxAckAgeSeconds,
                trustStrictRolloutWaveSize:
                    LOCAL_ROW.trustStrictRolloutWaveSize,
                trustStrictAutoRollback: LOCAL_ROW.trustStrictAutoRollback,
                controlEnvelopeTrustRequired:
                    LOCAL_ROW.controlEnvelopeTrustRequired,
            },
        })
    })

    it('persists defaults to SQLite and mirrors the persisted row to the agent', async () => {
        const upsert = vi.fn((_data: unknown) => PERSISTED_ROW)
        const write = vi.fn((_patch: Partial<NodeRecordConfig>) =>
            Effect.succeed({})
        )
        const service = serviceWith(
            { nodeId: ROW_NODE_ID },
            { find: () => null, upsert },
            {
                agent: {
                    read: () => Effect.succeed(AGENT_RECORD_WITHOUT_MESH),
                    write,
                },
                env: {
                    appUrl: () => 'https://env.example.com',
                    bootstrapPeers: () => 'wss://env-peer',
                },
            }
        )

        await service.start()

        expect(upsert).toHaveBeenCalledTimes(1)
        expect(upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                nodeServerUrl: 'https://env.example.com',
                bootstrapPeersEncrypted: 'wss://env-peer',
                syncIntervalMs: 10_000,
            })
        )
        expect(service.getNodeServerUrl()).toBe('https://persisted.example.com')
        expect(service.getBootstrapPeers()).toBe('wss://persisted-peer')
        expect(write).toHaveBeenCalledTimes(1)
        expect(write).toHaveBeenCalledWith({
            mesh: {
                nodeServerUrl: PERSISTED_ROW.nodeServerUrl,
                bootstrapPeers: PERSISTED_ROW.bootstrapPeersEncrypted,
                syncIntervalMs: PERSISTED_ROW.syncIntervalMs,
                trustStrictMinAckRatio: PERSISTED_ROW.trustStrictMinAckRatio,
                trustStrictMaxAckAgeSeconds:
                    PERSISTED_ROW.trustStrictMaxAckAgeSeconds,
                trustStrictRolloutWaveSize:
                    PERSISTED_ROW.trustStrictRolloutWaveSize,
                trustStrictAutoRollback: PERSISTED_ROW.trustStrictAutoRollback,
                controlEnvelopeTrustRequired:
                    PERSISTED_ROW.controlEnvelopeTrustRequired,
            },
        })
    })
})

describe('noopNodeMeshConfigRepository', () => {
    it('resolves null on find and upsert without touching a database', async () => {
        expect(
            await Effect.runPromise(noopNodeMeshConfigRepository.find())
        ).toBeNull()
        expect(
            await Effect.runPromise(
                noopNodeMeshConfigRepository.upsert({
                    nodeServerUrl: null,
                    bootstrapPeersEncrypted: null,
                    syncIntervalMs: 10_000,
                    trustStrictMinAckRatio: '1',
                    trustStrictMaxAckAgeSeconds: 300,
                    trustStrictRolloutWaveSize: 3,
                    trustStrictAutoRollback: false,
                    controlEnvelopeTrustRequired: false,
                    createdAt: LOCAL_ROW.createdAt,
                    updatedAt: LOCAL_ROW.updatedAt,
                })
            )
        ).toBeNull()
    })
})
