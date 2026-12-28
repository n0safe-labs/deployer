import { describe, expect, it } from 'vitest'

import type { NodeConfigRow } from '@deployer/node-state'
import type {
    NodeRecord,
    NodeRecordConfig,
} from '@deployer/shared/core/modules/mesh/services/node-record.client'

import { planNodeConfigBackfill } from './node-config-backfill.planner'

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
    peerServiceToken: 'peer-secret-token',
    peerServiceTokenExpiresAt: null,
    updatedAt: '2026-12-13T00:00:00.000Z',
    platformSecret: 'local-platform-secret',
    platformSecretUpdatedAt: '2026-12-12T00:01:00.000Z',
    platformSecretGeneration: 1,
    platformSecretPrevious: [],
    scanConfig: { autoScan: true, scanners: ['trivy'] },
    postSetupFlags: { setup: 'managed' },
    swarmConfig: {
        mode: 'join',
        policy: 'auto',
        advertiseAddr: null,
        joinToken: 'SWMTKN-1-local-secret',
        joinAddrs: ['10.0.0.1:2377'],
    },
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
    configuredAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
})

const agentRecord = (
    config: NodeRecordConfig | null,
    overrides: Partial<NodeRecord> = {}
): NodeRecord => ({
    agentId: 'agent-1',
    configured: config !== null,
    config,
    ...overrides,
})

describe('planNodeConfigBackfill', () => {
    it('fills every missing whitelisted field into an empty agent record', () => {
        const patch = planNodeConfigBackfill({
            local: localRow({ upgradedAtVersion: '1.2.2' }),
            agent: agentRecord(null),
        })

        expect(patch).toEqual({
            nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60',
            strategy: 'local',
            setupState: 'setup_done',
            deployerVersion: '1.2.3',
            upgradedAtVersion: '1.2.2',
            databaseUrl: 'postgresql://deployer:secret@postgres:5432/deployer',
            databaseProvisioning: 'local',
            meshUrlsSnapshot: ['https://mesh.example:8443'],
            swarmConfig: {
                mode: 'join',
                policy: 'auto',
                advertiseAddr: null,
                joinToken: 'SWMTKN-1-local-secret',
                joinAddrs: ['10.0.0.1:2377'],
            },
            platformSecret: 'local-platform-secret',
            platformSecretUpdatedAt: '2026-12-12T00:01:00.000Z',
            platformSecretGeneration: 1,
            platformSecretPrevious: [],
            scanConfig: { autoScan: true, scanners: ['trivy'] },
            postSetupFlags: { setup: 'managed' },
        })
    })

    it('preserves existing agent values and produces an empty patch when nothing is missing', () => {
        const existing = agentConfig({
            nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f61',
            strategy: 'remote',
            setupState: 'upgrade_pending',
            deployerVersion: '9.9.9',
            upgradedAtVersion: '9.9.8',
            databaseUrl: 'postgresql://agent:own@postgres:5432/agent',
            databaseProvisioning: 'external',
            meshUrlsSnapshot: ['https://agent.example'],
            swarmConfig: {
                mode: 'create',
                policy: 'worker',
                advertiseAddr: '10.0.0.2',
                joinToken: 'agent-join-token',
                joinAddrs: ['10.0.0.2:2377'],
            },
            platformSecret: 'agent-platform-secret',
            platformSecretUpdatedAt: '2026-12-13T00:00:00.000Z',
            platformSecretGeneration: 4,
            platformSecretPrevious: [{ generation: 3, value: 'agent-earlier' }],
            scanConfig: { autoScan: false, scanners: ['grype'] },
            postSetupFlags: { setup: 'api-only' },
        })
        const local = localRow({ platformSecretGeneration: 2 })

        const patch = planNodeConfigBackfill({
            local,
            agent: agentRecord(existing),
        })

        expect(patch).toEqual({})
    })

    it('never overwrites an existing agent platform secret ring, even with a higher local generation', () => {
        const existing = agentConfig({
            nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60',
            setupState: 'setup_done',
            deployerVersion: '1.2.3',
            databaseUrl: 'postgresql://deployer:secret@postgres:5432/deployer',
            databaseProvisioning: 'local',
            meshUrlsSnapshot: ['https://mesh.example:8443'],
            swarmConfig: {
                mode: 'join',
                policy: 'auto',
                advertiseAddr: null,
                joinToken: 'SWMTKN-1-local-secret',
                joinAddrs: ['10.0.0.1:2377'],
            },
            platformSecret: 'agent-secret-g3',
            platformSecretGeneration: 3,
            platformSecretPrevious: [
                { generation: 2, value: 'agent-secret-g2' },
            ],
            platformSecretUpdatedAt: '2026-12-13T00:00:00.000Z',
            scanConfig: { autoScan: true, scanners: ['trivy'] },
            postSetupFlags: { setup: 'managed' },
        })
        const local = localRow({
            platformSecret: 'local-secret-g5',
            platformSecretGeneration: 5,
            platformSecretPrevious: [
                { generation: 4, value: 'local-secret-g4' },
            ],
            platformSecretUpdatedAt: '2026-12-14T00:00:00.000Z',
        })

        const patch = planNodeConfigBackfill({
            local,
            agent: agentRecord(existing),
        })

        expect(patch).toEqual({})
    })

    it('preserves an equal or higher agent generation when the agent has no current secret', () => {
        const local = localRow({
            platformSecret: 'local-secret-g2',
            platformSecretGeneration: 2,
            platformSecretPrevious: [{ generation: 1, value: 'local-g1' }],
        })
        const base = {
            nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60',
            setupState: 'setup_done' as const,
            deployerVersion: '1.2.3',
            databaseUrl: 'postgresql://deployer:secret@postgres:5432/deployer',
            databaseProvisioning: 'local' as const,
            meshUrlsSnapshot: ['https://mesh.example:8443'],
            swarmConfig: {
                mode: 'join' as const,
                policy: 'auto' as const,
                advertiseAddr: null,
                joinToken: 'SWMTKN-1-local-secret',
                joinAddrs: ['10.0.0.1:2377'],
            },
            scanConfig: { autoScan: true, scanners: ['trivy' as const] },
            postSetupFlags: { setup: 'managed' },
        }

        const higher = planNodeConfigBackfill({
            local,
            agent: agentRecord(
                agentConfig({
                    ...base,
                    platformSecret: null,
                    platformSecretGeneration: 3,
                })
            ),
        })
        expect(higher).toEqual({})

        const equal = planNodeConfigBackfill({
            local,
            agent: agentRecord(
                agentConfig({
                    ...base,
                    platformSecret: null,
                    platformSecretGeneration: 2,
                })
            ),
        })
        expect(equal).toEqual({
            platformSecret: 'local-secret-g2',
            platformSecretUpdatedAt: '2026-12-12T00:01:00.000Z',
            platformSecretGeneration: 2,
            platformSecretPrevious: [{ generation: 1, value: 'local-g1' }],
        })
    })

    it('copies no platform secret fields when local has no secret', () => {
        const patch = planNodeConfigBackfill({
            local: localRow({
                platformSecret: null,
                platformSecretUpdatedAt: null,
                platformSecretPrevious: [{ generation: 1, value: 'stale' }],
            }),
            agent: agentRecord(agentConfig()),
        })

        expect(patch).not.toHaveProperty('platformSecret')
        expect(patch).not.toHaveProperty('platformSecretUpdatedAt')
        expect(patch).not.toHaveProperty('platformSecretGeneration')
        expect(patch).not.toHaveProperty('platformSecretPrevious')
    })

    it('copies a missing swarmConfig with the full configure shape', () => {
        const local = localRow()
        const patch = planNodeConfigBackfill({
            local,
            agent: agentRecord(agentConfig()),
        })

        expect(patch.swarmConfig).toEqual({
            mode: 'join',
            policy: 'auto',
            advertiseAddr: null,
            joinToken: 'SWMTKN-1-local-secret',
            joinAddrs: ['10.0.0.1:2377'],
        })
        expect(patch.swarmConfig?.joinAddrs).not.toBe(
            local.swarmConfig?.joinAddrs
        )
    })

    it('does not overwrite an existing agent swarmConfig', () => {
        const patch = planNodeConfigBackfill({
            local: localRow(),
            agent: agentRecord(
                agentConfig({
                    swarmConfig: {
                        mode: 'create',
                        policy: 'worker',
                        advertiseAddr: '10.0.0.2',
                        joinToken: 'agent-join-token',
                        joinAddrs: ['10.0.0.2:2377'],
                    },
                })
            ),
        })

        expect(patch).not.toHaveProperty('swarmConfig')
        expect(JSON.stringify(patch)).not.toContain('SWMTKN-1-local-secret')
    })

    it('never carries peerServiceToken or server-stamped timestamps', () => {
        const patch = planNodeConfigBackfill({
            local: localRow(),
            agent: agentRecord(agentConfig()),
        })
        const serialized = JSON.stringify(patch)

        expect(patch).not.toHaveProperty('peerServiceToken')
        expect(patch).not.toHaveProperty('peerServiceTokenExpiresAt')
        expect(patch).not.toHaveProperty('configuredAt')
        expect(patch).not.toHaveProperty('updatedAt')
        expect(serialized).not.toContain('peer-secret-token')
        // The agent's projection writer excludes joinToken; only the configure patch carries it.
        expect(patch.swarmConfig).toHaveProperty(
            'joinToken',
            'SWMTKN-1-local-secret'
        )
    })

    it('returns an empty patch without local or agent input', () => {
        expect(
            planNodeConfigBackfill({ local: null, agent: agentRecord(null) })
        ).toEqual({})
        expect(
            planNodeConfigBackfill({ local: localRow(), agent: null })
        ).toEqual({})
    })

    it('is idempotent once applied to the agent record', () => {
        const local = localRow()
        const agent = agentRecord(agentConfig())
        const first = planNodeConfigBackfill({ local, agent })
        expect(Object.keys(first).length).toBeGreaterThan(0)

        const after = agentRecord(agentConfig(first))
        expect(planNodeConfigBackfill({ local, agent: after })).toEqual({})
    })
})
