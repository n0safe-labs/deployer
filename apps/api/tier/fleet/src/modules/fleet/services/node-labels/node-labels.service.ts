import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type {
    FleetNodeLabelPatchEntry,
    FleetNodeLabels,
} from '@deployer/fleet-contracts'

import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUpstreamFailed,
} from '../../../../core/fleet.errors'
import { SwarmClusterPort } from '../../../cluster/cluster.ports'
import type {
    FleetDatabasePort,
    FleetRepositoryShape,
} from '../../repositories/fleet.repository'
import { applyNodeLabelPatch, nodeLabelPatchProblem } from './node-label-policy'

/**
 * NodeLabelsService — `nodes.setNodeLabels`: edit one node's engine labels.
 *
 * Order is the contract. The registry row is resolved first (a node with no
 * swarm id cannot be labelled on the engine, so it conflicts before any
 * engine call); the engine node is then inspected and the patch validated
 * against ITS labels; the engine is written with the inspected version; and
 * the answer is re-read from the engine — never derived from the requested
 * values, which the engine may not have applied verbatim. Only then is the
 * read-back persisted to the registry copy, and a registry failure there is
 * logged, not returned, because the engine write has already happened and
 * the engine remains the scheduling truth.
 */

/** The client-facing message an engine failure carries, when it has one. */
const engineMessage = (error: unknown): string => {
    if (error instanceof Error) {
        const publicMessage = (error as Error & { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            return String((publicMessage as () => string).call(error))
        }
        return error.message
    }
    return String(error)
}

/** The shape the controller yields: registry reads/writes plus the swarm port and the engine. */
export type NodeLabelsServiceShape = {
    readonly setNodeLabels: (input: {
        nodeId: string
        labels: readonly FleetNodeLabelPatchEntry[]
    }) => Effect.Effect<
        FleetNodeLabels,
        | FleetNotFound
        | FleetConflict
        | FleetInvalid
        | FleetUpstreamFailed,
        FleetDatabasePort | SwarmClusterPort | DockerEngine
    >
}

/** The repository surface this service needs; the module binds the full fleet repository. */
export type NodeLabelsRepositoryShape = Pick<
    FleetRepositoryShape,
    'findServerByAnyId' | 'updateNodeLabels'
>

export class NodeLabelsServiceImpl {
    constructor(private readonly repository: NodeLabelsRepositoryShape) {}

    setNodeLabels(input: {
        nodeId: string
        labels: readonly FleetNodeLabelPatchEntry[]
    }) {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.repository
                .findServerByAnyId(input.nodeId)
                .pipe(
                    Effect.catch((error: unknown) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: `Reading the fleet node ${input.nodeId} failed: ${engineMessage(error)}`,
                            })
                        )
                    )
                )
            if (row === null) {
                return yield* new FleetNotFound({
                    reason: `Node "${input.nodeId}" was not found in the fleet registry.`,
                })
            }
            if (row.swarmNodeId === null) {
                return yield* new FleetConflict({
                    reason: 'This node has no engine record, so its labels cannot be scheduled on; enroll it in the swarm first.',
                })
            }
            const swarmNodeId = row.swarmNodeId

            const cluster = yield* SwarmClusterPort
            const engine = yield* DockerEngine
            const before = yield* cluster.inspectSwarmNode(swarmNodeId).pipe(
                Effect.catch((error: unknown) =>
                    Effect.fail(
                        new FleetUpstreamFailed({
                            reason: `The engine could not read node "${swarmNodeId}": ${engineMessage(error)}`,
                        })
                    )
                )
            )

            const problem = nodeLabelPatchProblem(
                input.labels,
                before.Spec.Labels
            )
            if (problem !== null) {
                return yield* problem.kind === 'conflict'
                    ? new FleetConflict({ reason: problem.reason })
                    : new FleetInvalid({ reason: problem.reason })
            }

            const next = applyNodeLabelPatch(before.Spec.Labels, input.labels)
            yield* cluster
                .updateSwarmNodeLabels(swarmNodeId, before.Version.Index, next)
                .pipe(
                    Effect.provideService(DockerEngine, engine),
                    Effect.catch((error: unknown) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: `The engine refused the label update for node "${swarmNodeId}": ${engineMessage(error)}`,
                            })
                        )
                    )
                )

            // Answer from the ENGINE's labels after the write, never from
            // the requested values: a read-back is the only proof the write
            // landed as asked.
            const node = yield* cluster.inspectSwarmNode(swarmNodeId).pipe(
                Effect.catch((error: unknown) =>
                    Effect.fail(
                        new FleetUpstreamFailed({
                            reason: `The engine accepted the label update for node "${swarmNodeId}" but the node could not be re-read: ${engineMessage(error)}`,
                        })
                    )
                )
            )

            yield* this.repository
                .updateNodeLabels(row.nodeId, node.Spec.Labels)
                .pipe(
                    Effect.catch((error: unknown) =>
                        Effect.logWarning(
                            `Node label registry write failed for node "${row.nodeId}" after the engine accepted the labels: ${engineMessage(error)}`
                        )
                    )
                )

            return {
                nodeId: row.nodeId,
                swarmNodeId: row.swarmNodeId,
                labels: node.Spec.Labels,
                source: 'engine' as const,
                updatedAt: new Date().toISOString(),
            }
        })
    }
}

/**
 * The label-edit use case over the fleet registry and the engine port. The
 * repository is a constructor argument (the narrow shape above); the swarm
 * port and the engine are yielded per call, exactly as `ClusterService`
 * yields its ports, so the module context supplies them.
 */
export class NodeLabelsService extends Context.Service<
    NodeLabelsService,
    NodeLabelsServiceShape
>()('fleet/NodeLabelsService') {
    static readonly live = NodeLabelsServiceImpl
}
