import { Context, Effect, Layer } from 'effect'

import {
    clusterSnapshotSchema,
    type ClusterSnapshot,
    type DockerodeNodeSummary,
    type DockerodeServiceSummary,
    type SwarmInitOptions,
} from '@deployer/contracts-entities'
import {
    DockerEngine,
    resolveSwarmNodeRole,
    type DockerError,
    type SwarmNodeAvailability,
    type SwarmNodeRole,
} from '@deployer/docker'
import { ingressFromLabels, platformRoleFromLabels } from '@deployer/node-state'

import { SwarmTimeout, SwarmUnavailable } from '../errors'

const JOIN_WAIT_ATTEMPTS = 10
const JOIN_WAIT_INTERVAL_MS = 1_000

export type SwarmClusterShape = {
    /** Succeeds when the local engine is an active swarm member: the readiness gate for runners. */
    readonly assertClusterReady: () => Effect.Effect<
        void,
        SwarmUnavailable | DockerError,
        DockerEngine
    >
    /**
     * Makes the local engine a member of a cluster, idempotently: nothing to do when active, a wait
     * when a join is pending, `swarm init` when inactive.
     */
    readonly ensureCluster: (
        options: SwarmInitOptions
    ) => Effect.Effect<
        ClusterSnapshot,
        SwarmUnavailable | SwarmTimeout | DockerError,
        DockerEngine
    >
    /** Joins an existing cluster with a token issued by its controlling node. */
    readonly joinCluster: (options: {
        readonly joinToken: string
        readonly remoteAddrs: string[]
        /** This node's mesh address: listen, advertise and data path all bind it. */
        readonly meshAddress?: string | null
    }) => Effect.Effect<ClusterSnapshot, DockerError, DockerEngine>
    /**
     * Re-founds a LONE single-node cluster on a new address, keeping its state. A cluster founded
     * before the node had a mesh address advertises loopback, which no joiner can dial; a forced new
     * cluster with a new advertise address is the engine's own way to move a manager. Refused for
     * anything but a one-node cluster, where there is no peer to lose.
     */
    readonly reanchorLoneCluster: (
        meshAddress: string
    ) => Effect.Effect<
        void,
        SwarmUnavailable | SwarmTimeout | DockerError,
        DockerEngine
    >
    /** The addresses the managers advertise (`host:2377`), from the engine. */
    readonly managerAddresses: () => Effect.Effect<
        string[],
        DockerError,
        DockerEngine
    >
    /**
     * The platform's typed view of the local swarm, derived entirely from engine probes. When the engine
     * is not in an active cluster only the cheap `info` probe runs (inspect and node list answer 503 on
     * non-manager nodes); the result carries `localNodeState` for callers to gate on.
     */
    readonly getLocalClusterSnapshot: () => Effect.Effect<
        ClusterSnapshot,
        DockerError,
        DockerEngine
    >
    /** Join tokens for onboarding more nodes; null when the engine is not in an active cluster. */
    readonly getJoinTokens: () => Effect.Effect<
        { worker: string; manager: string } | null,
        DockerError,
        DockerEngine
    >
    /** The services labelled with `deployer.deployment_id` = `deploymentId`. */
    readonly listSwarmServicesForDeployment: (
        deploymentId: string
    ) => Effect.Effect<DockerodeServiceSummary[], DockerError, DockerEngine>
    readonly listSwarmNodes: () => Effect.Effect<
        DockerodeNodeSummary[],
        DockerError,
        DockerEngine
    >
    readonly inspectSwarmNode: (
        nodeId: string
    ) => Effect.Effect<DockerodeNodeSummary, DockerError, DockerEngine>
    readonly updateSwarmNodeLabels: (
        nodeId: string,
        version: number,
        labels: Record<string, string>
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /** Sets the engine's scheduling availability: `drain` evicts tasks, `pause` keeps them. */
    readonly updateSwarmNodeAvailability: (
        nodeId: string,
        availability: SwarmNodeAvailability
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /** Promotes or demotes a node. Quorum is the caller's rule, not the engine's. */
    readonly updateSwarmNodeRole: (
        nodeId: string,
        role: SwarmNodeRole
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /** Removes the node from the cluster; an absent node counts as removed. */
    readonly removeSwarmNode: (
        nodeId: string,
        force?: boolean
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /** Makes THIS engine leave the cluster. */
    readonly leaveSwarm: (
        force?: boolean
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /** Sets a swarm service's replica count. */
    readonly scaleSwarmService: (
        serviceId: string,
        replicas: number
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /** Removes a swarm service; an absent service counts as removed. */
    readonly removeSwarmService: (
        serviceId: string
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /** Re-applies the service's previous good spec. */
    readonly rollbackSwarmService: (
        serviceId: string
    ) => Effect.Effect<void, DockerError, DockerEngine>
    /**
     * Waits until the engine reports an active membership. A join is asynchronous: the engine
     * acknowledges it at once but the membership is usable only when the Raft join settles, so the wait
     * lives here once for every caller that joins.
     */
    readonly waitForActiveCluster: () => Effect.Effect<
        ClusterSnapshot,
        SwarmTimeout | DockerError,
        DockerEngine
    >
}

/**
 * The one implementation of `SwarmClusterShape`.
 *
 * A NAMED class rather than an anonymous one assigned to `SwarmCluster.live`: declaration emit
 * cannot describe the private members of an anonymous exported class (TS4094), and the engine
 * handle plus the waiting helpers are genuinely private. The service class below keeps the tag,
 * `live` and `layer`; every member body lives here — nothing is forwarded to a builder.
 */
class SwarmClusterImpl implements SwarmClusterShape {
    private static readonly MESH_PORT = '2377'

    /** The one failure every membership check shares. */
    private unavailable(state: string): SwarmUnavailable {
        return new SwarmUnavailable({
            reason: `docker swarm on this node (state=${state})`,
        })
    }

    assertClusterReady(): Effect.Effect<
        void,
        SwarmUnavailable | DockerError,
        DockerEngine
    > {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            const info = yield* engine.swarmCluster.info()
            if (info.LocalNodeState !== 'active')
                return yield* Effect.fail(this.unavailable(info.LocalNodeState))
        })
    }

    ensureCluster(
        options: SwarmInitOptions
    ): Effect.Effect<
        ClusterSnapshot,
        SwarmUnavailable | SwarmTimeout | DockerError,
        DockerEngine
    > {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            const info = yield* engine.swarmCluster.info()
            if (info.LocalNodeState === 'active')
                return yield* this.getLocalClusterSnapshot()
            if (info.LocalNodeState === 'pending')
                return yield* this.waitForPendingJoin(options)
            if (
                info.LocalNodeState === 'inactive' ||
                info.LocalNodeState === 'locked'
            ) {
                yield* engine.swarmCluster.init(options)
                yield* Effect.logInfo(
                    `Initialized Swarm cluster (advertise=${options.AdvertiseAddr ?? 'default'})`
                )
                return yield* this.getLocalClusterSnapshot()
            }
            return yield* Effect.fail(this.unavailable(info.LocalNodeState))
        })
    }

    joinCluster(options: {
        readonly joinToken: string
        readonly remoteAddrs: string[]
        readonly meshAddress?: string | null
    }): Effect.Effect<ClusterSnapshot, DockerError, DockerEngine> {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            const mesh = options.meshAddress ?? null
            yield* engine.swarmCluster.join({
                RemoteAddrs: options.remoteAddrs,
                JoinToken: options.joinToken,
                ...(mesh === null
                    ? {}
                    : {
                          ListenAddr: `${mesh}:${SwarmClusterImpl.MESH_PORT}`,
                          AdvertiseAddr: `${mesh}:${SwarmClusterImpl.MESH_PORT}`,
                          DataPathAddr: mesh,
                      }),
            })
            return yield* this.getLocalClusterSnapshot()
        })
    }

    reanchorLoneCluster(
        meshAddress: string
    ): Effect.Effect<
        void,
        SwarmUnavailable | SwarmTimeout | DockerError,
        DockerEngine
    > {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            const snapshot = yield* this.getLocalClusterSnapshot()
            if (snapshot.nodeCount > 1 || snapshot.managerCount > 1) {
                return yield* Effect.fail(
                    new SwarmUnavailable({
                        reason: `re-anchoring a ${String(snapshot.nodeCount)}-node cluster (only a lone node may be re-founded)`,
                    })
                )
            }
            yield* engine.swarmCluster.init({
                ForceNewCluster: true,
                ListenAddr: `${meshAddress}:${SwarmClusterImpl.MESH_PORT}`,
                AdvertiseAddr: `${meshAddress}:${SwarmClusterImpl.MESH_PORT}`,
                DataPathAddr: meshAddress,
            })
            yield* this.waitForActiveCluster()
            yield* Effect.logInfo(
                `Re-anchored the lone cluster on its mesh address ${meshAddress}`
            )
        })
    }

    managerAddresses(): Effect.Effect<string[], DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmNodes.list())
        ).pipe(
            Effect.map((nodes) =>
                nodes
                    .map((node) => node.ManagerStatus?.Addr ?? '')
                    .filter((addr) => addr !== '')
            )
        )
    }

    getLocalClusterSnapshot(): Effect.Effect<
        ClusterSnapshot,
        DockerError,
        DockerEngine
    > {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            const info = yield* engine.swarmCluster.info()
            if (info.LocalNodeState !== 'active') return inactiveSnapshot(info)

            const [inspect, nodes] = yield* Effect.all(
                [engine.swarmCluster.inspect(), engine.swarmNodes.list()],
                { concurrency: 'unbounded' }
            )
            const localNode = buildLocalNode(info.NodeID, nodes)
            const leader =
                nodes.find((node) => node.ManagerStatus?.Leader === true) ??
                null
            const now = new Date().toISOString()
            return clusterSnapshotSchema.parse({
                clusterId: inspect.ID.length > 0 ? inspect.ID : null,
                clusterName: inspect.Spec?.Name ?? null,
                localNodeState: info.LocalNodeState,
                controlAvailable: info.ControlAvailable,
                nodeCount: info.Nodes,
                managerCount: info.Managers,
                localNode,
                master: {
                    nodeId: leader?.ID ?? localNode.nodeId,
                    term: 1,
                    electedAt: now,
                    heartbeatAt: now,
                    reason: leader ? 'raft_leader' : 'single_node',
                },
                membership: {
                    nodeId: localNode.nodeId,
                    state: 'active',
                    joinedAt: now,
                },
            })
        })
    }

    getJoinTokens(): Effect.Effect<
        { worker: string; manager: string } | null,
        DockerError,
        DockerEngine
    > {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            const info = yield* engine.swarmCluster.info()
            if (info.LocalNodeState !== 'active') return null
            const inspect = yield* engine.swarmCluster.inspect()
            return inspect.JoinTokens
                ? {
                      worker: inspect.JoinTokens.Worker,
                      manager: inspect.JoinTokens.Manager,
                  }
                : null
        })
    }

    listSwarmServicesForDeployment(
        deploymentId: string
    ): Effect.Effect<DockerodeServiceSummary[], DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmServices.list())
        ).pipe(
            Effect.map((services) =>
                services.filter(
                    (service) =>
                        service.Spec.Labels['deployer.deployment_id'] ===
                        deploymentId
                )
            )
        )
    }

    listSwarmNodes(): Effect.Effect<
        DockerodeNodeSummary[],
        DockerError,
        DockerEngine
    > {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmNodes.list())
        )
    }

    inspectSwarmNode(
        nodeId: string
    ): Effect.Effect<DockerodeNodeSummary, DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmNodes.inspect(nodeId))
        )
    }

    updateSwarmNodeLabels(
        nodeId: string,
        version: number,
        labels: Record<string, string>
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) =>
                engine.swarmNodes.updateLabels(nodeId, version, labels)
            )
        )
    }

    updateSwarmNodeAvailability(
        nodeId: string,
        availability: SwarmNodeAvailability
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return this.updateNodeSpec(nodeId, { availability })
    }

    updateSwarmNodeRole(
        nodeId: string,
        role: SwarmNodeRole
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return this.updateNodeSpec(nodeId, { role })
    }

    removeSwarmNode(
        nodeId: string,
        force = false
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmNodes.remove(nodeId, force))
        )
    }

    leaveSwarm(force = false): Effect.Effect<void, DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmCluster.leave(force))
        )
    }

    scaleSwarmService(
        serviceId: string,
        replicas: number
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) =>
                engine.swarmServices.scale(serviceId, replicas)
            )
        )
    }

    removeSwarmService(
        serviceId: string
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmServices.remove(serviceId))
        )
    }

    rollbackSwarmService(
        serviceId: string
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return DockerEngine.pipe(
            Effect.flatMap((engine) => engine.swarmServices.rollback(serviceId))
        )
    }

    /** Reads the node's current `Version.Index` then applies `change` over its current spec. */
    private updateNodeSpec(
        nodeId: string,
        change: { role?: SwarmNodeRole; availability?: SwarmNodeAvailability }
    ): Effect.Effect<void, DockerError, DockerEngine> {
        return Effect.gen(function* () {
            const engine = yield* DockerEngine
            const node = yield* engine.swarmNodes.inspect(nodeId)
            yield* engine.swarmNodes.updateRoleAvailability(
                nodeId,
                node.Version.Index,
                change
            )
        })
    }

    waitForActiveCluster(): Effect.Effect<
        ClusterSnapshot,
        SwarmTimeout | DockerError,
        DockerEngine
    > {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            for (let attempt = 1; attempt <= JOIN_WAIT_ATTEMPTS; attempt++) {
                const info = yield* engine.swarmCluster.info()
                if (info.LocalNodeState === 'active')
                    return yield* this.getLocalClusterSnapshot()
                if (attempt < JOIN_WAIT_ATTEMPTS)
                    yield* Effect.sleep(JOIN_WAIT_INTERVAL_MS)
            }
            return yield* Effect.fail(
                new SwarmTimeout({
                    waitingFor: 'the swarm cluster to become active',
                    afterMs: JOIN_WAIT_ATTEMPTS * JOIN_WAIT_INTERVAL_MS,
                })
            )
        })
    }

    /** A join the engine accepted but has not settled: poll until it is usable. */
    private waitForPendingJoin(
        options: SwarmInitOptions
    ): Effect.Effect<
        ClusterSnapshot,
        SwarmTimeout | DockerError,
        DockerEngine
    > {
        return Effect.gen({ self: this }, function* () {
            const engine = yield* DockerEngine
            for (let attempt = 1; attempt <= JOIN_WAIT_ATTEMPTS; attempt++) {
                yield* Effect.logInfo(
                    `Waiting for Swarm cluster state to settle (attempt ${String(attempt)})`
                )
                if (attempt > 1) yield* Effect.sleep(JOIN_WAIT_INTERVAL_MS)
                const info = yield* engine.swarmCluster.info()
                if (info.LocalNodeState === 'active')
                    return yield* this.getLocalClusterSnapshot()
                if (info.LocalNodeState === 'inactive') {
                    yield* engine.swarmCluster.init(options)
                    return yield* this.getLocalClusterSnapshot()
                }
            }
            return yield* Effect.fail(
                new SwarmTimeout({
                    waitingFor: 'Swarm cluster state to settle',
                    afterMs: JOIN_WAIT_ATTEMPTS * JOIN_WAIT_INTERVAL_MS,
                })
            )
        })
    }
}

/** Single-node and multi-node cluster bootstrap and state, over the Docker engine. */
export class SwarmCluster extends Context.Service<
    SwarmCluster,
    SwarmClusterShape
>()('swarm/SwarmCluster') {
    /** The implementation: it owns every member body and yields the engine. */
    static readonly live = SwarmClusterImpl

    /** Nothing to wire: each member yields the engine it needs. */
    static readonly layer: Layer.Layer<SwarmCluster> = Layer.succeed(
        SwarmCluster,
        new SwarmCluster.live()
    )
}

const inactiveSnapshot = (info: {
    LocalNodeState: string
    ControlAvailable: boolean
    NodeID: string
}) =>
    clusterSnapshotSchema.parse({
        clusterId: null,
        clusterName: null,
        localNodeState: info.LocalNodeState,
        controlAvailable: info.ControlAvailable,
        nodeCount: 0,
        managerCount: 0,
        localNode: {
            nodeId: info.NodeID.length > 0 ? info.NodeID : 'unknown',
            hostname: '',
            swarmRole: 'none',
            platformRole: 'both',
            isMaster: false,
            isIngress: false,
            availability: 'active',
            capacity: { nanoCpus: null, memoryBytes: null },
            labels: {},
            lastHeartbeatAt: null,
        },
        master: null,
        membership: {
            nodeId: info.NodeID.length > 0 ? info.NodeID : 'unknown',
            state: 'down',
            joinedAt: new Date().toISOString(),
        },
    })

/**
 * THIS node's view within the engine node list. Roles reuse the shared `resolveSwarmNodeRole` (never
 * guess a manager as a worker); the platform role and ingress flag come from the node's own labels,
 * the durable record of that configuration.
 */
const buildLocalNode = (
    nodeId: string,
    nodes: DockerodeNodeSummary[]
): ClusterSnapshot['localNode'] => {
    const self = nodes.find((node) => node.ID === nodeId) ?? null
    const labels = self?.Spec.Labels ?? {}
    return {
        nodeId: nodeId.length > 0 ? nodeId : 'unknown',
        hostname: self?.Description.Hostname ?? '',
        swarmRole: self === null ? 'worker' : resolveSwarmNodeRole(self),
        platformRole: platformRoleFromLabels(labels),
        isMaster: self?.ManagerStatus?.Leader === true,
        isIngress: ingressFromLabels(labels),
        availability:
            self?.Spec.Availability === 'pause' ||
            self?.Spec.Availability === 'drain'
                ? self.Spec.Availability
                : 'active',
        capacity: {
            nanoCpus: self?.Description.Resources?.NanoCPUs ?? null,
            memoryBytes: self?.Description.Resources?.MemoryBytes ?? null,
        },
        labels,
        lastHeartbeatAt: new Date().toISOString(),
    }
}
