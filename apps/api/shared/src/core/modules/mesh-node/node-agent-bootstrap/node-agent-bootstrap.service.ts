/**
 * NodeAgentBootstrapService — make sure the node the API runs on has its agent, and keep it that way.
 *
 * Setup starts the agent on a fresh install. This covers the other cases: a node installed before the mesh existed, a
 * node whose agent container was removed, and — since NET-047 — a node whose agent is still running but no longer
 * answers its node door. It runs once at boot and then every half minute, best-effort: the API never fails to start over
 * it, because every consumer of the agent already degrades to "local only" without one.
 *
 * Once the node is in a cluster it publishes its platform node id as a member label (`deployer.node-id`) and the build its
 * agent reports (`deployer.agent-version`), so the Network pages can tell which mesh member is which node, and a rolling
 * upgrade can tell which members still run the old build.
 */

import { createConnection } from 'node:net'

import { Context, Effect, Schedule } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    AGENT_UPGRADE_FAILED_LABEL,
    AGENT_VERSION_LABEL,
    isAgentDraining,
    NODE_DOOR_SOCKET_ENV,
    NODE_ID_LABEL,
    nodeDoor,
    type NodeDoorClient,
} from '@deployer/mesh-client'
import {
    serviceLifecycle,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'
import {
    declaredPublicAddress,
    ensureNodeAgentContainer,
    isNodeAgentSwarmMode,
    NODE_AGENT_CONTAINER_NAME,
    NodeAgentEngineAdapter,
} from '@deployer/node-agent-container'
import {
    NodeConfigRepository,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'

import { EnvService } from '../../../../config/env/env.module'
import {
    NodeNetworkConfigRepository,
    type NodeNetworkConfigRepositoryShape,
} from '../../reachability/repositories/node-network-config.repository'

import { AGENT_IMAGE_SETTING, agentImageSettingSchema } from '../agent-rollout/agent-rollout'
import { ClusterSettings, type ClusterSettingsShape } from '../cluster-settings/cluster-settings'

export type NodeAgentBootstrapShape = ServiceLifecycleShape & {
    /** Ensure the node's agent once; resolves with what happened. Never fails: every step is best-effort and logged. */
    readonly ensure: () => Effect.Effect<void>
}

/** shortcut: matches the daemon error text, so a rewording of it brings the warning back; upgrade when the engine error carries a code. */
export function isDockerSocketMissing(message: string): boolean {
    return message.includes('ENOENT') && message.includes('docker.sock')
}

/**
 * The door's call deadline.
 *
 * The client's default is one second, which was shorter than the agent's own startup
 * (and than a busy node's event loop) — the supervision pass therefore declared a
 * starting agent dead and restarted it. Ten seconds covers a slow start without
 * holding the half-minute pass for long.
 */
export const NODE_DOOR_PROBE_TIMEOUT_MS = 10_000

/** How many consecutive unanswered passes before a restart counts as warranted. */
export const DOOR_FAILURES_BEFORE_RESTART = 3

/** The classification probe after a failed door call is a socket connect, not a full RPC. */
const DOOR_CLASSIFY_TIMEOUT_MS = 2_000

/** Why a socket-level probe failed, in the terms an operator needs to fix it. */
export type DoorProbeFailure = 'timeout' | 'refused' | 'missing' | 'unreachable'

/** Map a `net` connection error to the one sentence the restart log carries. */
export function classifyDoorProbeError(error: unknown): DoorProbeFailure {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code)
            : ''
    if (code === 'ETIMEDOUT') return 'timeout'
    if (code === 'ECONNREFUSED') return 'refused'
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing'
    return 'unreachable'
}

/**
 * Probe the door's unix socket after its RPC did not answer.
 *
 * The client collapses every failure to `null`, so the reason (a timeout while the
 * agent is busy versus a refused/stale socket) is lost by the time the supervisor
 * sees it. A bare connect recovers that distinction for the log.
 */
function probeDoorSocket(
    socketPath: string,
    timeoutMs: number
): Promise<DoorProbeFailure> {
    return new Promise((resolve) => {
        const socket = createConnection(socketPath)
        let settled = false
        const finish = (failure: DoorProbeFailure) => {
            if (settled) return
            settled = true
            socket.destroy()
            resolve(failure)
        }
        socket.setTimeout(timeoutMs, () => {
            finish('timeout')
        })
        // A listener accepted the socket, yet the door call still timed out: report
        // the same deadline the caller waited on rather than inventing a new state.
        socket.once('connect', () => {
            finish('timeout')
        })
        socket.once('error', (error) => {
            finish(classifyDoorProbeError(error))
        })
    })
}

function describeDoorFailure(failure: DoorProbeFailure): string {
    switch (failure) {
        case 'timeout':
            return `timed out (no answer within ${String(NODE_DOOR_PROBE_TIMEOUT_MS)} ms)`
        case 'refused':
            return 'ECONNREFUSED (the socket exists but nothing listens on it)'
        case 'missing':
            return 'socket file missing (ENOENT — is the node-agent run volume mounted?)'
        case 'unreachable':
            return 'socket unreachable'
    }
}

/**
 * Whether THIS process converges and supervises the agent container (`NODE_AGENT_SUPERVISE`, default on).
 *
 * The launcher lives in a shared module that any tier importing the swarm or edge modules gets, so without a switch
 * every such tier becomes an owner, and several owners only agree while each computes a byte-identical container spec;
 * the first difference makes them replace each other's agent forever. A deployment that wants ONE owner sets
 * `NODE_AGENT_SUPERVISE=false` on the others: they still read the agent's door, they just never touch the container.
 */
export function supervisesNodeAgent(
    env: NodeJS.ProcessEnv = process.env
): boolean {
    return (env.NODE_AGENT_SUPERVISE ?? '').trim().toLowerCase() !== 'false'
}

export class NodeAgentBootstrap extends Context.Service<
    NodeAgentBootstrap,
    NodeAgentBootstrapShape
>()('shared/NodeAgentBootstrap') {
    /**
     * Collaborators are constructor arguments: the shape's members are all
     * lifecycle or fail-free, so nothing is yielded at call time.
     */
    static readonly live = class NodeAgentBootstrapImpl implements NodeAgentBootstrapShape {
        constructor(
            private readonly docker: DockerEngineShape,
            private readonly nodeConfig: NodeConfigRepositoryShape,
            /**
             * `node_network_config` in the global database: the operator's declared public address (NET-057). Absent in
             * a service that does not load the reachability module (a project/identity process never owns the agent).
             */
            private readonly nodeNetworkConfigs: NodeNetworkConfigRepositoryShape | null,
            private readonly door: NodeDoorClient,
            /** The cluster store: `agent.image` is the build every node's agent should run (NET-047). */
            private readonly cluster: ClusterSettingsShape,
            /** `NODE_AGENT_SWARM_MODE`, `NODE_AGENT_IMAGE` and the door socket path, read when needed. */
            private readonly settings: {
                readonly swarmMode: () => unknown
                readonly image: () => string | undefined
                readonly doorSocket: () => string | undefined
            }
        ) {}

        /** Logged once per process, not once per supervision pass. */
        private warnedSwarmMode = false
        private loggedHealthy = false
        /** Declared addresses already reported as not advertised: one warning per address, not one per pass. */
        private readonly warnedDeclared = new Set<string>()
        /** A restart is a last resort: at most one per this window, so a permanently broken agent is not a restart loop. */
        private lastRestartAt = 0
        /** Consecutive unanswered door probes; one answer clears the run. */
        private consecutiveDoorFailures = 0
        /** When the current run of missed probes began, for the recovery log. */
        private firstDoorMissAt = 0
        private static readonly RESTART_EVERY_MS = 120_000
        private static readonly SUPERVISE_EVERY_MS = 30_000

        /** Labels this node's roster entry with its platform node id and the build its agent reports. Best-effort. */
        private labelNode(
            nodeId: string,
            version: string
        ): Effect.Effect<void, unknown> {
            const { door } = this
            const labels: Record<string, string> =
                version === ''
                    ? { [NODE_ID_LABEL]: nodeId }
                    : {
                          [NODE_ID_LABEL]: nodeId,
                          [AGENT_VERSION_LABEL]: version,
                      }
            return Effect.promise(() => door.labels(labels)).pipe(
                Effect.flatMap((labelled) =>
                    labelled === null
                        ? Effect.logWarning(
                              'Mesh agent label write failed: the node door did not answer'
                          )
                        : Effect.logInfo(
                              `Mesh member labelled with node id ${nodeId}${version === '' ? '' : ` on ${version}`}`
                          )
                )
            )
        }

        /**
         * The public address this node's operator declared (`node_network_config`), or null (NET-057).
         *
         * Best-effort: the pass also runs before the global database is ready on a fresh install, and a node with no
         * declaration simply keeps its LAN and STUN candidates.
         */
        private declaredAddress(nodeId: string): Effect.Effect<string | null> {
            const rows = this.nodeNetworkConfigs
            if (rows === null) return Effect.succeed(null)
            return rows.findByNodeId(nodeId).pipe(
                Effect.map((row) => declaredPublicAddress(row)),
                Effect.catchCause(() => Effect.succeed(null))
            )
        }

        private ensureAgent(): Effect.Effect<void, unknown> {
            const { docker, nodeConfig, door, settings, cluster } = this
            return Effect.gen({ self: this }, function* () {
                const node = yield* nodeConfig.find()
                if (node?.setupState !== 'setup_done') return

                // NET-057: the operator's declared public address is what makes a public-IP node advertise something a
                // peer can dial. It is read on every pass, so writing it replaces the container (the env differs) and
                // clearing it puts the node back on its LAN/STUN candidates.
                const declaredAddress = isNodeAgentSwarmMode(
                    settings.swarmMode()
                )
                    ? null
                    : yield* this.declaredAddress(node.nodeId)

                // NODE_AGENT_SWARM_MODE=true: the swarm runs the agent as a GLOBAL service. Creating the host
                // container too would give the socket and the `deployer-mesh` interface a second owner, so only
                // the door is read here.
                if (isNodeAgentSwarmMode(settings.swarmMode())) {
                    if (!this.warnedSwarmMode) {
                        this.warnedSwarmMode = true
                        yield* Effect.logInfo(
                            "NODE_AGENT_SWARM_MODE=true — the swarm owns this node's mesh agent; not creating the host container"
                        )
                    }
                } else {
                    // `agent.image` is the mesh-wide desired build; the deployment's own image is only the default.
                    // Reading it here and in the rollout is what keeps this pass from reverting a rollout's upgrade.
                    const image = yield* cluster.read(
                        AGENT_IMAGE_SETTING,
                        agentImageSettingSchema,
                        settings.image() ?? ''
                    )
                    if (image === '') {
                        yield* Effect.logWarning(
                            'No mesh agent image: set NODE_AGENT_IMAGE or write the agent.image cluster setting'
                        )
                        return
                    }
                    // A failed rollout recorded this image on this node: it was rolled back on purpose. Converging to it
                    // here would retry the bad build every pass, which is exactly what the failure mark prevents.
                    if (
                        (yield* this.selfLabels())[
                            AGENT_UPGRADE_FAILED_LABEL
                        ] === image
                    ) {
                        yield* Effect.logWarning(
                            `Mesh agent stays where it is — upgrading to ${image} failed on this node; write another ${AGENT_IMAGE_SETTING} to retry`
                        )
                        return
                    }
                    const outcome = yield* Effect.promise(() =>
                        ensureNodeAgentContainer(
                            new NodeAgentEngineAdapter(docker),
                            {
                                image,
                                declaredAddress,
                            }
                        )
                    )
                    if (outcome !== 'running')
                        yield* Effect.logInfo(
                            `Mesh agent ${outcome} on this node`
                        )
                }

                const status = yield* Effect.promise(() => door.status())
                if (status === null) {
                    yield* Effect.logWarning(
                        `Mesh agent started but its node door is not visible at ${settings.doorSocket() ?? '(unset NODE_AGENT_SOCKET)'} — is the run volume mounted into the API?`
                    )
                    return
                }
                if (!this.loggedHealthy) {
                    this.loggedHealthy = true
                    yield* Effect.logInfo(
                        `Mesh agent answered: ${status.agentId} — interface ${status.interfaceUp ? 'up' : 'down'}, build ${status.version ?? '(undeclared)'}`
                    )
                }

                // NET-057: a declared address the agent refuses (it is neither on this host nor the address STUN sees) is
                // not advertised. Say so once, naming both: an operator who expected that address is looking at the
                // wrong network page otherwise.
                if (
                    declaredAddress !== null &&
                    status.declaredAddressInUse === false &&
                    !this.warnedDeclared.has(declaredAddress)
                ) {
                    this.warnedDeclared.add(declaredAddress)
                    yield* Effect.logWarning(
                        `Declared public address ${declaredAddress} is not advertised by this node's agent (endpoint ${status.endpoint ?? '(none)'}): the address does not belong to this node — fix or clear it, or set MESH_STUN_SERVERS so the agent can confirm it`
                    )
                }

                // A lone node founds its own mesh; on a multi-node swarm a down interface means the node cannot
                // reach its peers, which is an operator problem, not something this process can fix by founding a
                // second network.
                if (!status.interfaceUp) {
                    const nodes = yield* docker.swarmNodes
                        .list()
                        .pipe(Effect.orElseSucceed(() => []))
                    if (nodes.length > 1) {
                        yield* Effect.logWarning(
                            `This node shares a ${String(nodes.length)}-node swarm but its mesh interface is down — check its agent (see "Upgrading an existing cluster" in docs/edge-mesh-architecture.md)`
                        )
                    }
                }

                yield* this.labelNode(node.nodeId, status.version ?? '')
            })
        }

        /** Ensure the node's agent once; resolves with what happened. Never fails: every step is best-effort and logged. */
        ensure(): Effect.Effect<void> {
            if (!supervisesNodeAgent()) return Effect.void
            return this.ensureAgent().pipe(
                Effect.catchCause((cause) => {
                    const message = String(cause)
                    // A service without the Docker socket (project, identity, health) cannot own the agent by
                    // design: fleet and runtime do. Warning there on every boot reads as a fault and is not one.
                    return isDockerSocketMissing(message)
                        ? Effect.logDebug(
                              `Mesh agent not ensured here, no Docker engine in this service: ${message}`
                          )
                        : Effect.logWarning(
                              `Mesh agent not ensured: ${message}`
                          )
                })
            )
        }

        /**
         * One supervision pass: converge the agent, then restart it when it is running but no longer answers its door.
         *
         * A restart is the only thing this can do about a hung process — the interface and its keys live in the kernel, so
         * a restart keeps the mesh address. It is throttled and skipped while a rollout has the member draining (the
         * rollout owns that replacement and is already waiting for readiness).
         */
        supervise(): Effect.Effect<void> {
            if (!supervisesNodeAgent()) return Effect.void
            return Effect.gen({ self: this }, function* () {
                yield* this.ensure()
                if (isNodeAgentSwarmMode(this.settings.swarmMode())) return
                const socketPath =
                    this.settings.doorSocket() ??
                    '(unset NODE_AGENT_SOCKET)'
                const status = yield* Effect.promise(() => this.door.status())
                if (status !== null) {
                    if (this.consecutiveDoorFailures > 0) {
                        const misses = this.consecutiveDoorFailures
                        const downtimeMs =
                            this.firstDoorMissAt === 0
                                ? 0
                                : Date.now() - this.firstDoorMissAt
                        this.consecutiveDoorFailures = 0
                        this.firstDoorMissAt = 0
                        yield* Effect.logInfo(
                            `Agent supervision: door answered again at ${socketPath} after ${String(misses)} missed probe(s) (down ~${String(downtimeMs)} ms)`
                        )
                    }
                    return
                }

                // One unanswered probe is a busy agent, not a dead one. Only a run of
                // misses justifies the restart, and a dip below the budget logs WARN
                // with the probed cause and the next pass's cadence.
                this.consecutiveDoorFailures += 1
                const misses = this.consecutiveDoorFailures
                if (misses === 1) this.firstDoorMissAt = Date.now()
                const failure = yield* Effect.promise(() =>
                    this.doorFailureReason()
                )
                if (misses < DOOR_FAILURES_BEFORE_RESTART) {
                    yield* Effect.logWarning(
                        `Agent supervision: door did not answer (${String(misses)}/${String(DOOR_FAILURES_BEFORE_RESTART)}) at ${socketPath}; cause: ${failure}; retry: next supervision pass in ${String(NodeAgentBootstrapImpl.SUPERVISE_EVERY_MS)} ms; not restarting yet`
                    )
                    return
                }

                const now = Date.now()
                const sinceRestart = now - this.lastRestartAt
                if (sinceRestart < NodeAgentBootstrapImpl.RESTART_EVERY_MS) {
                    yield* Effect.logInfo(
                        `Agent supervision: restart skipped for ${NODE_AGENT_CONTAINER_NAME} at ${socketPath} — reason=throttled (${String(misses)}/${String(DOOR_FAILURES_BEFORE_RESTART)} misses, ${String(sinceRestart)} ms since last restart, throttle ${String(NodeAgentBootstrapImpl.RESTART_EVERY_MS)} ms; cause: ${failure})`
                    )
                    return
                }
                if (yield* this.isDrainingSelf()) {
                    yield* Effect.logInfo(
                        `Agent supervision: restart skipped for ${NODE_AGENT_CONTAINER_NAME} at ${socketPath} — reason=draining (${String(misses)}/${String(DOOR_FAILURES_BEFORE_RESTART)} misses, rollout owns the replacement; cause: ${failure})`
                    )
                    return
                }
                const info = yield* this.docker.containers
                    .inspect(NODE_AGENT_CONTAINER_NAME)
                    .pipe(Effect.catchCause(() => Effect.succeed(null)))
                if (!info?.State.Running) {
                    yield* Effect.logInfo(
                        `Agent supervision: restart skipped for ${NODE_AGENT_CONTAINER_NAME} at ${socketPath} — reason=${info === null ? 'container-missing' : 'container-not-running'} (${String(misses)}/${String(DOOR_FAILURES_BEFORE_RESTART)} misses; cause: ${failure})`
                    )
                    return
                }
                // A container that just started is still opening its socket: that is a boot, not a hang.
                const startedAt = Date.parse(info.State.StartedAt)
                const minAgeMs = NodeAgentBootstrapImpl.RESTART_EVERY_MS / 2
                if (!Number.isFinite(startedAt)) {
                    yield* Effect.logInfo(
                        `Agent supervision: restart skipped for ${NODE_AGENT_CONTAINER_NAME} at ${socketPath} — reason=start-time-unknown (${String(misses)}/${String(DOOR_FAILURES_BEFORE_RESTART)} misses; cause: ${failure})`
                    )
                    return
                }
                if (now - startedAt < minAgeMs) {
                    yield* Effect.logInfo(
                        `Agent supervision: restart skipped for ${NODE_AGENT_CONTAINER_NAME} at ${socketPath} — reason=young-container (${String(misses)}/${String(DOOR_FAILURES_BEFORE_RESTART)} misses, age ${String(now - startedAt)} ms < ${String(minAgeMs)} ms; cause: ${failure})`
                    )
                    return
                }

                this.lastRestartAt = now
                yield* Effect.logWarning(
                    `Agent supervision: the agent runs but its door does not answer at ${socketPath} (${String(misses)}/${String(DOOR_FAILURES_BEFORE_RESTART)}) — ${failure}; restarting ${NODE_AGENT_CONTAINER_NAME}`
                )
                yield* this.docker.containers.restart(NODE_AGENT_CONTAINER_NAME)
                this.consecutiveDoorFailures = 0
                this.firstDoorMissAt = 0
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Agent supervision pass failed: ${String(cause)}`
                    )
                )
            )
        }

        /**
         * Why the door did not answer, for the restart log.
         *
         * The client reports every failure as `null`, so this classifies the socket
         * itself: a timeout means the agent is listening but too slow, ECONNREFUSED a
         * stale socket, ENOENT a missing mount. That is the difference between "raise
         * the deadline / check load" and "fix the volume".
         */
        private doorFailureReason(): Promise<string> {
            const socketPath = this.settings.doorSocket()
            if (socketPath === undefined || socketPath === '')
                return Promise.resolve('NODE_AGENT_SOCKET is unset')
            return probeDoorSocket(socketPath, DOOR_CLASSIFY_TIMEOUT_MS).then(
                (failure) => describeDoorFailure(failure)
            )
        }

        /** This node's own roster labels: what the API published about it, as the agent stores them. */
        private selfLabels(): Effect.Effect<Record<string, string>> {
            return Effect.promise(() => this.door.view()).pipe(
                Effect.map((view) =>
                    view === null ? {} : { ...view.self.labels }
                ),
                Effect.catchCause(() => Effect.succeed({}))
            )
        }

        /** Whether this node's own roster entry says a rollout is replacing its agent. */
        private isDrainingSelf(): Effect.Effect<boolean> {
            return this.selfLabels().pipe(
                Effect.map((labels) => isAgentDraining(labels))
            )
        }

        /** The supervisor: one pass now, then every half minute until the process stops. */
        run(): Effect.Effect<void> {
            return this.supervise().pipe(
                Effect.repeat(
                    Schedule.spaced(NodeAgentBootstrapImpl.SUPERVISE_EVERY_MS)
                ),
                Effect.asVoid
            )
        }
    }

    /** The factory, as Nest wires it: the node's door, built from the environment. */
    static readonly provider = {
        provide: NodeAgentBootstrap,
        useFactory: (
            docker: DockerEngineShape,
            env: EnvService,
            nodeConfig: NodeConfigRepositoryShape,
            cluster: ClusterSettingsShape,
            nodeNetworkConfigs:
                NodeNetworkConfigRepositoryShape | null | undefined
        ) => {
            const socketPath = env.get(NODE_DOOR_SOCKET_ENV)
            const door =
                typeof socketPath === 'string' && socketPath !== ''
                    ? nodeDoor({
                          socketPath,
                          timeoutMs: NODE_DOOR_PROBE_TIMEOUT_MS,
                      })
                    : nodeDoor({ timeoutMs: NODE_DOOR_PROBE_TIMEOUT_MS })
            return new NodeAgentBootstrap.live(
                docker,
                nodeConfig,
                nodeNetworkConfigs ?? null,
                door,
                cluster,
                {
                    swarmMode: () => env.get('NODE_AGENT_SWARM_MODE'),
                    image: () => env.get('NODE_AGENT_IMAGE'),
                    doorSocket: () => env.get(NODE_DOOR_SOCKET_ENV),
                }
            )
        },
        inject: [
            DockerEngine,
            EnvService,
            NodeConfigRepository,
            ClusterSettings,
            // Optional: a service that does not load the reachability module never creates the agent anyway.
            { token: NodeNetworkConfigRepository, optional: true },
        ],
    }
}

export const nodeAgentBootstrapLifecycle = () =>
    serviceLifecycle(NodeAgentBootstrap)
