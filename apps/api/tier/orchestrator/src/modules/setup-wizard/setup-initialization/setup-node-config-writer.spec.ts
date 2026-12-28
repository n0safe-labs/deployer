import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { NodeConfigRow } from '@deployer/node-state'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    SetupNodeConfigWriter,
    type SetupNodeConfigWriteAgent,
} from './setup-node-config-writer'

function makeRow(overrides: Partial<NodeConfigRow> = {}): NodeConfigRow {
    return {
        id: 1,
        nodeId: 'joiner-node-1',
        strategy: 'remote',
        setupState: 'setup_done',
        deployerVersion: '1.2.3',
        upgradedAtVersion: null,
        meshUrlsSnapshot: [],
        databaseUrl: 'postgresql://fleet:secret@fleet-db:5432/deployer',
        databaseProvisioning: 'external',
        configuredAt: '2026-12-15T00:00:00.000Z',
        peerServiceToken: null,
        peerServiceTokenExpiresAt: null,
        updatedAt: '2026-12-15T00:00:00.000Z',
        platformSecret: 'fleet-platform-secret',
        platformSecretUpdatedAt: '2026-12-15T00:00:00.000Z',
        platformSecretGeneration: 2,
        platformSecretPrevious: [
            { generation: 1, value: 'older-fleet-secret' },
        ],
        scanConfig: null,
        postSetupFlags: { 'setup.managedWeb': 'api-only' },
        swarmConfig: {
            mode: 'join',
            policy: 'worker',
            advertiseAddr: null,
            joinToken: 'SWMTKN-worker',
            joinAddrs: ['10.77.0.1:2377'],
        },
        ...overrides,
    }
}

function makeWriter(options: {
    localRow?: NodeConfigRow | null
    writeAgent?: SetupNodeConfigWriteAgent
}) {
    const localRow = options.localRow ?? makeRow()
    const localUpsert = vi.fn(() => Effect.succeed(localRow))
    const localFind = vi.fn(() => Effect.succeed(localRow))
    const local = { find: localFind, upsert: localUpsert } as unknown as Pick<
        LocalNodeConfig['Service'],
        'find' | 'upsert'
    >
    const writeAgent =
        options.writeAgent ?? vi.fn(() => Effect.succeed({ configured: true }))
    const writer = new SetupNodeConfigWriter(
        local,
        writeAgent as SetupNodeConfigWriteAgent
    )
    return { writer, localUpsert, localFind, writeAgent }
}

describe('SetupNodeConfigWriter', () => {
    it('find delegates to the local node config row', async () => {
        const row = makeRow()
        const { writer, localFind } = makeWriter({ localRow: row })

        await expect(Effect.runPromise(writer.find())).resolves.toBe(row)
        expect(localFind).toHaveBeenCalledOnce()
    })

    it('upsert writes the local SQLite row first, then sends the full row through admin node.configure', async () => {
        const row = makeRow()
        const order: string[] = []
        const localUpsert = vi.fn(() => {
            order.push('local:upsert')
            return Effect.succeed(row)
        })
        const writeAgent = vi.fn((_patch: unknown, _options: unknown) => {
            order.push('agent:configure')
            return Effect.succeed({ configured: true })
        })
        const local = {
            find: vi.fn(() => Effect.succeed(row)),
            upsert: localUpsert,
        } as unknown as Pick<LocalNodeConfig['Service'], 'find' | 'upsert'>
        const writer = new SetupNodeConfigWriter(
            local,
            writeAgent as unknown as SetupNodeConfigWriteAgent
        )
        const input = {
            nodeId: row.nodeId,
            strategy: row.strategy,
            setupState: row.setupState,
            databaseUrl: row.databaseUrl,
        } as Parameters<SetupNodeConfigWriter['upsert']>[0]

        await expect(Effect.runPromise(writer.upsert(input))).resolves.toBe(row)

        expect(order).toEqual(['local:upsert', 'agent:configure'])
        expect(localUpsert).toHaveBeenCalledWith(input)
        expect(writeAgent).toHaveBeenCalledWith(
            {
                nodeId: 'joiner-node-1',
                strategy: 'remote',
                setupState: 'setup_done',
                deployerVersion: '1.2.3',
                upgradedAtVersion: null,
                databaseUrl: 'postgresql://fleet:secret@fleet-db:5432/deployer',
                databaseProvisioning: 'external',
                meshUrlsSnapshot: [],
                swarmConfig: {
                    mode: 'join',
                    policy: 'worker',
                    advertiseAddr: null,
                    joinToken: 'SWMTKN-worker',
                    joinAddrs: ['10.77.0.1:2377'],
                },
                peerServiceToken: null,
                peerServiceTokenExpiresAt: null,
                platformSecret: 'fleet-platform-secret',
                platformSecretUpdatedAt: '2026-12-15T00:00:00.000Z',
                platformSecretGeneration: 2,
                platformSecretPrevious: [
                    { generation: 1, value: 'older-fleet-secret' },
                ],
                scanConfig: null,
                postSetupFlags: { 'setup.managedWeb': 'api-only' },
            },
            { door: 'admin' }
        )
        // The patch is the full agent record shape (no local id/timestamps).
        expect(writeAgent.mock.calls[0]?.[0]).not.toHaveProperty('id')
        expect(writeAgent.mock.calls[0]?.[0]).toMatchObject({
            platformSecret: 'fleet-platform-secret',
            swarmConfig: {
                joinToken: 'SWMTKN-worker',
                joinAddrs: ['10.77.0.1:2377'],
            },
            databaseUrl: 'postgresql://fleet:secret@fleet-db:5432/deployer',
        })
    })

    const unavailableAgents: [string, ReturnType<typeof vi.fn>][] = [
        ['returns null', vi.fn(() => Effect.succeed(null))],
        [
            'throws',
            vi.fn(() => Effect.fail(new Error('admin socket unavailable'))),
        ],
    ]
    it.each(unavailableAgents)(
        'upsert still succeeds when the agent write %s',
        async (_name, writeAgent) => {
            const row = makeRow()
            const { writer, localUpsert } = makeWriter({
                localRow: row,
                writeAgent: writeAgent as unknown as SetupNodeConfigWriteAgent,
            })
            const input = {
                nodeId: row.nodeId,
                strategy: row.strategy,
                setupState: row.setupState,
            } as Parameters<SetupNodeConfigWriter['upsert']>[0]

            await expect(Effect.runPromise(writer.upsert(input))).resolves.toBe(
                row
            )
            expect(localUpsert).toHaveBeenCalledWith(input)
            expect(writeAgent).toHaveBeenCalledOnce()
        }
    )
})
