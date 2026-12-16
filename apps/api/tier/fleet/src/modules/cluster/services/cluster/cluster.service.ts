/**
 * ClusterService — platform-facing facade over the Swarm cluster (SW-003).
 * Implements the data needs of the `cluster` ORPC contract using the
 * swarm core services (bootstrap/snapshot, inventory, placement) and the remove-node saga.
 */

import { randomUUID } from 'node:crypto'

import { Context, Effect, Stream } from 'effect'
import z from 'zod/v4'

import { runPromiseUnwrapped, runSyncUnwrapped } from '@n0safe-labs/effect-core'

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
import {
    DockerEngine,
    resolveSwarmNodeRole,
    type DockerEngineShape,
} from '@deployer/docker'
import {
    type ClusterImagePruneResult,
    type ClusterNodeAvailability,
    type ClusterNodeRemoveResult,
    type ClusterNodeRemoveStage,
    type ClusterNodeRole,
    type ClusterLeaveSwarmResult,
    type ClusterForceUpdateResult,
    type ClusterMasterView,
    type ClusterServiceOperation,
    type ClusterServiceOperationPage,
    type ClusterServiceOperationQuery,
    type ClusterServiceRemoveResult,
    type ClusterServiceRollbackResult,
    type ClusterServiceScaleResult,
    type ClusterTaskHistoryItem,
    type ClusterTaskHistoryPage,
    type ClusterTaskHistoryQuery,
    type ClusterNodeLabelsPatch,
} from '@deployer/fleet-contracts'
import { clusterNodeInventoryRowSchema } from '@deployer/fleet-contracts'
import {
    ingressFromLabels,
    platformRoleFromLabels,
    withIngress,
    withPlatformRole,
} from '@deployer/node-state'
import type {
    DockerServiceOperationRow,
    DockerTaskHistoryRow,
} from '@deployer/schema/global/runtime/docker-runtime-activity'
import type { ClusterNodesRow } from '@deployer/schema/local'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    attempt,
    attemptSync,
    describeFailure,
} from '@deployer/shared/core/utils/effects'
import { liveSnapshot } from '@deployer/shared/core/utils/live-snapshot/live-snapshot.utils'
import {
    checkNodeOperationQuorum,
    SwarmInvalid,
    type SwarmParticipationPorts,
} from '@deployer/swarm'

import { FleetInvalid } from '../../../../core/fleet.errors'
import {
    IngressDnsPort,
    MeshMemberRevokePort,
    NodeEventPort,
    NodeInventoryPort,
    NodeNetworkConfigPort,
    SwarmClusterPort,
    SwarmFleetPort,
    SwarmParticipationPort,
} from '../../cluster.ports'
import { FleetHistoryRepository } from '../../repositories/fleet-history.repository'
import { recordServiceOperationBestEffort } from '../service-operations/record-service-operation'

type NodeInventoryRow = ReturnType<typeof clusterNodeInventoryRowSchema.parse>

/**
 * How often the node-resources stream re-reads the engine.
 *
 * The interval belongs to `liveSnapshot`'s schedule, not to a `setInterval`: a subscriber's fiber owns
 * it, so it stops when that fiber interrupts, and an unchanged sample is not pushed again.
 */
const NODE_RESOURCES_INTERVAL_MS = 10_000

const trimmedServiceName = (name: string | undefined): string | null => {
    const trimmed = name?.trim()
    return trimmed === undefined || trimmed === '' ? null : trimmed
}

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
        if (value === null) Reflect.deleteProperty(next, key)
        else next[key] = value
    }
    return next
}

/**
 * Does the engine's creation time identify the volume row the operator saw?
 *
 * Docker reports the same instant in several RFC 3339 spellings (`…00Z` vs
 * `…00.000Z`, or with an offset), so exact string equality is backed by an
 * epoch comparison when both values parse.
 */
const sameCreatedAt = (
    engineCreatedAt: string | undefined,
    expectedCreatedAt: string
): boolean => {
    if (engineCreatedAt === undefined) return false
    if (engineCreatedAt === expectedCreatedAt) return true
    const engineEpoch = Date.parse(engineCreatedAt)
    const expectedEpoch = Date.parse(expectedCreatedAt)
    return (
        !Number.isNaN(engineEpoch) &&
        !Number.isNaN(expectedEpoch) &&
        engineEpoch === expectedEpoch
    )
}

/**
 * Every call goes to a swarm service or a node repository, so a use case fails with whatever that
 * collaborator refused with (left as thrown; the `.effect()` boundary lets it through for the host to translate).
 *
 * Each member names the ports it yields; there is no combined record.
 */
const serviceUpdateSpecSchema = z
    .object({
        ID: z.string().min(1),
        Version: z.object({ Index: z.number() }).loose(),
        Spec: z.record(z.string(), z.unknown()),
    })
    .loose()

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const mapTaskHistoryRow = (
    row: DockerTaskHistoryRow
): ClusterTaskHistoryItem => ({
    id: row.id,
    taskId: row.taskId,
    serviceId: row.serviceId,
    serviceName: row.serviceName,
    nodeId: row.nodeId,
    slot: row.slot,
    state: row.state,
    desiredState: row.desiredState,
    previousState: row.previousState,
    eventKind: row.eventKind === 'state-change' ? 'state-change' : 'observed',
    source:
        row.source === 'poll' || row.source === 'docker-event'
            ? row.source
            : null,
    error: row.error,
    image: row.image,
    containerId: row.containerId,
    occurredAt: row.occurredAt.toISOString(),
    observedAt: row.observedAt.toISOString(),
})

const mapServiceOperationRow = (
    row: DockerServiceOperationRow
): ClusterServiceOperation => ({
    id: row.id,
    serviceId: row.serviceId,
    serviceName: row.serviceName,
    nodeId: row.nodeId,
    action: row.action,
    source: row.source,
    actorId: row.actorId,
    actorName: row.actorName,
    reason: row.reason,
    detail: row.detail ?? null,
    occurredAt: row.occurredAt.toISOString(),
})

export type ClusterServiceShape = {
    /** Swarm participation read-model (mode/policy/engine state). */
    readonly getSwarmConfig: () => Effect.Effect<
        SwarmConfigView,
        unknown,
        SwarmParticipationPort | SwarmParticipationPorts
    >
    /** Persist + converge the participation config; returns the fresh view. */
    readonly setSwarmConfig: (
        input: SwarmParticipationInput
    ) => Effect.Effect<
        SwarmConfigView,
        unknown,
        SwarmParticipationPort | SwarmParticipationPorts
    >
    /** Local engine's current Swarm snapshot (typed). */
    readonly getSnapshot: () => Effect.Effect<
        ClusterSnapshot,
        unknown,
        SwarmClusterPort | DockerEngine
    >
    /**
     * The node's engine view, re-read on a `liveSnapshot` schedule.
     *
     * Returns a `Stream`, not an `Observable`: the procedure boundary converts a returned Stream into
     * whatever the contract declares, so a service never writes the bridge and never captures the
     * context for it.
     */
    readonly nodeResourcesStream: (
        nodeId: string
    ) => Effect.Effect<
        Stream.Stream<SwarmNodeResources, unknown, DockerEngine>,
        never,
        SwarmFleetPort | DockerEngine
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
        NodeInventoryPort | SwarmClusterPort | DockerEngine
    >
    /**
     * The cluster's leader, as the ENGINE reports it: Docker Swarm's Raft leader.
     *
     * There is no platform election (CLUSTER-014 deleted it — a per-node SQLite compare-and-set can
     * only elect each node itself). A leader the live engine names is reachable by definition, so the
     * only state this can report is `healthy`; `null` means no active cluster.
     */
    readonly getMaster: () => Effect.Effect<
        ClusterMasterView,
        unknown,
        SwarmClusterPort | DockerEngine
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
        SwarmClusterPort | NodeInventoryPort | DockerEngine
    >
    /** Sets a node's engine scheduling availability (`active`/`pause`/`drain`). */
    readonly setNodeAvailability: (
        nodeId: string,
        availability: ClusterNodeAvailability
    ) => Effect.Effect<
        ClusterNode,
        unknown,
        SwarmClusterPort | NodeInventoryPort | DockerEngine
    >
    /** Promotes/demotes a node, refusing a demotion that breaks the manager quorum. */
    readonly setNodeRole: (
        nodeId: string,
        role: ClusterNodeRole
    ) => Effect.Effect<
        ClusterNode,
        unknown,
        SwarmClusterPort | NodeInventoryPort | DockerEngine
    >
    /**
     * Ordered removal saga (CLUSTER-018 + NET-062): drain → demote → `node rm` → mesh revoke → row cleanup →
     * DNS re-plan → credential/interface reporting → announcement. Idempotent and resumable — an interrupted run is
     * finished by calling it again, and every step reports what it did in `stages`.
     *
     * Cleanup failures (mesh agent down, database error, DNS provider refusal) are REPORTED, not raised: the node is
     * gone from the swarm either way, and pretending the saga cannot leave work behind would hide it.
     */
    readonly removeNode: (
        nodeId: string,
        force: boolean
    ) => Effect.Effect<
        ClusterNodeRemoveResult,
        unknown,
        | SwarmClusterPort
        | NodeInventoryPort
        | MeshMemberRevokePort
        | NodeNetworkConfigPort
        | IngressDnsPort
        | NodeEventPort
        | DockerEngine
    >
    /** Makes this engine leave the swarm. */
    readonly leaveSwarm: (
        force: boolean
    ) => Effect.Effect<
        ClusterLeaveSwarmResult,
        unknown,
        SwarmClusterPort | DockerEngine
    >
    /** Scale a swarm service. */
    readonly scaleService: (
        serviceId: string,
        replicas: number
    ) => Effect.Effect<
        ClusterServiceScaleResult,
        unknown,
        SwarmClusterPort | DockerEngine
    >
    /** Remove a swarm service. */
    readonly removeService: (
        serviceId: string
    ) => Effect.Effect<
        ClusterServiceRemoveResult,
        unknown,
        SwarmClusterPort | DockerEngine
    >
    /** Re-apply a service's previous good spec. */
    readonly rollbackService: (
        serviceId: string
    ) => Effect.Effect<
        ClusterServiceRollbackResult,
        unknown,
        SwarmClusterPort | DockerEngine
    >
    /** Bump `TaskTemplate.ForceUpdate` so the scheduler starts fresh tasks. */
    readonly forceUpdateService: (
        serviceId: string
    ) => Effect.Effect<ClusterForceUpdateResult, unknown, DockerEngine>
    /** Persisted task-state observations, newest first, with filters and paging. */
    readonly listTaskHistory: (
        query: ClusterTaskHistoryQuery
    ) => Effect.Effect<
        ClusterTaskHistoryPage,
        unknown,
        FleetHistoryRepository | DatabasePort
    >
    /** Persisted service operation provenance, newest first, with filters and paging. */
    readonly listServiceOperations: (
        query: ClusterServiceOperationQuery
    ) => Effect.Effect<
        ClusterServiceOperationPage,
        unknown,
        FleetHistoryRepository | DatabasePort
    >
    /** Prune unused images on this engine and report what was freed. */
    readonly pruneImages: (
        all: boolean
    ) => Effect.Effect<ClusterImagePruneResult, unknown, DockerEngine>
    /** Remove one volume from this engine after verifying it is the row the caller saw. */
    readonly removeVolume: (input: {
        name: string
        createdAt: string
    }) => Effect.Effect<void, unknown, DockerEngine>
    /** Pull an image onto this engine and report the id it landed as. */
    readonly pullImage: (
        reference: string
    ) => Effect.Effect<
        { readonly reference: string; readonly id: string | null },
        unknown,
        DockerEngine
    >
    /** Mesh-wide swarm services with mode + desired/running task counts. */
    readonly listServices: () => Effect.Effect<
        SwarmServiceRuntime[],
        unknown,
        SwarmFleetPort | DockerEngine
    >
    /** Swarm tasks filtered by service and/or node. */
    readonly listTasks: (filter: {
        serviceId?: string
        nodeId?: string
    }) => Effect.Effect<
        SwarmTaskRuntime[],
        unknown,
        SwarmFleetPort | DockerEngine
    >
    /** Per-node aggregation (swarm services/tasks + local engine artifacts). */
    readonly getNodeResources: (
        nodeId: string
    ) => Effect.Effect<
        SwarmNodeResources,
        unknown,
        SwarmFleetPort | DockerEngine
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
                const engine = yield* DockerEngine

                // One fiber per subscriber, scheduled by `liveSnapshot`: the cadence stops when
                // the fiber interrupts, a failed read keeps the last good sample, and only a
                // CHANGED sample is pushed. The engine is provided per evaluation because the
                // schedule runs outside the request fiber that resolved this service.
                return liveSnapshot(
                    fleet
                        .getNodeResources(nodeId)
                        .pipe(Effect.provideService(DockerEngine, engine)),
                    { intervalMs: NODE_RESOURCES_INTERVAL_MS }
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
                    //
                    // `docker node ls` is manager-only: a worker is refused, so sweeping there added a
                    // permanent warning to every read and could never fill the cache. It cannot see the
                    // fleet, and an empty answer says exactly that.
                    const cluster = yield* SwarmClusterPort
                    const engine = yield* DockerEngine
                    const snapshot = yield* cluster.getLocalClusterSnapshot()
                    if (snapshot.controlAvailable) {
                        const inventory = yield* NodeInventoryPort
                        yield* attempt(async () => {
                            runSyncUnwrapped(
                                inventory.upsertAllFromEngine(
                                    await runPromiseUnwrapped(
                                        cluster
                                            .listSwarmNodes()
                                            .pipe(
                                                Effect.provideService(
                                                    DockerEngine,
                                                    engine
                                                )
                                            )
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
                const cluster = yield* SwarmClusterPort
                const snapshot = yield* cluster.getLocalClusterSnapshot()
                const leader = snapshot.master
                if (!leader) return null
                return { ...leader, state: 'healthy' as const }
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
                const engine = yield* DockerEngine
                const before = yield* cluster.inspectSwarmNode(nodeId)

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
                            .pipe(Effect.provideService(DockerEngine, engine))
                    )
                )

                // Re-read the ENGINE and answer from THAT — the node as it now IS, not as it was asked to
                // be. Deriving the response from the requested values reported success for a label write
                // the engine had not applied (and poisoned the inventory cache with it until the next
                // sweep). The cache is rebuilt from the same source the sweep uses, so a partial write
                // is visible immediately instead of being masked.
                const node = yield* cluster.inspectSwarmNode(nodeId)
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
                yield* this.updateNodeSpec(nodeId, 'availability', {
                    availability,
                })
                const node = yield* cluster.inspectSwarmNode(nodeId)
                return yield* this.persistNode(nodeId, node)
            })
        }

        setNodeRole(
            nodeId: string,
            role: ClusterNodeRole
        ): ReturnType<ClusterServiceShape['setNodeRole']> {
            return Effect.gen({ self: this }, function* () {
                const cluster = yield* SwarmClusterPort
                yield* this.updateNodeSpec(
                    nodeId,
                    role === 'worker' ? 'demote' : 'promote',
                    { role }
                )
                const node = yield* cluster.inspectSwarmNode(nodeId)
                return yield* this.persistNode(nodeId, node)
            })
        }

        removeNode(
            nodeId: string,
            force: boolean
        ): ReturnType<ClusterServiceShape['removeNode']> {
            return Effect.gen({ self: this }, function* () {
                const cluster = yield* SwarmClusterPort
                const stages: ClusterNodeRemoveStage[] = []
                const record = (
                    step: ClusterNodeRemoveStage['step'],
                    status: ClusterNodeRemoveStage['status'],
                    detail: string | null = null
                ): void => {
                    stages.push({ step, status, detail })
                }
                /** A cleanup step: its failure is reported, the saga continues. */
                const cleanup = (
                    step: ClusterNodeRemoveStage['step'],
                    run: Effect.Effect<{ detail: string | null }, unknown>
                ) =>
                    run.pipe(
                        Effect.matchEffect({
                            onSuccess: (outcome) =>
                                Effect.sync(() => {
                                    record(
                                        step,
                                        outcome.detail === null
                                            ? 'done'
                                            : 'skipped',
                                        outcome.detail
                                    )
                                }),
                            onFailure: (error: unknown) =>
                                Effect.sync(() => {
                                    record(
                                        step,
                                        'failed',
                                        describeFailure(error)
                                    )
                                }),
                        })
                    )

                const snapshot = yield* cluster.getLocalClusterSnapshot()
                if (!snapshot.controlAvailable) {
                    return yield* Effect.fail(
                        new SwarmInvalid({
                            reason: 'Node operations must run on a swarm manager; this engine is a worker',
                        })
                    )
                }
                const nodes = yield* cluster.listSwarmNodes()
                const target = nodes.find((node) => node.ID === nodeId)

                // Refuse before touching anything when the operation would break the control plane.
                if (target !== undefined) {
                    const refusal = checkNodeOperationQuorum(
                        nodes,
                        nodeId,
                        'remove'
                    )
                    if (refusal !== null) return yield* Effect.fail(refusal)
                }

                // 1. Drain first so no task is scheduled while the node leaves.
                if (target === undefined) {
                    record('drain', 'skipped', 'node is not in the swarm')
                } else if (target.Spec.Availability === 'drain') {
                    record('drain', 'skipped', 'already drained')
                } else {
                    yield* cluster.updateSwarmNodeAvailability(nodeId, 'drain')
                    record('drain', 'done')
                }

                // 2. A manager must be demoted before it can be removed.
                if (target === undefined) {
                    record('demote', 'skipped', 'node is not in the swarm')
                } else if (resolveSwarmNodeRole(target) !== 'manager') {
                    record('demote', 'skipped', 'not a manager')
                } else {
                    yield* cluster.updateSwarmNodeRole(nodeId, 'worker')
                    record('demote', 'done')
                }

                // 3. The engine removal. An absent node is the desired end state.
                if (target === undefined) {
                    record('node-remove', 'skipped', 'already absent')
                } else {
                    yield* cluster.removeSwarmNode(nodeId, force)
                    record('node-remove', 'done')
                }

                // 4. Mesh revoke: the node must stop being trusted, not just scheduled.
                const mesh = yield* MeshMemberRevokePort
                yield* cleanup(
                    'mesh-revoke',
                    mesh
                        .revokeMeshMember(
                            nodeId,
                            'node removed from the cluster'
                        )
                        .pipe(
                            Effect.map(() => ({ detail: null })),
                            // A member the mesh already forgot makes a re-run idempotent, not failed.
                            Effect.catchIf(
                                (error) =>
                                    describeFailure(error).includes(
                                        'No mesh member'
                                    ),
                                () =>
                                    Effect.succeed({
                                        detail: 'already absent from the mesh',
                                    })
                            )
                        )
                )

                // 5. Its public-address row and inventory row describe a node that no longer exists.
                const network = yield* NodeNetworkConfigPort
                yield* cleanup(
                    'network-config',
                    network.deleteByNodeId(nodeId).pipe(
                        Effect.map((deleted) => ({
                            detail:
                                deleted > 0 ? null : 'no network config row',
                        }))
                    )
                )
                const inventory = yield* NodeInventoryPort
                yield* cleanup(
                    'inventory',
                    inventory.deleteByNodeId(nodeId).pipe(
                        Effect.map((deleted) => ({
                            detail: deleted > 0 ? null : 'no inventory row',
                        }))
                    )
                )

                // 6. NET-062: the lanes' DNS follows the rows that remain. The `direct` edge plans its A record set from
                // `node_network_config`, so the removed address has to be gone from the zone, not only from the table.
                const dns = yield* IngressDnsPort
                const dnsResults = yield* dns.reconcileDns()
                const dnsFailures = dnsResults.filter(
                    (result) => result.status === 'error'
                )
                record(
                    'dns-records',
                    dnsFailures.length === 0 ? 'done' : 'failed',
                    dnsFailures.length === 0
                        ? null
                        : dnsFailures
                              .map(
                                  (result) =>
                                      `${result.name}: ${result.detail ?? 'error'}`
                              )
                              .join('; ')
                )

                // 7. NET-007/NET-062: the revocation rotates the swarm credential and drops this node's local copy of
                // the secret settings on every trusted member. The provider tunnel token is cluster-wide (one value for
                // the whole stack), so a per-node revoke has nothing to rotate there — see NET-007 for that target.
                const meshStatus = stages.find(
                    (stage) => stage.step === 'mesh-revoke'
                )?.status
                record(
                    'secrets',
                    meshStatus === 'done' ? 'done' : 'skipped',
                    meshStatus === 'done'
                        ? 'swarm credential rotated; local secret settings dropped'
                        : 'no revocation ran, so no credential was rotated'
                )
                // The interface is removed by the revoked member itself when the replicated block reaches it (node
                // agent, `absorbBlocks`). A host this workflow no longer trusts is not dialled, so the step reports the
                // request rather than a remote result.
                record(
                    'agent-teardown',
                    meshStatus === 'done' ? 'done' : 'skipped',
                    meshStatus === 'done'
                        ? 'requested through the replicated block; the member removes its interface on its next gossip round'
                        : 'no revocation ran, so the member was not told to tear down'
                )

                // 8. Announce it: a silent removal is invisible to notifications and audit consumers.
                const events = yield* NodeEventPort
                yield* cleanup(
                    'event',
                    events
                        .enqueue({
                            topic: 'node.removed',
                            payload: {
                                eventId: randomUUID(),
                                aggregateType: 'node',
                                aggregateId: nodeId,
                                eventType: 'node.removed',
                                version: '1',
                                occurredAt: new Date().toISOString(),
                                payload: { nodeId },
                            },
                        })
                        .pipe(Effect.map(() => ({ detail: null })))
                )

                return { nodeId, removed: true, stages }
            })
        }

        leaveSwarm(
            force: boolean
        ): ReturnType<ClusterServiceShape['leaveSwarm']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const snapshot = yield* cluster.getLocalClusterSnapshot()
                // `pending` is a join in flight: it still owns engine state, so leaving must run.
                if (snapshot.localNodeState === 'inactive')
                    return { left: true }
                yield* cluster.leaveSwarm(force)
                return { left: true }
            })
        }

        scaleService(
            serviceId: string,
            replicas: number
        ): ReturnType<ClusterServiceShape['scaleService']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const before = yield* cluster.inspectSwarmService(serviceId)
                // A GLOBAL service has one task per node, and Docker's `scale` rewrites the mode to
                // Replicated. Refusing is the only non-destructive answer.
                if (
                    before.Spec.Mode?.Global !== undefined ||
                    before.Spec.Mode?.Replicated === undefined
                ) {
                    return yield* Effect.fail(
                        new SwarmInvalid({
                            reason: `Service '${serviceId}' does not use replicated mode; only a replicated service can be scaled by replica count`,
                        })
                    )
                }
                yield* cluster.scaleSwarmService(serviceId, replicas)
                // Answer from the engine: the write is the request, the inspect is the outcome.
                const after = yield* cluster.inspectSwarmService(serviceId)
                const confirmed = after.Spec.Mode?.Replicated?.Replicas ?? 0
                yield* recordServiceOperationBestEffort({
                    serviceId,
                    serviceName: trimmedServiceName(after.Spec.Name),
                    action: 'scale',
                    source: 'fleet.cluster',
                    reason: null,
                    detail: { replicas: confirmed },
                })
                return {
                    serviceId,
                    replicas: confirmed,
                }
            })
        }

        removeService(
            serviceId: string
        ): ReturnType<ClusterServiceShape['removeService']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const before = yield* cluster
                    .inspectSwarmService(serviceId)
                    .pipe(Effect.orElseSucceed(() => null))
                yield* cluster.removeSwarmService(serviceId)
                yield* recordServiceOperationBestEffort({
                    serviceId,
                    serviceName: trimmedServiceName(before?.Spec.Name),
                    action: 'remove',
                    source: 'fleet.cluster',
                    reason: null,
                    detail: null,
                })
                return { serviceId, removed: true }
            })
        }

        rollbackService(
            serviceId: string
        ): ReturnType<ClusterServiceShape['rollbackService']> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const before = yield* cluster.inspectSwarmService(serviceId)
                yield* cluster.rollbackSwarmService(serviceId)
                // Docker applies a rollback as an update: the spec's version advances. Report the
                // engine's own evidence instead of assuming the write landed.
                const after = yield* cluster.inspectSwarmService(serviceId)
                const rolledBack = after.Version.Index > before.Version.Index
                yield* recordServiceOperationBestEffort({
                    serviceId,
                    serviceName: trimmedServiceName(after.Spec.Name),
                    action: 'rollback',
                    source: 'fleet.cluster',
                    reason: null,
                    detail: { rolledBack },
                })
                return {
                    serviceId,
                    rolledBack,
                }
            })
        }

        forceUpdateService(
            serviceId: string
        ): ReturnType<ClusterServiceShape['forceUpdateService']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                const inspected = yield* engine.swarmServices.inspect(serviceId)
                const current = serviceUpdateSpecSchema.parse(inspected)
                const template = current.Spec.TaskTemplate
                if (!isRecordValue(template)) {
                    return yield* Effect.fail(
                        new SwarmInvalid({
                            reason: `Service '${serviceId}' has no TaskTemplate to force-update`,
                        })
                    )
                }
                const previous =
                    typeof template.ForceUpdate === 'number'
                        ? template.ForceUpdate
                        : 0
                const next = previous + 1
                const updateSpec = {
                    ...current.Spec,
                    TaskTemplate: {
                        ...template,
                        ForceUpdate: next,
                    },
                } as Parameters<DockerEngineShape['swarmServices']['update']>[2]
                yield* engine.swarmServices.update(
                    current.ID,
                    current.Version.Index,
                    updateSpec
                )
                // Confirm from the engine when it answers; the update already landed otherwise.
                const after = yield* engine.swarmServices
                    .inspect(serviceId)
                    .pipe(Effect.orElseSucceed(() => null))
                let confirmed = next
                if (after !== null) {
                    const parsedAfter = serviceUpdateSpecSchema.safeParse(after)
                    if (parsedAfter.success) {
                        const afterTemplate = parsedAfter.data.Spec.TaskTemplate
                        if (
                            isRecordValue(afterTemplate) &&
                            typeof afterTemplate.ForceUpdate === 'number'
                        ) {
                            confirmed = afterTemplate.ForceUpdate
                        }
                    }
                }
                const rawName = current.Spec.Name
                const serviceName =
                    typeof rawName === 'string' && rawName.trim() !== ''
                        ? rawName.trim()
                        : null
                yield* recordServiceOperationBestEffort({
                    serviceId,
                    serviceName,
                    action: 'force-update',
                    source: 'fleet.cluster',
                    reason: null,
                    detail: { forceUpdate: confirmed },
                })
                return { serviceId, forceUpdate: confirmed }
            })
        }

        listTaskHistory(
            query: ClusterTaskHistoryQuery
        ): ReturnType<ClusterServiceShape['listTaskHistory']> {
            return Effect.gen(function* () {
                const repo = yield* FleetHistoryRepository
                const page = yield* repo.listTaskHistory(query)
                return {
                    items: page.items.map(mapTaskHistoryRow),
                    total: page.total,
                    limit: page.limit,
                    offset: page.offset,
                }
            })
        }

        listServiceOperations(
            query: ClusterServiceOperationQuery
        ): ReturnType<ClusterServiceShape['listServiceOperations']> {
            return Effect.gen(function* () {
                const repo = yield* FleetHistoryRepository
                const page = yield* repo.listServiceOperations(query)
                return {
                    items: page.items.map(mapServiceOperationRow),
                    total: page.total,
                    limit: page.limit,
                    offset: page.offset,
                }
            })
        }

        removeVolume(input: {
            name: string
            createdAt: string
        }): ReturnType<ClusterServiceShape['removeVolume']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                const volumes = yield* engine.volumes.list()
                const local = volumes.find(
                    (volume) => volume.Name === input.name
                )
                // The list the operator's row came from is mesh-merged. A row from another
                // node must never remove this node's same-named volume, so both the name and
                // the creation time have to identify the local volume.
                if (local === undefined) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Volume '${input.name}' is not on this node's engine.`,
                        })
                    )
                }
                if (!sameCreatedAt(local.CreatedAt, input.createdAt)) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `A different volume named '${input.name}' exists on this node; refusing to remove it.`,
                        })
                    )
                }
                yield* engine.volumes.remove(input.name)
            })
        }

        pullImage(
            reference: string
        ): ReturnType<ClusterServiceShape['pullImage']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                yield* engine.images.pull(reference)
                const detail = yield* engine.images
                    .inspect(reference)
                    .pipe(Effect.orElseSucceed(() => null))
                return {
                    reference,
                    id:
                        detail !== null && typeof detail.Id === 'string'
                            ? detail.Id
                            : null,
                }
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
        ): Effect.Effect<void, unknown, SwarmClusterPort | DockerEngine> {
            return Effect.gen(function* () {
                const cluster = yield* SwarmClusterPort
                const snapshot = yield* cluster.getLocalClusterSnapshot()
                if (!snapshot.controlAvailable) {
                    return yield* Effect.fail(
                        new SwarmInvalid({
                            reason: 'Node operations must run on a swarm manager; this engine is a worker',
                        })
                    )
                }
                const nodes = yield* cluster.listSwarmNodes()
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
                    yield* cluster.updateSwarmNodeAvailability(
                        nodeId,
                        change.availability
                    )
                }
                if (change.role !== undefined) {
                    yield* cluster.updateSwarmNodeRole(nodeId, change.role)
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
