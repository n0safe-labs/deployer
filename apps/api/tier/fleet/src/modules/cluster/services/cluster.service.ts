/**
 * ClusterService — platform-facing facade over the Swarm cluster (SW-003).
 * Implements the data needs of the `cluster` ORPC contract using the
 * swarm core services (bootstrap/snapshot, election, inventory, placement).
 */

import { Context, Effect, Schedule, Stream } from 'effect'

import type {
    ClusterPlatformRole,
    ClusterSnapshot,
    ClusterNode,
    DockerodeNodeSummary,
    SwarmNodeResources,
    SwarmServiceRuntime,
    SwarmTaskRuntime,
    SwarmConfigView,
    SwarmParticipationInput,
} from '@deployer/contracts-entities'
import { DockerEngine, resolveSwarmNodeRole } from '@deployer/docker'
import { runPromiseUnwrapped, runSyncUnwrapped } from '@n0safe-labs/effect-core'
import {
    type ClusterImagePruneResult,
    type ClusterNodeAvailability,
    type ClusterNodeLabelsPatch,
    type ClusterNodeRemoveResult,
    type ClusterNodeRole,
    type ClusterLeaveSwarmResult,
    type ClusterMasterView,
    type ClusterServiceRemoveResult,
    type ClusterServiceRollbackResult,
    type ClusterServiceScaleResult,
} from '@deployer/fleet-contracts'
import { clusterNodeInventoryRowSchema } from '@deployer/fleet-contracts'
import type { ClusterNodesRow } from '@deployer/nest-schema/local'
import {
    ingressFromLabels,
    platformRoleFromLabels,
    withIngress,
    withPlatformRole,
} from '@deployer/node-state'
import {
    checkNodeOperationQuorum,
    DEFAULT_SWARM_ELECTION,
    SwarmCluster,
    SwarmInvalid,
    type SwarmParticipationPorts,
} from '@deployer/swarm'

import { attempt, attemptSync } from '../../../core/effects'
import {
    ClusterNodeRepoPort,
    NodeInventoryPort,
    SwarmClusterPort,
    SwarmFleetPort,
    SwarmParticipationPort,
} from '../cluster.ports'

type NodeInventoryRow = ReturnType<typeof clusterNodeInventoryRowSchema.parse>

/**
 * How often the node-resources stream re-reads the engine.
 *
 * The interval belongs to the schedule now, not to a `setInterval`: a subscriber's fiber owns it, so it
 * stops when that fiber interrupts instead of needing the Observable's teardown to remember it.
 */
const NODE_RESOURCES_POLL = '10 seconds'

/**
 * Apply a label PATCH to the labels the engine already carries: a value writes,
 * `null` removes, an omitted key is untouched. Separate from `withPlatformRole`
 * / `withIngress` because those own the reserved keys; this one is the operator's
 * free-form placement labels (`zone=eu`, `gpu=true`).
 */
const applyLabelPatch = (
    labels: Record<string, string>,
    patch: Record<string, string | null>
): Record<string, string> => {
    const next = { ...labels }
    for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete next[key]
        else next[key] = value
    }
    return next
}

/**

/**
 * Every call goes to a swarm service or a node repository, so a use case fails with whatever that
 * collaborator refused with (left as thrown; the `.effect()` boundary lets it through for the host to translate).
 *
 * Each member names the ports it yields; there is no combined record.
 */
/**
 * What a swarm operation needs beyond its port.
 *
 * The ports expose the packages' own shapes, and those shapes resolve the engine and their siblings
 * PER CALL, so their `R` is inherited by whoever calls them. Propagating it is the point: `Effect` is
 * contravariant in `R`, so a facade that hid these would be claiming its body needs nothing while the
 * body needs four services. They all live in this module's context (`CoreDockerModule` is imported,
 * `SwarmCoreModule` exports the config, the repositories are global), which is why nothing has to be
 * provided by hand — the runtime already has them.
 */
export type SwarmPortNeeds =
    DockerEngine | SwarmCluster | SwarmParticipationPorts

export type ClusterServiceShape = {
    /** Swarm participation read-model (mode/policy/engine state). */
    readonly getSwarmConfig: () => Effect.Effect<
        SwarmConfigView,
        unknown,
        SwarmParticipationPort | SwarmPortNeeds
    >
    /** Persist + converge the participation config; returns the fresh view. */
    readonly setSwarmConfig: (
        input: SwarmParticipationInput
    ) => Effect.Effect<
        SwarmConfigView,
        unknown,
        SwarmParticipationPort | SwarmPortNeeds
    >
    /** Local engine's current Swarm snapshot (typed). */
    readonly getSnapshot: () => Effect.Effect<
        ClusterSnapshot,
        unknown,
        SwarmClusterPort | SwarmPortNeeds
    >
    /** Observable stream of node resources at 10s intervals. */
    /**
     * The node's engine view, re-read on a schedule.
     *
     * Returns a `Stream`, not an `Observable`: the procedure boundary converts a returned Stream into
     * whatever the contract declares, so a service never writes the bridge and never captures the
     * context for it.
     */
    readonly nodeResourcesStream: (
        nodeId: string
    ) => Effect.Effect<
        Stream.Stream<SwarmNodeResources, unknown, SwarmPortNeeds>,
        never,
        SwarmFleetPort | SwarmPortNeeds
    >
    /**
     * Fleet inventory from the persisted `cluster_nodes` table (fast, no live engine call). Falls
     * back to a live sweep when the table is empty.
     */
    readonly listNodes: (
        includeDown: boolean
    ) => Effect.Effect<
        NodeInventoryRow[],
        unknown,
        NodeInventoryPort | SwarmClusterPort | SwarmPortNeeds
    >
    /**
     * Current controlling-master view (elected node + term + heartbeat state).
     *
     * This is the PLATFORM master (the mesh election result persisted by `SwarmLeadership`),
     * not the Raft leader reported in the engine snapshot. The staleness window uses the same
     * protocol defaults as the election watchdog, so the view cannot disagree with the elector.
     */
    readonly getMaster: () => Effect.Effect<
        ClusterMasterView,
        unknown,
        ClusterNodeRepoPort
    >
    /**
     * Update a node's platform role / ingress labels via the SDK (node.update Spec.Labels — SW-031)
     * and persist to the local inventory. The LABELS are the durable record: the local inventory is
     * a cache the periodic sweep rebuilds from `docker node ls`, so the role must be written onto the
     * node, or it is erased on the next sweep.
     */
    readonly updateNodeLabels: (
        nodeId: string,
        input: {
            platformRole?: ClusterPlatformRole
            ingress?: boolean
            labels?: ClusterNodeLabelsPatch
        }
    ) => Effect.Effect<
        ClusterNode,
        unknown,
        SwarmClusterPort | NodeInventoryPort | SwarmPortNeeds
    >
    /** Sets a node's engine scheduling availability (`active`/`pause`/`drain`). */
    readonly setNodeAvailability: (
        nodeId: string,
        availability: ClusterNodeAvailability
    ) => Effect.Effect<
        ClusterNode,
        unknown,
        SwarmClusterPort | NodeInventoryPort | SwarmPortNeeds
    >
    /** Promotes/demotes a node, refusing a demotion that breaks the manager quorum. */
    readonly setNodeRole: (
        nodeId: string,
        role: ClusterNodeRole
    ) => Effect.Effect<
        ClusterNode,
        unknown,
        SwarmClusterPort | NodeInventoryPort | SwarmPortNeeds
    >
    /** Ordered removal: drain, demote when a manager, then `node rm`. Absent node = removed. */
    readonly removeNode: (
        nodeId: string,
        force: boolean
    ) => Effect.Effect<
        ClusterNodeRemoveResult,
        unknown,
        SwarmClusterPort | NodeInventoryPort | SwarmPortNeeds
    >
    /** Makes this engine leave the swarm. */
    readonly leaveSwarm: (
        force: boolean
    ) => Effect.Effect<
        ClusterLeaveSwarmResult,
        unknown,
        SwarmClusterPort | SwarmPortNeeds
    >
    /** Scale a swarm service. */
    readonly scaleService: (
        serviceId: string,
        replicas: number
    ) => Effect.Effect<
        ClusterServiceScaleResult,
        unknown,
        SwarmClusterPort | SwarmPortNeeds
    >
    /** Remove a swarm service. */
    readonly removeService: (
        serviceId: string
    ) => Effect.Effect<
        ClusterServiceRemoveResult,
        unknown,
        SwarmClusterPort | SwarmPortNeeds
    >
    /** Re-apply a service's previous good spec. */
    readonly rollbackService: (
        serviceId: string
    ) => Effect.Effect<
        ClusterServiceRollbackResult,
        unknown,
        SwarmClusterPort | SwarmPortNeeds
    >
    /** Prune unused images on this engine and report what was freed. */
    readonly pruneImages: (
        all: boolean
    ) => Effect.Effect<ClusterImagePruneResult, unknown, SwarmPortNeeds>
    /** Mesh-wide swarm services with mode + desired/running task counts. */
    readonly listServices: () => Effect.Effect<
        SwarmServiceRuntime[],
        unknown,
        SwarmFleetPort | SwarmPortNeeds
    >
    /** Swarm tasks filtered by service and/or node. */
    readonly listTasks: (filter: {
        serviceId?: string
        nodeId?: string
    }) => Effect.Effect<
        SwarmTaskRuntime[],
        unknown,
        SwarmFleetPort | SwarmPortNeeds
    >
    /** Per-node aggregation (swarm services/tasks + local engine artifacts). */
    readonly getNodeResources: (
        nodeId: string
    ) => Effect.Effect<
        SwarmNodeResources,
        unknown,
        SwarmFleetPort | SwarmPortNeeds
    >
}

/** The inventory rows the local cache answers with. */
type InventoryRows = ClusterNodesRow[]

/** Tag and implementation together: the tag is the contract, `Live` the one implementation. */
export class ClusterService extends Context.Service<
    ClusterService,
    ClusterServiceShape
>()('fleet/ClusterService') {
    /** Every port is yielded when a method runs, so this is a class the module provides with `useClass`. */
    static readonly live = class ClusterServiceImpl implements ClusterServiceShape {
        getSwarmConfig(): ReturnType<ClusterServiceShape['getSwarmConfig']> {
            return Effect.gen(function* () {
                const participation = yield* SwarmParticipationPort
                return yield* participation.view()
            })
        }

        setSwarmConfig(
            input: SwarmParticipationInput
        ): ReturnType<ClusterServiceShape['setSwarmConfig']> {
            return Effect.gen(function* () {
                const participation = yield* SwarmParticipationPort
                return yield* participation.applyConfig(input)
            })
        }

        getSnapshot(): ReturnType<ClusterServiceShape['getSnapshot']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                return yield* cluster.getLocalClusterSnapshot()
            })
        }

        nodeResourcesStream(
            nodeId: string
        ): ReturnType<ClusterServiceShape['nodeResourcesStream']> {
            return Effect.gen(function* () {
                const fleet = yield* SwarmFleetPort

                // One fiber per subscriber, scheduled by Effect instead of `setInterval`: the cadence
                // stops when the fiber interrupts, and no context has to be re-supplied per poll.
                //
                // Returned as a Stream, not converted here: the procedure boundary turns a returned
                // Stream into whatever the contract declares, so no service writes that conversion.
                return Stream.fromEffectSchedule(
                    fleet.getNodeResources(nodeId),
                    Schedule.spaced(NODE_RESOURCES_POLL)
                )
            })
        }

        /** The persisted inventory, filtered to active nodes unless `includeDown` asks for all. */
        private inventoryRows(
            includeDown: boolean
        ): Effect.Effect<InventoryRows, unknown, NodeInventoryPort> {
            return Effect.gen(function* () {
                const inventory = yield* NodeInventoryPort
                const rows = runSyncUnwrapped(inventory.list())
                return includeDown
                    ? rows
                    : rows.filter((row) => row.state === 'active')
            })
        }

        listNodes(
            includeDown: boolean
        ): ReturnType<ClusterServiceShape['listNodes']> {
            return Effect.gen({ self: this }, function* () {
                let rows = yield* this.inventoryRows(includeDown)

                if (rows.length === 0) {
                    // Fallback: live engine sweep for fresh installs before the first inventory timer ticks.
                    const inventory = yield* NodeInventoryPort
                    const cluster = yield* SwarmClusterPort
                    const context = yield* Effect.context<SwarmPortNeeds>()
                    yield* attempt(async () => {
                        runSyncUnwrapped(
                            inventory.upsertAllFromEngine(
                                await runPromiseUnwrapped(
                                    cluster
                                        .listSwarmNodes()
                                        .pipe(Effect.provideContext(context))
                                )
                            )
                        )
                    }).pipe(
                        Effect.catch((error: unknown) =>
                            Effect.logWarning(
                                `Fleet inventory fallback sweep failed: ${error instanceof Error ? error.message : String(error)}`
                            )
                        )
                    )
                    rows = yield* this.inventoryRows(includeDown)
                }

                return yield* attemptSync(() =>
                    rows.map((row) =>
                        clusterNodeInventoryRowSchema.parse({
                            nodeId: row.nodeId,
                            hostname: row.hostname,
                            swarmRole: row.swarmRole,
                            platformRole: row.platformRole,
                            isMaster: row.isLeader,
                            isIngress: row.isIngress,
                            availability: row.availability,
                            capacity: {
                                nanoCpus: row.nanoCpus,
                                memoryBytes: row.memoryBytes,
                            },
                            labels: row.labels,
                            lastHeartbeatAt: row.lastSeenAt,
                            isLeader: row.isLeader,
                            state: row.state,
                            lastSeenAt: row.lastSeenAt,
                        })
                    )
                )
            })
        }

        getMaster(): ReturnType<ClusterServiceShape['getMaster']> {
            return Effect.gen(function* () {
                const clusterNode = yield* ClusterNodeRepoPort
                return yield* attemptSync(() => {
                    const row = runSyncUnwrapped(clusterNode.find())
                    if (!row?.masterNodeId) {
                        return null
                    }
                    const heartbeatAt = row.lastHeartbeatAt
                        ? Date.parse(row.lastHeartbeatAt)
                        : 0
                    const ttlMs = DEFAULT_SWARM_ELECTION.heartbeatTtlMs
                    const graceMs = DEFAULT_SWARM_ELECTION.masterGraceMs
                    const stale =
                        heartbeatAt > 0 &&
                        Date.now() - heartbeatAt > ttlMs + graceMs
                    return {
                        nodeId: row.masterNodeId,
                        term: row.masterTerm,
                        electedAt: row.lastHeartbeatAt ?? '',
                        heartbeatAt: row.lastHeartbeatAt ?? '',
                        reason: 'elected' as const,
                        state: stale
                            ? ('suspect' as const)
                            : ('healthy' as const),
                    }
                })
            })
        }

        updateNodeLabels(
            nodeId: string,
            input: {
                platformRole?: ClusterPlatformRole
                ingress?: boolean
                labels?: ClusterNodeLabelsPatch
            }
        ): ReturnType<ClusterServiceShape['updateNodeLabels']> {
            return Effect.gen({ self: this }, function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                const before = yield* cluster
                    .inspectSwarmNode(nodeId)
                    .pipe(Effect.provideContext(context))

                // Role/ingress first (they own their reserved keys), then the free-form
                // PATCH on top: the two are separate inputs so a label edit can never
                // silently rewrite `deployer.node.role` unless the operator names it.
                const withRoles = withIngress(
                    withPlatformRole(
                        before.Spec.Labels,
                        input.platformRole ?? null
                    ),
                    input.ingress ?? null
                )
                const labels =
                    input.labels === undefined
                        ? withRoles
                        : applyLabelPatch(withRoles, input.labels)

                yield* attempt(() =>
                    runPromiseUnwrapped(
                        cluster
                            .updateSwarmNodeLabels(
                                nodeId,
                                before.Version.Index,
                                labels
                            )
                            .pipe(Effect.provideContext(context))
                    )
                )

                // Re-read the ENGINE and answer from THAT — the node as it now IS, not as it was asked to
                // be. Deriving the response from the requested values reported success for a label write
                // the engine had not applied (and poisoned the inventory cache with it until the next
                // sweep). The cache is rebuilt from the same source the sweep uses, so a partial write
                // is visible immediately instead of being masked.
                const node = yield* cluster
                    .inspectSwarmNode(nodeId)
                    .pipe(Effect.provideContext(context))
                return yield* this.persistNode(nodeId, node)
            })
        }

        /**
         * The node as the ENGINE now reports it, persisted to the local inventory cache.
         *
         * Deriving the response from the engine (not from the requested change) is what keeps a
         * rejected or partially-applied write from being reported as success.
         */
        private persistNode(
            nodeId: string,
            node: DockerodeNodeSummary
        ): Effect.Effect<ClusterNode, unknown, NodeInventoryPort> {
            return Effect.gen(function* () {
                const inventory = yield* NodeInventoryPort
                const labels = node.Spec.Labels
                const hostname = node.Description.Hostname
                const swarmRole = resolveSwarmNodeRole(node)
                const platformRole = platformRoleFromLabels(labels)
                const isIngress = ingressFromLabels(labels)
                const isMaster = node.ManagerStatus?.Leader === true
                const availability =
                    node.Spec.Availability === 'pause' ||
                    node.Spec.Availability === 'drain'
                        ? node.Spec.Availability
                        : 'active'
                const capacity = {
                    nanoCpus: node.Description.Resources?.NanoCPUs ?? null,
                    memoryBytes:
                        node.Description.Resources?.MemoryBytes ?? null,
                }

                // CLUSTER-009: the engine's own node state, not just its availability (`down` from `disconnected`).
                const state: 'ready' | 'down' | 'unknown' =
                    node.Status.State === 'ready' ? 'ready' : 'down'

                // Persist the engine's actual role/ingress into the local inventory (cache).
                yield* attemptSync(() =>
                    runSyncUnwrapped(
                        inventory.upsertFromEngine({
                            nodeId,
                            hostname,
                            swarmRole,
                            platformRole,
                            isLeader: isMaster,
                            isIngress,
                            availability,
                            state,
                            nanoCpus: capacity.nanoCpus,
                            memoryBytes: capacity.memoryBytes,
                            labels,
                        })
                    )
                )

                return {
                    nodeId,
                    hostname,
                    swarmRole,
                    platformRole,
                    isMaster,
                    isIngress,
                    availability,
                    capacity,
                    labels,
                    lastHeartbeatAt: new Date().toISOString(),
                }
            })
        }

        setNodeAvailability(
            nodeId: string,
            availability: ClusterNodeAvailability
        ): ReturnType<ClusterServiceShape['setNodeAvailability']> {
            return Effect.gen({ self: this }, function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                yield* this.updateNodeSpec(nodeId, 'availability', {
                    availability,
                })
                const node = yield* cluster
                    .inspectSwarmNode(nodeId)
                    .pipe(Effect.provideContext(context))
                return yield* this.persistNode(nodeId, node)
            })
        }

        setNodeRole(
            nodeId: string,
            role: ClusterNodeRole
        ): ReturnType<ClusterServiceShape['setNodeRole']> {
            return Effect.gen({ self: this }, function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                yield* this.updateNodeSpec(
                    nodeId,
                    role === 'worker' ? 'demote' : 'promote',
                    { role }
                )
                const node = yield* cluster
                    .inspectSwarmNode(nodeId)
                    .pipe(Effect.provideContext(context))
                return yield* this.persistNode(nodeId, node)
            })
        }

        removeNode(
            nodeId: string,
            force: boolean
        ): ReturnType<ClusterServiceShape['removeNode']> {
            return Effect.gen({ self: this }, function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                const snapshot = yield* cluster
                    .getLocalClusterSnapshot()
                    .pipe(Effect.provideContext(context))
                if (!snapshot.controlAvailable) {
                    return yield* Effect.fail(
                        new SwarmInvalid({
                            reason: 'Node operations must run on a swarm manager; this engine is a worker',
                        })
                    )
                }
                const nodes = yield* cluster
                    .listSwarmNodes()
                    .pipe(Effect.provideContext(context))
                const target = nodes.find((node) => node.ID === nodeId)
                // Idempotent: an already-removed node is the desired end state.
                if (target === undefined) return { nodeId, removed: true }

                const refusal = checkNodeOperationQuorum(
                    nodes,
                    nodeId,
                    'remove'
                )
                if (refusal !== null) return yield* Effect.fail(refusal)

                // Drain first so no task is scheduled while the node leaves, then demote, then rm.
                if (target.Spec.Availability !== 'drain') {
                    yield* cluster
                        .updateSwarmNodeAvailability(nodeId, 'drain')
                        .pipe(Effect.provideContext(context))
                }
                if (resolveSwarmNodeRole(target) === 'manager') {
                    yield* cluster
                        .updateSwarmNodeRole(nodeId, 'worker')
                        .pipe(Effect.provideContext(context))
                }
                yield* cluster
                    .removeSwarmNode(nodeId, force)
                    .pipe(Effect.provideContext(context))
                return { nodeId, removed: true }
            })
        }

        leaveSwarm(
            force: boolean
        ): ReturnType<ClusterServiceShape['leaveSwarm']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                const snapshot = yield* cluster
                    .getLocalClusterSnapshot()
                    .pipe(Effect.provideContext(context))
                if (snapshot.localNodeState !== 'active') return { left: true }
                yield* cluster
                    .leaveSwarm(force)
                    .pipe(Effect.provideContext(context))
                return { left: true }
            })
        }

        scaleService(
            serviceId: string,
            replicas: number
        ): ReturnType<ClusterServiceShape['scaleService']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                yield* cluster
                    .scaleSwarmService(serviceId, replicas)
                    .pipe(Effect.provideContext(context))
                return { serviceId, replicas }
            })
        }

        removeService(
            serviceId: string
        ): ReturnType<ClusterServiceShape['removeService']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                yield* cluster
                    .removeSwarmService(serviceId)
                    .pipe(Effect.provideContext(context))
                return { serviceId, removed: true }
            })
        }

        rollbackService(
            serviceId: string
        ): ReturnType<ClusterServiceShape['rollbackService']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                yield* cluster
                    .rollbackSwarmService(serviceId)
                    .pipe(Effect.provideContext(context))
                return { serviceId, rolledBack: true }
            })
        }

        pruneImages(
            all: boolean
        ): ReturnType<ClusterServiceShape['pruneImages']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* engine.images.prune({ all })
            })
        }

        /**
         * Enforces the local-manager and quorum rules, then writes the node spec.
         *
         * Manager-only node writes cannot run from a worker's engine; until the mesh routes them to a
         * manager, refusing with the reason is the honest outcome (CLUSTER-017).
         */
        private updateNodeSpec(
            nodeId: string,
            operation: 'availability' | 'promote' | 'demote',
            change: {
                availability?: ClusterNodeAvailability
                role?: ClusterNodeRole
            }
        ): Effect.Effect<void, unknown, SwarmClusterPort | SwarmPortNeeds> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const context = yield* Effect.context<SwarmPortNeeds>()
                const snapshot = yield* cluster
                    .getLocalClusterSnapshot()
                    .pipe(Effect.provideContext(context))
                if (!snapshot.controlAvailable) {
                    return yield* Effect.fail(
                        new SwarmInvalid({
                            reason: 'Node operations must run on a swarm manager; this engine is a worker',
                        })
                    )
                }
                const nodes = yield* cluster
                    .listSwarmNodes()
                    .pipe(Effect.provideContext(context))
                const quorumOperation =
                    operation === 'availability'
                        ? change.availability === 'drain'
                            ? 'drain'
                            : change.availability === 'pause'
                              ? 'pause'
                              : null
                        : operation === 'promote'
                          ? null
                          : 'demote'
                if (quorumOperation !== null) {
                    const refusal = checkNodeOperationQuorum(
                        nodes,
                        nodeId,
                        quorumOperation
                    )
                    if (refusal !== null) return yield* Effect.fail(refusal)
                }
                if (change.availability !== undefined) {
                    yield* cluster
                        .updateSwarmNodeAvailability(
                            nodeId,
                            change.availability
                        )
                        .pipe(Effect.provideContext(context))
                }
                if (change.role !== undefined) {
                    yield* cluster
                        .updateSwarmNodeRole(nodeId, change.role)
                        .pipe(Effect.provideContext(context))
                }
            })
        }

        listServices(): ReturnType<ClusterServiceShape['listServices']> {
            return Effect.gen(function* () {
                const fleet = yield* SwarmFleetPort
                return yield* fleet.listServices()
            })
        }

        listTasks(filter: {
            serviceId?: string
            nodeId?: string
        }): ReturnType<ClusterServiceShape['listTasks']> {
            return Effect.gen(function* () {
                const fleet = yield* SwarmFleetPort
                return yield* fleet.listTasks(filter)
            })
        }

        getNodeResources(
            nodeId: string
        ): ReturnType<ClusterServiceShape['getNodeResources']> {
            return Effect.gen(function* () {
                const fleet = yield* SwarmFleetPort
                return yield* fleet.getNodeResources(nodeId)
            })
        }
    }
}
