import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { LocalDatabaseError, type NodeConfigRow } from '@deployer/node-state'
import type {
    NodeRecord,
    NodeRecordConfig,
    NodeRecordOptions,
} from '@deployer/shared/core/modules/mesh/services/node-record.client'

import { NodeConfigBackfillService } from './node-config-backfill.service'

const localRow = (overrides: Partial<NodeConfigRow> = {}): NodeConfigRow => ({
    id: 1,
    nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60',
    strategy: 'local',
    setupState: 'setup_done',
    deployerVersion: '1.2.3',
    upgradedAtVersion: null,
    meshUrlsSnapshot: ['https://mesh.example:8443'],
    databaseUrl: 'postgresql://deployer:secret@postgres:5432/deployer',
    databaseProvisioning: 'local',
    configuredAt: '2026-12-12T00:00:00.000Z',
    peerServiceToken: null,
    peerServiceTokenExpiresAt: null,
    updatedAt: '2026-12-13T00:00:00.000Z',
    platformSecret: 'local-platform-secret',
    platformSecretUpdatedAt: '2026-12-12T00:01:00.000Z',
    platformSecretGeneration: 1,
    platformSecretPrevious: [],
    scanConfig: null,
    postSetupFlags: null,
    swarmConfig: null,
    ...overrides,
})

const agentConfig = (
    overrides: Partial<NodeRecordConfig> = {}
): NodeRecordConfig => ({
    nodeId: null,
    strategy: 'local',
    setupState: 'not_started',
    deployerVersion: null,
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
    mesh: null,
    postSetupFlags: null,
    configuredAt: null,
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
})

const agentRecord = (config: NodeRecordConfig | null): NodeRecord => ({
    agentId: 'agent-1',
    configured: config !== null,
    config,
})

const runService = async (input: {
    readonly local: NodeConfigRow | null
    readonly agent: NodeRecord | null
    readonly writeResult?: NodeRecord | null
}) => {
    const read = vi.fn(
        (_options: NodeRecordOptions): Effect.Effect<NodeRecord | null> =>
            Effect.succeed(input.agent)
    )
    const write = vi.fn(
        (
            _patch: Partial<NodeRecordConfig>,
            _options: NodeRecordOptions
        ): Effect.Effect<NodeRecord | null> =>
            Effect.succeed(
                input.writeResult === undefined
                    ? input.agent
                    : input.writeResult
            )
    )
    const service = new NodeConfigBackfillService.live(
        { find: () => Effect.succeed(input.local) },
        read,
        write
    )
    const result = await Effect.runPromise(service.run())
    return { result, read, write }
}

describe('NodeConfigBackfillService', () => {
    it('writes the fill-only-missing patch through the admin door', async () => {
        const { result, read, write } = await runService({
            local: localRow(),
            agent: agentRecord(agentConfig()),
        })

        expect(read).toHaveBeenCalledWith({ door: 'admin' })
        expect(write).toHaveBeenCalledWith(
            expect.objectContaining({
                nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60',
                databaseUrl:
                    'postgresql://deployer:secret@postgres:5432/deployer',
                platformSecret: 'local-platform-secret',
            }),
            { door: 'admin' }
        )
        expect(result.status).toBe('applied')
        expect(result.fields).toContain('platformSecret')
    })

    it('does nothing when the local row is missing or unreadable', async () => {
        const missing = await runService({
            local: null,
            agent: agentRecord(agentConfig()),
        })
        expect(missing.result).toEqual({
            status: 'skipped',
            reason: 'no-local-config',
            fields: [],
        })
        expect(missing.read).not.toHaveBeenCalled()
        expect(missing.write).not.toHaveBeenCalled()

        const read = vi.fn(
            (_options: NodeRecordOptions): Effect.Effect<NodeRecord | null> =>
                Effect.succeed(null)
        )
        const write = vi.fn(
            (
                _patch: Partial<NodeRecordConfig>,
                _options: NodeRecordOptions
            ): Effect.Effect<NodeRecord | null> => Effect.succeed(null)
        )
        const service = new NodeConfigBackfillService.live(
            {
                find: () =>
                    Effect.fail(
                        new LocalDatabaseError({
                            operation: 'read node_config',
                            reason: 'unreadable',
                        })
                    ),
            },
            read,
            write
        )
        const result = await Effect.runPromise(service.run())
        expect(result).toEqual({
            status: 'skipped',
            reason: 'local-unreadable',
            fields: [],
        })
        expect(read).not.toHaveBeenCalled()
        expect(write).not.toHaveBeenCalled()
    })

    it('skips without writing when the agent is unreachable or times out', async () => {
        const write = vi.fn(
            (
                _patch: Partial<NodeRecordConfig>,
                _options: NodeRecordOptions
            ): Effect.Effect<NodeRecord | null> => Effect.succeed(null)
        )
        const service = new NodeConfigBackfillService.live(
            { find: () => Effect.succeed(localRow()) },
            () => Effect.succeed(null),
            write
        )

        const result = await Effect.runPromise(service.run())

        expect(result).toEqual({
            status: 'skipped',
            reason: 'agent-unavailable',
            fields: [],
        })
        expect(write).not.toHaveBeenCalled()
    })

    it('performs no admin write for an empty patch (idempotent)', async () => {
        const { result, write } = await runService({
            local: localRow(),
            agent: agentRecord(
                agentConfig({
                    nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60',
                    setupState: 'setup_done',
                    deployerVersion: '1.2.3',
                    databaseUrl:
                        'postgresql://deployer:secret@postgres:5432/deployer',
                    databaseProvisioning: 'local',
                    meshUrlsSnapshot: ['https://mesh.example:8443'],
                    platformSecret: 'local-platform-secret',
                    platformSecretUpdatedAt: '2026-12-12T00:01:00.000Z',
                    platformSecretGeneration: 1,
                    platformSecretPrevious: [],
                })
            ),
        })

        expect(result).toEqual({ status: 'noop', fields: [] })
        expect(write).not.toHaveBeenCalled()
    })

    it('reports a failed admin write without throwing', async () => {
        const { result } = await runService({
            local: localRow(),
            agent: agentRecord(agentConfig()),
            writeResult: null,
        })

        expect(result.status).toBe('write-failed')
        expect(result.fields).toContain('nodeId')
    })
})
