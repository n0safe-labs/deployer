/**
 * AgentRollout — the rolling upgrade of the mesh agent (NET-047).
 *
 * The desired build is one replicated setting (`agent.image`): writing it asks every node's API to replace its own
 * agent, and `planAgentRollout` decides which ONE member goes first. This service is the executor for this node only:
 * it drains (peers stop relaying through the member and its in-flight streams are given a bounded window to finish),
 * replaces the host container, waits for the node door to answer on the new build, and only then publishes the version
 * label that lets the next member start. A new agent that never becomes ready is put back on the image it came from and
 * marked with `deployer.agent-upgrade-failed`, which halts the rollout instead of walking the bad build through the mesh.
 *
 * The swarm GLOBAL mode is left to the engine: its service spec already declares `parallelism: 1`, `stop-first` and
 * `failureAction: rollback`, and this process cannot own the task without a second owner of the socket.
 */

import { Context, Effect, Schedule } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    AGENT_DRAIN_LABEL,
    AGENT_UPGRADE_FAILED_LABEL,
    AGENT_VERSION_LABEL,
    nodeDoorFromEnv,
    type NodeDoorClient,
    type NodeDoorStatus,
} from '@deployer/mesh-client'
import {
    serviceLifecycle,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'
import {
    currentNodeAgentImage,
    declaredPublicAddress,
    ensureNodeAgentContainer,
    isNodeAgentSwarmMode,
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
import {
    ClusterSettings,
    type ClusterSettingsShape,
} from '../cluster-settings/cluster-settings'

import {
    agentDrained,
    agentImageSettingSchema,
    agentMembersOf,
    AGENT_IMAGE_SETTING,
    agentUpgradeVerdict,
    planAgentRollout,
} from './agent-rollout'

function nodeAgentRuntimeOptions(): {
    runtimeEnabled: boolean
    runtimeSocketPath?: string
    runtimeVolume?: string
} {
    const runtimeEnabled = ['true', '1'].includes(
        (process.env.NODE_AGENT_RUNTIME_ENABLED ?? '').trim().toLowerCase()
    )
    const socket = process.env.NODE_AGENT_RUNTIME_SOCKET?.trim() ?? ''
    const volume = process.env.NODE_AGENT_RUNTIME_VOLUME?.trim() ?? ''
    const runtimeSocketPath = socket === '' ? undefined : socket
    const runtimeVolume = volume === '' ? undefined : volume
    return {
        runtimeEnabled,
        ...(runtimeSocketPath === undefined ? {} : { runtimeSocketPath }),
        ...(runtimeVolume === undefined ? {} : { runtimeVolume }),
    }
}

export type AgentRolloutShape = ServiceLifecycleShape & {
    /** One reconcile pass: read the desired build, plan, and replace this node's agent when it is its turn. Never fails. */
    readonly reconcile: () => Effect.Effect<void>
}

export type AgentRolloutOptions = {
    readonly swarmMode: () => unknown
    /** The deployment's own image, used until an operator writes `agent.image`. */
    readonly image: () => string | undefined
    /** How long a drain label is given to reach the other members before the container is replaced. */
    readonly settleMs: number
    /** How long in-flight streams get to finish before the replace proceeds anyway. */
    readonly drainMaxMs: number
    /** How long a replaced agent has to answer on the new build before it is rolled back. */
    readonly verifyTimeoutMs: number
    readonly pollMs: number
    /** This supervisor's own cadence: one reconcile every this many milliseconds. */
    readonly intervalMs: number
    /**
     * The operator's declared public address for this node (`node_network_config`), or null (NET-057). Read on every
     * replace: an agent started without it would drop the declaration the bootstrap put in its env.
     */
    readonly declaredAddress: (nodeId: string) => Effect.Effect<string | null>
    /** Injected by a spec so the phases do not wait on a real clock. */
    readonly sleep: (ms: number) => Promise<void>
}

const DEFAULT_OPTIONS: AgentRolloutOptions = {
    swarmMode: () => undefined,
    image: () => undefined,
    settleMs: 5_000,
    drainMaxMs: 15_000,
    verifyTimeoutMs: 60_000,
    pollMs: 2_000,
    intervalMs: 30_000,
    declaredAddress: () => Effect.succeed(null),
    sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}

export class AgentRollout extends Context.Service<
    AgentRollout,
    AgentRolloutShape
>()('shared/AgentRollout') {
    static readonly live = class AgentRolloutImpl implements AgentRolloutShape {
        private readonly options: AgentRolloutOptions

        constructor(
            private readonly docker: DockerEngineShape,
            private readonly nodeConfig: NodeConfigRepositoryShape,
            private readonly door: NodeDoorClient,
            private readonly cluster: ClusterSettingsShape,
            options: Partial<AgentRolloutOptions> = {}
        ) {
            this.options = { ...DEFAULT_OPTIONS, ...options }
        }

        /** Publish this node's own facts; a merge, so the node id and anything else already set are kept. */
        private label(
            labels: Readonly<Record<string, string>>
        ): Effect.Effect<void> {
            return Effect.promise(() => this.door.labels(labels)).pipe(
                Effect.flatMap((merged) =>
                    merged === null
                        ? Effect.logWarning(
                              'Agent rollout: the node door did not accept this node’s labels'
                          )
                        : Effect.void
                )
            )
        }

        private pause(ms: number): Effect.Effect<void> {
            return Effect.promise(() => this.options.sleep(ms))
        }

        private status(): Effect.Effect<NodeDoorStatus | null> {
            return Effect.promise(() => this.door.status())
        }

        /** Give in-flight calls a bounded window to finish while the drain label propagates. */
        private drain(): Effect.Effect<void> {
            const { settleMs, drainMaxMs, pollMs } = this.options
            return Effect.gen({ self: this }, function* () {
                yield* this.pause(settleMs)
                const deadline = Date.now() + drainMaxMs
                while (Date.now() < deadline) {
                    if (agentDrained(yield* this.status())) return
                    yield* this.pause(pollMs)
                }
                yield* Effect.logWarning(
                    'Agent rollout: in-flight streams outlived the drain window — replacing anyway'
                )
            })
        }

        /** Poll the node door until the replaced agent proves it is ready, or the budget runs out. */
        private waitUntilReady(
            image: string
        ): Effect.Effect<{ readonly ready: boolean; readonly reason: string }> {
            const { verifyTimeoutMs, pollMs } = this.options
            return Effect.gen({ self: this }, function* () {
                const deadline = Date.now() + verifyTimeoutMs
                let reason = 'the node door did not answer'
                while (Date.now() < deadline) {
                    const verdict = agentUpgradeVerdict({
                        status: yield* this.status(),
                        desiredImage: image,
                    })
                    if (verdict.ready) return { ready: true, reason: '' }
                    reason = verdict.reason
                    yield* this.pause(pollMs)
                }
                return { ready: false, reason }
            })
        }

        /** `ensureNodeAgentContainer`, as an Effect that logs a failure instead of stopping the pass. */
        private ensure(
            engine: NodeAgentEngineAdapter,
            image: string,
            declaredAddress: string | null
        ): Effect.Effect<boolean> {
            return Effect.tryPromise({
                try: (signal) => {
                    signal.throwIfAborted()
                    const result = await(
                        ensureNodeAgentContainer(engine, {
                            image,
                            declaredAddress,
                            ...nodeAgentRuntimeOptions(),
                        })
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: (cause) => cause,
            }).pipe(
                Effect.map(() => true),
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Agent rollout: could not run ${image}: ${String(cause)}`
                    ).pipe(Effect.as(false))
                )
            )
        }

        private upgradeSelf(
            image: string,
            nodeId: string
        ): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                if (isNodeAgentSwarmMode(this.options.swarmMode())) {
                    yield* Effect.logDebug(
                        `Agent rollout: the swarm owns this node's agent; its service spec updates it to ${image} one node at a time`
                    )
                    return
                }
                const engine = new NodeAgentEngineAdapter(this.docker)
                const previous = yield* Effect.tryPromise(() =>
                    currentNodeAgentImage(engine)
                ).pipe(Effect.catchCause(() => Effect.succeed(null)))
                if (previous === null) {
                    // No container of ours to replace. The bootstrap owns creating one (it has the image and the node's
                    // env); a rollout only ever swaps an agent that is already running.
                    return
                }
                // NET-057: carry the declared address through the replacement, and the rollback: an agent recreated
                // without it stops advertising the operator's public address until the next bootstrap pass.
                const declaredAddress =
                    yield* this.options.declaredAddress(nodeId)

                yield* Effect.logInfo(
                    `Agent rollout: replacing this node's agent with ${image} (was ${previous})`
                )
                yield* this.label({ [AGENT_DRAIN_LABEL]: 'true' })
                yield* this.drain()

                const installed = yield* this.ensure(
                    engine,
                    image,
                    declaredAddress
                )
                const verdict = installed
                    ? yield* this.waitUntilReady(image)
                    : { ready: false, reason: 'the container did not start' }

                if (verdict.ready) {
                    yield* this.label({
                        [AGENT_VERSION_LABEL]: image,
                        [AGENT_UPGRADE_FAILED_LABEL]: '',
                        [AGENT_DRAIN_LABEL]: '',
                    })
                    yield* Effect.logInfo(
                        `Agent rollout: this node's agent now runs ${image}`
                    )
                    return
                }

                yield* Effect.logError(
                    `Agent rollout: ${image} did not become ready (${verdict.reason}); rolling back`
                )
                if (previous !== image) {
                    if (yield* this.ensure(engine, previous, declaredAddress)) {
                        yield* this.waitUntilReady(previous)
                    }
                }
                yield* this.label({
                    [AGENT_UPGRADE_FAILED_LABEL]: image,
                    [AGENT_DRAIN_LABEL]: '',
                    [AGENT_VERSION_LABEL]: previous,
                })
            })
        }

        reconcile(): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const node = yield* this.nodeConfig.find()
                if (node?.setupState !== 'setup_done') return

                const desired = yield* this.cluster.read(
                    AGENT_IMAGE_SETTING,
                    agentImageSettingSchema,
                    this.options.image() ?? ''
                )
                const view = yield* Effect.promise(() => this.door.view())
                if (view === null) return

                const decision = planAgentRollout({
                    desiredImage: desired,
                    members: agentMembersOf(view),
                    selfNodeId: node.nodeId,
                })
                if (decision.kind === 'halted') {
                    yield* Effect.logWarning(
                        `Agent rollout halted: ${decision.nodeId} recorded a failed upgrade to ${decision.image}; write a different ${AGENT_IMAGE_SETTING} to retry`
                    )
                    return
                }
                if (decision.kind === 'upgrade-self') {
                    yield* this.upgradeSelf(decision.image, node.nodeId)
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Agent rollout pass failed: ${String(cause)}`
                    )
                )
            )
        }

        run(): Effect.Effect<void> {
            return this.reconcile().pipe(
                Effect.repeat(Schedule.spaced(this.options.intervalMs)),
                Effect.asVoid
            )
        }
    }

    /** The factory, as Nest wires it: this node's door, its cluster store, and the Docker engine that owns the agent. */
    static readonly provider = {
        provide: AgentRollout,
        useFactory: (
            docker: DockerEngineShape,
            env: EnvService,
            cluster: ClusterSettingsShape,
            nodeConfig: NodeConfigRepositoryShape,
            nodeNetworkConfigs:
                NodeNetworkConfigRepositoryShape | null | undefined
        ) =>
            new AgentRollout.live(
                docker,
                nodeConfig,
                nodeDoorFromEnv(env),
                cluster,
                {
                    swarmMode: () => env.get('NODE_AGENT_SWARM_MODE'),
                    image: () => env.get('NODE_AGENT_IMAGE'),
                    declaredAddress: (nodeId) =>
                        nodeNetworkConfigs == null
                            ? Effect.succeed(null)
                            : nodeNetworkConfigs.findByNodeId(nodeId).pipe(
                                  Effect.map((row) =>
                                      declaredPublicAddress(row)
                                  ),
                                  Effect.catchCause(() => Effect.succeed(null))
                              ),
                }
            ),
        inject: [
            DockerEngine,
            EnvService,
            ClusterSettings,
            NodeConfigRepository,
            // Optional: a service that does not load the reachability module never creates the agent anyway.
            { token: NodeNetworkConfigRepository, optional: true },
        ],
    }
}

export const agentRolloutLifecycle = () => serviceLifecycle(AgentRollout)
