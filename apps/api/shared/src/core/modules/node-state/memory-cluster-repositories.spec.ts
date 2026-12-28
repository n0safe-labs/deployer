import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { ClusterSnapshot } from '@deployer/contracts-entities'

import {
    MemoryClusterNodeInventoryRepository,
    MemoryClusterNodeRepository,
} from './memory-cluster-repositories'

const snapshot = (term: number): ClusterSnapshot => ({
    clusterId: 'cluster-abc',
    clusterName: null,
    localNodeState: 'active',
    controlAvailable: true,
    nodeCount: 3,
    managerCount: 3,
    localNode: {
        nodeId: 'n1',
        hostname: 'node-1',
        swarmRole: 'manager',
        platformRole: 'both',
        isMaster: true,
        isIngress: true,
        availability: 'active',
        capacity: { nanoCpus: 4_000_000_000, memoryBytes: 8_589_934_592 },
        labels: { 'deployer.ingress': 'true' },
        lastHeartbeatAt: '2026-09-04T00:00:00Z',
    },
    master: {
        nodeId: 'n1',
        term,
        electedAt: '2026-09-04T00:00:00Z',
        heartbeatAt: '2026-09-04T00:00:00Z',
        reason: 'raft_leader',
    },
    membership: {
        nodeId: 'n1',
        state: 'active',
        joinedAt: '2026-09-04T00:00:00Z',
    },
})

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
    Effect.runPromise(effect)

const engineNode = (nodeId: string) => ({
    nodeId,
    hostname: `host-${nodeId}`,
    swarmRole: 'worker' as const,
    platformRole: 'worker' as const,
    isLeader: false,
    isIngress: false,
    availability: 'active' as const,
    state: 'ready' as const,
    nanoCpus: null,
    memoryBytes: null,
    labels: {},
})

describe('MemoryClusterNodeRepository', () => {
    it('stores the snapshot with explicit join tokens and replaces it on the next write', async () => {
        const repository = new MemoryClusterNodeRepository()

        expect(await run(repository.find())).toBeNull()

        const first = await run(
            repository.upsertFromSnapshot(snapshot(4), {
                worker: 'worker-token-1',
                manager: 'manager-token-1',
            })
        )
        expect(first).toMatchObject({
            id: 1,
            clusterId: 'cluster-abc',
            masterTerm: 4,
            joinTokenWorker: 'worker-token-1',
            joinTokenManager: 'manager-token-1',
            lastHeartbeatAt: '2026-09-04T00:00:00Z',
        })

        const second = await run(repository.upsertFromSnapshot(snapshot(5)))
        expect(second).toMatchObject({
            masterTerm: 5,
            joinTokenWorker: null,
            joinTokenManager: null,
        })
        expect(await run(repository.find())).toEqual(second)
    })

    it('lets one claimant win a term and refreshes the master heartbeat', async () => {
        const repository = new MemoryClusterNodeRepository()
        expect(await run(repository.claimMaster('n2', 4, 'failover'))).toBe(
            false
        )

        await run(repository.upsertFromSnapshot(snapshot(4)))

        expect(await run(repository.claimMaster('n2', 4, 'failover'))).toBe(
            true
        )
        expect(await run(repository.claimMaster('n3', 4, 'failover'))).toBe(
            false
        )
        const elected = await run(repository.find())
        expect(elected).toMatchObject({
            masterNodeId: 'n2',
            masterTerm: 5,
            isMaster: true,
        })

        await run(repository.touchMasterHeartbeat())
        expect(await run(repository.find())).not.toBe(elected)
        await expect(
            run(repository.recordMasterHistory('n2', 5, 'failover', 120))
        ).resolves.toBeUndefined()
    })
})

describe('MemoryClusterNodeInventoryRepository', () => {
    it('upserts nodes, lists them, and finds by node id', async () => {
        const repository = new MemoryClusterNodeInventoryRepository()

        expect(await run(repository.list())).toEqual([])
        expect(await run(repository.findByNodeId('a'))).toBeNull()

        const stored = await run(repository.upsertFromEngine(engineNode('a')))
        expect(stored).toMatchObject({
            nodeId: 'a',
            hostname: 'host-a',
            swarmRole: 'worker',
            platformRole: 'worker',
            state: 'active',
        })
        expect(await run(repository.list())).toEqual([stored])
        expect(await run(repository.findByNodeId('a'))).toEqual(stored)
    })

    it('marks unseen stale active nodes down and leaves seen or fresh nodes alone', async () => {
        const repository = new MemoryClusterNodeInventoryRepository()
        await run(repository.upsertFromEngine(engineNode('a')))
        await run(repository.upsertFromEngine(engineNode('b')))

        expect(
            await run(
                repository.markMissingNodeDown([], '2000-01-01T00:00:00.000Z')
            )
        ).toBe(0)

        const sweepStartedAt = '2999-01-01T00:00:00.000Z'
        expect(
            await run(repository.markMissingNodeDown(['a'], sweepStartedAt))
        ).toBe(1)

        const states = Object.fromEntries(
            (await run(repository.list())).map((row) => [row.nodeId, row.state])
        )
        expect(states).toEqual({ a: 'active', b: 'down' })
        expect(
            await run(repository.markMissingNodeDown(['a'], sweepStartedAt))
        ).toBe(0)
    })

    it('bulk upserts engine summaries through toEngineNodeRow', async () => {
        const repository = new MemoryClusterNodeInventoryRepository()
        const nodes = [
            {
                ID: 'node-1',
                Spec: { Labels: {}, Availability: 'active' },
                Description: { Hostname: 'node-1' },
                Status: { State: 'ready' },
                ManagerStatus: null,
            },
            {
                ID: 'node-2',
                Spec: { Labels: {}, Availability: 'drain' },
                Description: { Hostname: 'node-2' },
                Status: { State: 'down' },
                ManagerStatus: null,
            },
        ]

        expect(await run(repository.upsertAllFromEngine(nodes as never))).toBe(
            2
        )
        expect(await run(repository.findByNodeId('node-1'))).toMatchObject({
            hostname: 'node-1',
            state: 'active',
            availability: 'active',
        })
        expect(await run(repository.findByNodeId('node-2'))).toMatchObject({
            hostname: 'node-2',
            state: 'down',
            availability: 'drain',
        })
    })

    it('deletes a node row idempotently', async () => {
        const repository = new MemoryClusterNodeInventoryRepository()
        await run(repository.upsertFromEngine(engineNode('a')))

        expect(await run(repository.deleteByNodeId('a'))).toBe(1)
        expect(await run(repository.findByNodeId('a'))).toBeNull()
        expect(await run(repository.deleteByNodeId('a'))).toBe(0)
    })
})
