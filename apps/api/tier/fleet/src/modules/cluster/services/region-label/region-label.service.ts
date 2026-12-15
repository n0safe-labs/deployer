import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import { SWARM_NODE_LABEL_REGION } from '@deployer/node-state'
import { describeFailure } from '@deployer/shared/core/utils/effects'

import {
    CloudServersStore,
    type CloudServersStoreShape,
} from '../../../cloud/repositories/cloud-servers.repository'
import { SwarmClusterPort } from '../../cluster.ports'

import {
    planRegionLabels,
    type RegionLabelConflict,
    type RegionLabelPatch,
    type RegionLabelPlan,
} from './region-label.policy'

/**
 * Writes cloud-server regions onto the swarm nodes that host them.
 *
 * `plan()` is a pure read of the cloud row set and the engine's node list.
 * `apply()` re-inspects each planned node before writing, because the label may
 * have changed since the plan (an operator edit is authoritative). It merges the
 * region into the node's existing labels; `updateSwarmNodeLabels` replaces the
 * whole map, so sending only the region would erase the platform role and any
 * placement label the operator set.
 */
export type RegionLabelApplyResult = {
    readonly planned: RegionLabelPlan
    readonly applied: readonly RegionLabelPatch[]
    /** Conflicts discovered at apply time (the plan's conflicts are included in `planned`). */
    readonly conflicts: readonly RegionLabelConflict[]
    readonly failed: readonly {
        readonly nodeId: string
        readonly reason: string
    }[]
}

/** The store's methods yield the fleet DB handle; that requirement is part of the service. */
type RegionLabelRequirements =
    | CloudServersStore
    | RequirementsOf<CloudServersStoreShape>
    | SwarmClusterPort
    | DockerEngine

export type RegionLabelServiceShape = {
    readonly plan: () => Effect.Effect<
        RegionLabelPlan,
        unknown,
        RegionLabelRequirements
    >
    readonly apply: () => Effect.Effect<
        RegionLabelApplyResult,
        unknown,
        RegionLabelRequirements
    >
}

function mergeRegion(
    node: DockerodeNodeSummary,
    region: string
): Record<string, string> {
    return {
        ...node.Spec.Labels,
        [SWARM_NODE_LABEL_REGION]: region,
    }
}

export class RegionLabelService extends Context.Service<
    RegionLabelService,
    RegionLabelServiceShape
>()('fleet/RegionLabelService') {
    static readonly live = class RegionLabelServiceImpl implements RegionLabelServiceShape {
        plan(): ReturnType<RegionLabelServiceShape['plan']> {
            return Effect.gen(function* () {
                const servers = yield* CloudServersStore
                const cluster = yield* SwarmClusterPort
                const [rows, nodes] = yield* Effect.all([
                    servers.list(),
                    cluster.listSwarmNodes(),
                ])
                return planRegionLabels({ nodes, servers: rows })
            })
        }

        apply(): ReturnType<RegionLabelServiceShape['apply']> {
            return Effect.gen({ self: this }, function* () {
                const planned = yield* this.plan()
                const cluster = yield* SwarmClusterPort
                const applied: RegionLabelPatch[] = []
                const conflicts: RegionLabelConflict[] = []
                const failed: { nodeId: string; reason: string }[] = []

                for (const patch of planned.patches) {
                    yield* Effect.gen(function* () {
                        const node = yield* cluster.inspectSwarmNode(
                            patch.nodeId
                        )
                        const currentRegion = (
                            node.Spec.Labels[SWARM_NODE_LABEL_REGION] ?? ''
                        ).trim()
                        if (
                            currentRegion !== '' &&
                            currentRegion !== patch.region
                        ) {
                            conflicts.push({
                                serverId: null,
                                nodeId: patch.nodeId,
                                region: patch.region,
                                currentRegion,
                                reason: `Node ${
                                    node.Description.Hostname.length > 0
                                        ? node.Description.Hostname
                                        : patch.nodeId
                                } now has region '${currentRegion}'; it was left untouched.`,
                            })
                            return
                        }
                        yield* cluster.updateSwarmNodeLabels(
                            patch.nodeId,
                            node.Version.Index,
                            mergeRegion(node, patch.region)
                        )
                        applied.push(patch)
                    }).pipe(
                        Effect.catch((error: unknown) =>
                            Effect.sync(() => {
                                failed.push({
                                    nodeId: patch.nodeId,
                                    reason: describeFailure(error),
                                })
                            })
                        )
                    )
                }

                return { planned, applied, conflicts, failed }
            })
        }
    }
}
