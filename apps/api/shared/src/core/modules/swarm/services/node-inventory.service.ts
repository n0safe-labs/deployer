/**
 * NodeInventoryService — periodic fleet inventory sync (SW-030, docs/swarm-orchestration/P3). Every cadence it pulls
 * `docker node ls` through the SDK, upserts each node into the local `cluster_nodes` table, and marks previously-seen nodes
 * that vanished as `down` (drift).
 *
 * Best-effort: an engine/persist failure logs a warning; the platform keeps serving from the last good snapshot. Fully
 * unit-testable with mocks.
 *
 * It is also the ONE writer of `cluster_node_metrics`: after each sweep it samples the engine's own CPU/memory figures
 * for this node (`docker info` denominators, per-container stats numerators) so the fleet read and the node history have
 * a real measurement instead of the mesh link numbers the old heartbeat wrote under CPU/memory names.
 */

import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import {
    toEngineNodeRow,
    type ClusterNodeInventoryRepositoryShape,
} from '@deployer/node-state'
import type { SwarmClusterShape } from '@deployer/swarm'

import { DatabaseNotReadyReporter } from '../../database/services/db-not-ready'

import { buildNodeResourceSample } from './node-resource-sample'

import type { GlobalClusterNodesRepositoryShape } from '../repositories/global-cluster-nodes.repository'

/** Cadence of the fleet inventory sweep. */
const SYNC_INTERVAL_MS = 30_000
/** Grace before the first sweep so the engine can settle after boot. */
const START_DELAY_MS = 5_000

type SyncFailure =
    | Effect.Error<ReturnType<SwarmClusterShape['getLocalClusterSnapshot']>>
    | Effect.Error<
          ReturnType<ClusterNodeInventoryRepositoryShape['upsertFromEngine']>
      >

export type NodeInventoryServiceShape = ServiceLifecycleShape<DockerEngine> & {
    /**
     * One sync pass: engine nodes → upsert each → mark vanished as down. Resolves the number of nodes persisted (0 outside an
     * active swarm). Public for tests.
     */
    readonly syncOnce: () => Effect.Effect<number, SyncFailure, DockerEngine>
    /**
     * One-shot worker task: run a sync pass (failure logged, never raised) and then sample this
     * node's resources. Resolves the number of nodes persisted (0 when the sync failed).
     */
    readonly tick: () => Effect.Effect<number, never, DockerEngine>
}

export class NodeInventoryService extends Context.Service<
    NodeInventoryService,
    NodeInventoryServiceShape
>()('shared/NodeInventoryService') {
    /**
     * Collaborators are constructor arguments: every member of the shape has an
     * empty requirement channel (a lifecycle member cannot yield a tag).
     * `timing` stays overridable for a spec.
     */
    static readonly live = class NodeInventoryServiceImpl implements NodeInventoryServiceShape {
        private readonly dbNotReady = new DatabaseNotReadyReporter()
        private readonly intervalMs: number
        private readonly startDelayMs: number

        constructor(
            private readonly cluster: Pick<
                SwarmClusterShape,
                'getLocalClusterSnapshot' | 'listSwarmNodes'
            >,
            private readonly inventory: Pick<
                ClusterNodeInventoryRepositoryShape,
                'upsertFromEngine' | 'markMissingNodeDown'
            >,
            private readonly globalClusterNodes: GlobalClusterNodesRepositoryShape,
            timing?: {
                readonly intervalMs: number
                readonly startDelayMs: number
            }
        ) {
            this.intervalMs = timing?.intervalMs ?? SYNC_INTERVAL_MS
            this.startDelayMs = timing?.startDelayMs ?? START_DELAY_MS
        }

        /** The shared enrollment is best-effort: a database that is not up yet is reported once, then quietly retried. */
        private enroll(options?: {
            swarmNodeId?: string
        }): Effect.Effect<void> {
            const { dbNotReady, globalClusterNodes } = this
            return globalClusterNodes.enrollLocalNode(options).pipe(
                Effect.asVoid,
                Effect.catch((failure) =>
                    dbNotReady.reportEffect(
                        'Global node enrollment failed',
                        failure.message,
                        failure.cause ?? failure
                    )
                )
            )
        }

        syncOnce(): Effect.Effect<number, SyncFailure, DockerEngine> {
            const { cluster, inventory } = this
            return Effect.gen({ self: this }, function* () {
                // Cluster gate: nothing to inventory outside an active swarm.
                const snapshot = yield* cluster.getLocalClusterSnapshot()
                if (snapshot.localNodeState !== 'active') return 0
                // A worker cannot list the swarm's nodes (manager-only API); retrying it every sweep
                // only produced a permanent warning. It still enrolls itself and keeps its own row.
                if (!snapshot.controlAvailable) {
                    yield* this.enroll({
                        swarmNodeId: snapshot.localNode.nodeId,
                    })
                    return 0
                }

                // The sweep's start bounds what may be marked down: a node another sweep touched
                // after this instant is newer than this observation, so it is not "missing".
                const sweepStartedAt = new Date().toISOString()
                const nodes = yield* cluster.listSwarmNodes()
                for (const node of nodes) {
                    yield* inventory.upsertFromEngine(toEngineNodeRow(node))
                }
                const markedDown = yield* inventory.markMissingNodeDown(
                    nodes.map((node) => node.ID),
                    sweepStartedAt
                )
                yield* Effect.logDebug(
                    `Fleet inventory synced: ${String(nodes.length)} nodes, ${String(markedDown)} marked down`
                )

                // Keep the shared cluster_nodes enrollment fresh (heartbeat) on every sweep. Pass the Swarm node ID so the
                // fleet API can return it for navigation.
                yield* this.enroll({ swarmNodeId: snapshot.localNode.nodeId })
                return nodes.length
            })
        }

        /**
         * One resource sample for THIS node, written to `cluster_node_metrics`.
         *
         * The only writer of that table: the single sample path is the engine's
         * own figures — `docker info` for the denominators, each running
         * container's stats for the numerator. Best-effort: the inventory sweep
         * must keep syncing even when the engine cannot answer, and a node with
         * no totals writes nothing (no invented 0 %).
         */
        private sampleOnce(): Effect.Effect<void, never, DockerEngine> {
            const { globalClusterNodes } = this
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                const info = yield* engine.info()
                const running = yield* engine.containers.list({
                    filters: { status: ['running'] },
                })

                let cpuPercent = 0
                let memoryBytes = 0
                for (const container of running) {
                    // `health` is where the engine's CPU-delta arithmetic lives;
                    // sampling it here keeps one formula, and a container that
                    // answers no stats contributes nothing rather than a zero.
                    const health = yield* engine.containers.health(container.Id)
                    cpuPercent += health.resources.cpuUsage ?? 0
                    memoryBytes += health.resources.memoryUsage ?? 0
                }

                const sample = buildNodeResourceSample(
                    {
                        cpuCount:
                            typeof info.NCPU === 'number' ? info.NCPU : null,
                        memoryBytes:
                            typeof info.MemTotal === 'number'
                                ? info.MemTotal
                                : null,
                    },
                    {
                        cpuPercent,
                        memoryBytes,
                        containers: running.length,
                    }
                )
                if (sample === null) {
                    yield* Effect.logDebug(
                        'Node resource sample skipped: the engine reported no CPU/memory totals'
                    )
                    return
                }

                yield* globalClusterNodes
                    .recordLocalNodeSample({
                        ...sample,
                        reportedAt: new Date(),
                    })
                    .pipe(
                        Effect.catch((failure) =>
                            Effect.logDebug(
                                `Node resource sample not persisted: ${failure.message}`
                            )
                        )
                    )
            }).pipe(
                Effect.catch((failure) =>
                    Effect.logDebug(
                        `Node resource sampling failed: ${failure instanceof Error ? failure.message : String(failure)}`
                    )
                )
            )
        }

        // Enroll the LOCAL platform node into the shared cluster_nodes table IMMEDIATELY (not after the first sweep) so mesh
        // resource-ownership inserts (FK → cluster_nodes.node_id) never fail at registration. Not awaited: the database may
        // not be up yet.
        onModuleInit(): Effect.Effect<void> {
            return Effect.forkDetach(this.enroll()).pipe(Effect.asVoid)
        }

        /** One-shot worker tick: sync (best effort) then sample, never failing its caller. */
        tick(): Effect.Effect<number, never, DockerEngine> {
            return Effect.gen({ self: this }, function* () {
                const count = yield* this.syncOnce().pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Fleet inventory sync failed: ${error instanceof Error ? error.message : String(error)}`
                        ).pipe(Effect.as(0))
                    )
                )
                yield* this.sampleOnce()
                return count
            })
        }

        run(): Effect.Effect<never, never, DockerEngine> {
            const { intervalMs, startDelayMs } = this
            return Effect.gen({ self: this }, function* () {
                yield* Effect.sleep(startDelayMs)
                for (;;) {
                    yield* this.syncOnce().pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Fleet inventory sync failed: ${error instanceof Error ? error.message : String(error)}`
                            )
                        )
                    )
                    yield* this.sampleOnce()
                    yield* Effect.sleep(intervalMs)
                }
            })
        }
    }
}
