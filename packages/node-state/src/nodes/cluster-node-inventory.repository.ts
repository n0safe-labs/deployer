import { and, eq, lt, notInArray } from 'drizzle-orm'
import { Context, Effect, Layer } from 'effect'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import { clusterNodes, type ClusterNodesRow } from '@deployer/nest-schema/local'

import { isMissingTable, LocalDatabaseError } from '../database/errors'
import {
    LocalDatabase,
    type LocalDatabaseShape,
} from '../database/local-database'

import { toEngineNodeRow, type EngineNodeRow } from './engine-node-row'

export type ClusterNodeInventoryRepositoryShape = {
    /** The persisted inventory; empty before the table exists. */
    readonly list: () => Effect.Effect<ClusterNodesRow[], LocalDatabaseError>
    readonly findByNodeId: (
        nodeId: string
    ) => Effect.Effect<ClusterNodesRow | null, LocalDatabaseError>
    /** Upserts one node from engine truth and returns the stored row. */
    readonly upsertFromEngine: (
        node: EngineNodeRow
    ) => Effect.Effect<ClusterNodesRow, LocalDatabaseError>
    /** Marks every node not in `nodeIdsSeen` as `down`; the number changed. */
    readonly markMissingNodeDown: (
        nodeIdsSeen: string[],
        sweepStartedAt: string
    ) => Effect.Effect<number, LocalDatabaseError>
    /** Bulk upsert from engine node summaries; the number written. */
    readonly upsertAllFromEngine: (
        nodes: DockerodeNodeSummary[]
    ) => Effect.Effect<number, LocalDatabaseError>
    /** Drop a node's row (a node removed from the swarm is gone, not `down`). */
    readonly deleteByNodeId: (
        nodeId: string
    ) => Effect.Effect<number, LocalDatabaseError>
}

/**
 * The local cache of `docker node ls`: one row per Swarm node, upserted from engine output. Cross-node
 * reads for the UI and ops use this stable snapshot; only the node inventory sweep polls the engine.
 */
class ClusterNodeInventoryRepositoryImpl implements ClusterNodeInventoryRepositoryShape {
    constructor(private readonly database: LocalDatabaseShape) {}

    list(): ReturnType<ClusterNodeInventoryRepositoryShape['list']> {
        return this.database
            .use('read cluster_nodes', (db) =>
                db.select().from(clusterNodes).all()
            )
            .pipe(
                Effect.catch((error: LocalDatabaseError) =>
                    // The `reason` is whatever the engine said; drizzle 1.0 wraps it, so the
                    // check is on the text rather than on the error class.
                    isMissingTable(new Error(error.reason), 'cluster_nodes')
                        ? Effect.succeed([])
                        : Effect.fail(error)
                )
            )
    }

    findByNodeId(
        nodeId: string
    ): ReturnType<ClusterNodeInventoryRepositoryShape['findByNodeId']> {
        return this.list().pipe(
            Effect.map(
                (rows) => rows.find((row) => row.nodeId === nodeId) ?? null
            )
        )
    }

    upsertFromEngine(
        node: EngineNodeRow
    ): ReturnType<ClusterNodeInventoryRepositoryShape['upsertFromEngine']> {
        return Effect.gen({ self: this }, function* () {
            const now = new Date().toISOString()
            const values = {
                hostname: node.hostname,
                swarmRole: node.swarmRole,
                platformRole: node.platformRole,
                isLeader: node.isLeader,
                isIngress: node.isIngress,
                availability: node.availability,
                nanoCpus: node.nanoCpus,
                memoryBytes: node.memoryBytes,
                labels: node.labels,
                state:
                    node.state === 'ready'
                        ? ('active' as const)
                        : ('down' as const),
                lastSeenAt: now,
                updatedAt: now,
            }
            yield* this.database.use('write cluster_nodes', (db) => {
                db.insert(clusterNodes)
                    .values({ nodeId: node.nodeId, ...values })
                    .onConflictDoUpdate({
                        target: clusterNodes.nodeId,
                        set: values,
                    })
                    .run()
            })
            const stored = yield* this.findByNodeId(node.nodeId)
            return yield* stored === null
                ? Effect.fail(
                      new LocalDatabaseError({
                          operation: 'write cluster_nodes',
                          reason: 'upsert succeeded but row was not found',
                      })
                  )
                : Effect.succeed(stored)
        })
    }

    /**
     * One conditional statement, not "list, then update each unseen row".
     *
     * The read-then-write version clobbered a concurrent sweep: it decided from a list it had
     * read earlier, so a node another sweep had just re-observed as `active` was written back to
     * `down` — a false `node.down` for the notification subscriber. The guards now live in the
     * WHERE: only a row that is still outside this sweep's set, still `active`, and last seen
     * BEFORE this sweep started can be marked down. A node touched by a later sweep has
     * `lastSeenAt >= sweepStartedAt` and is left alone.
     */
    markMissingNodeDown(
        nodeIdsSeen: string[],
        sweepStartedAt: string
    ): ReturnType<ClusterNodeInventoryRepositoryShape['markMissingNodeDown']> {
        return this.database.use('mark nodes down', (db) => {
            const conditions = [
                eq(clusterNodes.state, 'active'),
                lt(clusterNodes.lastSeenAt, sweepStartedAt),
            ]
            if (nodeIdsSeen.length > 0) {
                conditions.push(notInArray(clusterNodes.nodeId, nodeIdsSeen))
            }
            return db
                .update(clusterNodes)
                .set({ state: 'down', updatedAt: new Date().toISOString() })
                .where(and(...conditions))
                .run().changes
        })
    }

    upsertAllFromEngine(
        nodes: DockerodeNodeSummary[]
    ): ReturnType<ClusterNodeInventoryRepositoryShape['upsertAllFromEngine']> {
        return Effect.gen({ self: this }, function* () {
            for (const node of nodes)
                yield* this.upsertFromEngine(toEngineNodeRow(node))
            return nodes.length
        })
    }

    deleteByNodeId(
        nodeId: string
    ): ReturnType<ClusterNodeInventoryRepositoryShape['deleteByNodeId']> {
        return this.database
            .use(
                'delete node row',
                (db) =>
                    db
                        .delete(clusterNodes)
                        .where(eq(clusterNodes.nodeId, nodeId))
                        .run().changes
            )
            .pipe(
                Effect.catch((error: LocalDatabaseError) =>
                    isMissingTable(new Error(error.reason), 'cluster_nodes')
                        ? Effect.succeed(0)
                        : Effect.fail(error)
                )
            )
    }
}

export class ClusterNodeInventoryRepository extends Context.Service<
    ClusterNodeInventoryRepository,
    ClusterNodeInventoryRepositoryShape
>()('node-state/ClusterNodeInventoryRepository') {
    static readonly live = ClusterNodeInventoryRepositoryImpl

    static readonly layer: Layer.Layer<
        ClusterNodeInventoryRepository,
        never,
        LocalDatabase
    > = Layer.effect(
        ClusterNodeInventoryRepository,
        Effect.map(
            LocalDatabase,
            (database) => new ClusterNodeInventoryRepository.live(database)
        )
    )
}
