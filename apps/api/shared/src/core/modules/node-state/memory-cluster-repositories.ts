import { Effect } from 'effect'

import type { ClusterSnapshot } from '@deployer/contracts-entities'
import {
    toEngineNodeRow,
    type ClusterNodeInventoryRepositoryShape,
    type ClusterNodeRepositoryShape,
    type EngineNodeRow,
} from '@deployer/node-state'
import type { ClusterNodesRow, ClusterNodeRow } from '@deployer/schema/local'

/**
 * Process-local cluster state for hosts whose LocalDatabase is disabled.
 *
 * `cluster_node` and `cluster_nodes` are a per-node cache of engine truth, not shared state; keeping
 * them in memory lets projection-only hosts boot and serve without opening SQLite. The data is lost
 * on restart and the inventory starts empty until the next NodeInventoryService/ClusterService sweep.
 */
export class MemoryClusterNodeRepository implements ClusterNodeRepositoryShape {
    private row: ClusterNodeRow | null = null

    find(): ReturnType<ClusterNodeRepositoryShape['find']> {
        return Effect.sync(() => this.row)
    }

    upsertFromSnapshot(
        snapshot: ClusterSnapshot,
        joinTokens: { worker: string; manager: string } | null = null
    ): ReturnType<ClusterNodeRepositoryShape['upsertFromSnapshot']> {
        return Effect.sync(() => {
            const now = new Date().toISOString()
            const node = snapshot.localNode
            const row: ClusterNodeRow = {
                id: 1,
                clusterId: snapshot.clusterId,
                localNodeState: snapshot.localNodeState,
                swarmRole: node.swarmRole,
                platformRole: node.platformRole,
                isMaster: node.isMaster,
                isIngress: node.isIngress,
                availability: node.availability,
                nodeCount: snapshot.nodeCount,
                managerCount: snapshot.managerCount,
                masterNodeId: snapshot.master?.nodeId ?? null,
                masterTerm: snapshot.master?.term ?? 0,
                joinTokenWorker: joinTokens?.worker ?? null,
                joinTokenManager: joinTokens?.manager ?? null,
                lastHeartbeatAt: node.lastHeartbeatAt ?? now,
                updatedAt: now,
            }
            this.row = row
            return row
        })
    }

    claimMaster(
        nodeId: string,
        expectedTerm: number,
        _reason: string
    ): ReturnType<ClusterNodeRepositoryShape['claimMaster']> {
        return Effect.sync(() => {
            const row = this.row
            if (row?.masterTerm !== expectedTerm) return false
            const now = new Date().toISOString()
            this.row = {
                ...row,
                masterNodeId: nodeId,
                masterTerm: expectedTerm + 1,
                isMaster: true,
                lastHeartbeatAt: now,
                updatedAt: now,
            }
            return true
        })
    }

    touchMasterHeartbeat(): ReturnType<
        ClusterNodeRepositoryShape['touchMasterHeartbeat']
    > {
        return Effect.sync(() => {
            const row = this.row
            if (row === null) return
            const now = new Date().toISOString()
            this.row = { ...row, lastHeartbeatAt: now, updatedAt: now }
        })
    }

    recordMasterHistory(
        _nodeId: string,
        _term: number,
        _reason: string,
        _durationMs: number | null = null
    ): ReturnType<ClusterNodeRepositoryShape['recordMasterHistory']> {
        return Effect.void
    }
}

export class MemoryClusterNodeInventoryRepository implements ClusterNodeInventoryRepositoryShape {
    private readonly rows = new Map<string, ClusterNodesRow>()

    list(): ReturnType<ClusterNodeInventoryRepositoryShape['list']> {
        return Effect.sync(() => [...this.rows.values()])
    }

    findByNodeId(
        nodeId: string
    ): ReturnType<ClusterNodeInventoryRepositoryShape['findByNodeId']> {
        return Effect.sync(() => this.rows.get(nodeId) ?? null)
    }

    upsertFromEngine(
        node: EngineNodeRow
    ): ReturnType<ClusterNodeInventoryRepositoryShape['upsertFromEngine']> {
        return Effect.sync(() => this.store(node))
    }

    markMissingNodeDown(
        nodeIdsSeen: string[],
        sweepStartedAt: string
    ): ReturnType<ClusterNodeInventoryRepositoryShape['markMissingNodeDown']> {
        return Effect.sync(() => {
            const seen = new Set(nodeIdsSeen)
            const now = new Date().toISOString()
            let changed = 0
            for (const [nodeId, row] of this.rows) {
                if (
                    row.state === 'active' &&
                    row.lastSeenAt < sweepStartedAt &&
                    !seen.has(nodeId)
                ) {
                    this.rows.set(nodeId, {
                        ...row,
                        state: 'down',
                        updatedAt: now,
                    })
                    changed += 1
                }
            }
            return changed
        })
    }

    upsertAllFromEngine(
        nodes: Parameters<
            ClusterNodeInventoryRepositoryShape['upsertAllFromEngine']
        >[0]
    ): ReturnType<ClusterNodeInventoryRepositoryShape['upsertAllFromEngine']> {
        return Effect.sync(() => {
            for (const node of nodes) this.store(toEngineNodeRow(node))
            return nodes.length
        })
    }

    deleteByNodeId(
        nodeId: string
    ): ReturnType<ClusterNodeInventoryRepositoryShape['deleteByNodeId']> {
        return Effect.sync(() => (this.rows.delete(nodeId) ? 1 : 0))
    }

    private store(node: EngineNodeRow): ClusterNodesRow {
        const now = new Date().toISOString()
        const row: ClusterNodesRow = {
            nodeId: node.nodeId,
            hostname: node.hostname,
            swarmRole: node.swarmRole,
            platformRole: node.platformRole,
            isLeader: node.isLeader,
            isIngress: node.isIngress,
            availability: node.availability,
            nanoCpus: node.nanoCpus,
            memoryBytes: node.memoryBytes,
            labels: { ...node.labels },
            state: node.state === 'ready' ? 'active' : 'down',
            lastSeenAt: now,
            updatedAt: now,
        }
        this.rows.set(node.nodeId, row)
        return row
    }
}
