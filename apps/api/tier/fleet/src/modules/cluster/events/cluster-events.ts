import { Context, Effect, Exit, PubSub, Stream } from 'effect'

import type {
    ClusterSnapshot,
    SwarmServiceRuntime,
    SwarmTaskRuntime,
} from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    clusterNodeInventoryRowSchema,
    type ClusterMasterView,
    type ClusterNodeInventoryRow,
} from '@deployer/fleet-contracts'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { ClusterNodeInventoryRepositoryShape } from '@deployer/node-state'
import type { CoreEventStreamPoolServiceShape } from '@deployer/shared/core/modules/events/base/index'
import type { SwarmClusterShape, SwarmFleetShape } from '@deployer/swarm'

/** Docker engine event types relevant to swarm cluster state. */
const SWARM_EVENT_TYPES = new Set(['node', 'service', 'task'])

/** The key prefix of this hub's pooled streams, so another domain's stream with the same name cannot collide. */
const STREAM_DOMAIN = 'cluster-swarm'

/** Events that arrive in a burst (a rolling update) cause one refresh, this long after the first of them. */
const REFRESH_WINDOW = '500 millis'

/** How long to wait before looking at the engine's event stream again, after it ended or failed. */
const RECONNECT_DELAY = '5 seconds'

/**
 * A `BehaviorSubject` in Effect terms: the latest value plus a Stream of every value after it.
 *
 * `BehaviorSubject` was five lines of RxJS that the hub only ever used three ways — read `latest`, push a
 * new value, and observe. A `PubSub` covers the observing and this tiny holder covers the rest, which keeps
 * the hub itself free of RxJS without inventing a state-management abstraction.
 */
class Latest<T> {
    /**
     * `replay: 1` IS the BehaviorSubject behaviour: a subscriber that arrives late still receives the
     * most recent value, so the hub's "a subscriber never waits for the first event" guarantee holds
     * without a separate replay step.
     */
    private readonly pubsub = Effect.runSync(PubSub.unbounded<T>({ replay: 1 }))

    constructor(initial: T) {
        Effect.runSync(PubSub.publish(this.pubsub, initial))
    }

    set(next: T): void {
        Effect.runSync(PubSub.publish(this.pubsub, next))
    }

    get stream(): Stream.Stream<T> {
        return Stream.fromPubSub(this.pubsub)
    }
}

/**
 * The cluster page's live state, as streams.
 *
 * It subscribes to Docker's own event stream (not a poll) and keeps the swarm's snapshot, nodes, master, services and tasks
 * current. Every subscriber gets the current state at once and then the changes: the streaming surface stays RxJS, produced
 * here by an Effect service whose lifetime (the first load, the event subscription, its reconnection) is declared in its
 * shape and run by the lifecycle runner.
 */
// The hub's lifecycle yields `DockerEngine` (its refresh reaches the swarm services), so the
// lifecycle shape is parameterised by it.
export type ClusterEventsShape = ServiceLifecycleShape<DockerEngine> & {
    /** The snapshot now, and again on every swarm event. */
    readonly observeSnapshot: () => Stream.Stream<ClusterSnapshot>
    /** The node inventory (every node, or only the active ones). */
    readonly observeNodes: (
        includeDown: boolean
    ) => Stream.Stream<ClusterNodeInventoryRow[]>
    /** The swarm's Raft leader, as the engine reports it, with its term. */
    readonly observeMaster: () => Stream.Stream<ClusterMasterView>
    readonly observeServices: () => Stream.Stream<SwarmServiceRuntime[]>
    /** Tasks, optionally narrowed to one service and/or one node. */
    readonly observeTasks: (
        serviceId?: string,
        nodeId?: string
    ) => Stream.Stream<SwarmTaskRuntime[]>
}

export type ClusterEventsDeps = {
    readonly docker: DockerEngineShape
    readonly cluster: SwarmClusterShape
    readonly fleet: SwarmFleetShape
    readonly inventory: ClusterNodeInventoryRepositoryShape
    readonly pool: CoreEventStreamPoolServiceShape
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/**
 * The cluster page's live state.
 *
 * Stateful on purpose: the subjects ARE the current state every subscriber replays, so the collaborators are constructor
 * arguments (the module passes them) and the lifecycle members cannot ask the Effect context for them.
 */
export class ClusterEvents extends Context.Service<
    ClusterEvents,
    ClusterEventsShape
>()('fleet/ClusterEvents') {
    static readonly live = class ClusterEventsImpl implements ClusterEventsShape {
        private readonly snapshotSubject = new Latest<ClusterSnapshot | null>(
            null
        )
        private readonly nodesSubject = new Latest<ClusterNodeInventoryRow[]>(
            []
        )
        private readonly masterSubject = new Latest<ClusterMasterView>(null)
        private readonly servicesSubject = new Latest<SwarmServiceRuntime[]>([])
        private readonly tasksSubject = new Latest<SwarmTaskRuntime[]>([])

        constructor(private readonly deps: ClusterEventsDeps) {}

        private pooled<T, E, R>(
            key: string,
            factory: () => Stream.Stream<T, E, R>
        ): Stream.Stream<T, E, R> {
            return this.deps.pool.observePooledStream(
                `${STREAM_DOMAIN}:${key}`,
                // A swarm event burst re-reads every subject; an unchanged snapshot is not a
                // new state. `changesWith` keeps every subscriber from re-rendering on the
                // duplicate the hub would otherwise publish.
                () =>
                    factory().pipe(
                        Stream.changesWith(
                            (left, right) =>
                                JSON.stringify(left) === JSON.stringify(right)
                        )
                    ),
                { onError: describe }
            )
        }

        /**
         * The node inventory, decoded into contract rows. It lives in the LOCAL database, so it is valid on a non-swarm node
         * too: it is the one piece of cluster state a compose-managed dev stack legitimately has.
         */
        private readNodes() {
            return this.deps.inventory.list().pipe(
                Effect.map((rows) =>
                    rows.map((row) =>
                        clusterNodeInventoryRowSchema.parse({
                            nodeId: row.nodeId,
                            hostname: row.hostname,
                            swarmRole: row.swarmRole,
                            platformRole: row.platformRole,
                            isMaster: row.isLeader,
                            isIngress: row.isIngress,
                            // The REST list carries these; omitting them made a drained node look
                            // active and its capacity unknown on the stream (CLUSTER-015).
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
            )
        }

        /**
         * Loads every stream's state. A failure is logged and the previous state stays: a half-failed refresh must not blank
         * the page.
         *
         * A NON-SWARM node has nothing to refresh. The plain dev profile is compose-managed and never joins a swarm; the
         * swarm fleet calls THROW there ("This node is not a swarm manager") rather than returning empty, and because this
         * runs on every Docker event that was a continuous error stream that buried real failures. So only the inventory is
         * refreshed.
         */
        private refreshAll(): Effect.Effect<void, never, DockerEngine> {
            const { docker, cluster, fleet } = this.deps
            const subjects = {
                snapshot: this.snapshotSubject,
                nodes: this.nodesSubject,
                master: this.masterSubject,
                services: this.servicesSubject,
                tasks: this.tasksSubject,
            }
            const readNodes = this.readNodes()
            return Effect.gen(function* () {
                if (!(yield* docker.swarmCluster.isActive())) {
                    // The node just left (or lost) the swarm: clearing is the honest state. Leaving
                    // the previous snapshot/services/tasks published made the page describe a
                    // cluster this engine is no longer in.
                    subjects.snapshot.set(null)
                    subjects.services.set([])
                    subjects.tasks.set([])
                    subjects.master.set(null)
                    subjects.nodes.set(yield* readNodes)
                    return
                }

                // Each read settles on its own: one that fails does not stop the others from updating their stream.
                const [snapshot, services, tasks] = yield* Effect.all(
                    [
                        Effect.exit(cluster.getLocalClusterSnapshot()),
                        Effect.exit(fleet.listServices()),
                        Effect.exit(fleet.listTasks()),
                    ],
                    { concurrency: 'unbounded' }
                )
                if (Exit.isSuccess(snapshot))
                    subjects.snapshot.set(snapshot.value)
                if (Exit.isSuccess(services))
                    subjects.services.set(services.value)
                if (Exit.isSuccess(tasks)) subjects.tasks.set(tasks.value)

                subjects.nodes.set(yield* readNodes)

                // The master is derived from the snapshot. `null` is published too: a leader the
                // engine no longer names is a change, not a missing event.
                if (Exit.isSuccess(snapshot)) {
                    const master = snapshot.value.master
                    subjects.master.set(
                        master
                            ? {
                                  nodeId: master.nodeId,
                                  term: master.term,
                                  electedAt: master.electedAt,
                                  heartbeatAt: master.heartbeatAt,
                                  reason: master.reason,
                                  state: 'healthy',
                              }
                            : null
                    )
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Cluster state refresh failed: ${String(cause)}`
                    )
                )
            )
        }

        /** One subscription to the engine's events: a refresh per burst of swarm events, until the stream ends or fails. */
        private watch(): Effect.Effect<void, unknown, DockerEngine> {
            const { docker } = this.deps
            const refresh = this.refreshAll()
            return Effect.clockWith((clock) =>
                Effect.succeed(
                    Math.floor(clock.currentTimeMillisUnsafe() / 1000)
                )
            ).pipe(
                Effect.flatMap((since) =>
                    docker.events.stream({ since }).pipe(
                        Stream.filter(
                            (event) =>
                                event.Type !== undefined &&
                                SWARM_EVENT_TYPES.has(event.Type)
                        ),
                        Stream.tap((event) =>
                            Effect.logDebug(
                                `Swarm event: ${event.Type ?? '?'} ${event.Action ?? '?'} actor=${event.Actor?.ID?.slice(0, 12) ?? '?'}`
                            )
                        ),
                        // One refresh per burst, not per event: rolling updates fire rapidly.
                        Stream.groupedWithin(
                            Number.MAX_SAFE_INTEGER,
                            REFRESH_WINDOW
                        ),
                        Stream.runForEach(() => refresh)
                    )
                )
            )
        }

        /** Once, before the app serves: the first state, so a subscriber never waits for the first event. */
        onModuleInit(): Effect.Effect<void, never, DockerEngine> {
            return this.refreshAll()
        }

        /**
         * For the life of the app, interrupted at shutdown (which releases the engine connection): subscribe, and when the
         * stream ends or fails, say so and look again after a pause.
         */
        run(): Effect.Effect<void, unknown, DockerEngine> {
            const watch = this.watch()
            return Effect.logInfo(
                'Subscribing to the Docker engine event stream for cluster events'
            ).pipe(
                Effect.andThen(
                    Effect.forever(
                        watch.pipe(
                            Effect.catchCause((cause) =>
                                Effect.logError(
                                    `Docker event stream ended: ${String(cause)}`
                                )
                            ),
                            Effect.andThen(Effect.sleep(RECONNECT_DELAY))
                        )
                    )
                )
            )
        }

        observeSnapshot(): Stream.Stream<ClusterSnapshot> {
            return this.pooled('snapshot', () =>
                this.snapshotSubject.stream.pipe(
                    Stream.filter((s): s is ClusterSnapshot => s !== null)
                )
            )
        }

        observeNodes(
            includeDown: boolean
        ): Stream.Stream<ClusterNodeInventoryRow[]> {
            return this.pooled(`nodes:${String(includeDown)}`, () =>
                this.nodesSubject.stream.pipe(
                    Stream.map((rows) =>
                        includeDown
                            ? rows
                            : rows.filter((row) => row.state === 'active')
                    )
                )
            )
        }

        observeMaster(): Stream.Stream<ClusterMasterView> {
            // `null` is a legitimate value (no active cluster): filtering it left a subscriber
            // displaying the previous leader after the node left the swarm.
            return this.pooled('master', () => this.masterSubject.stream)
        }

        observeServices(): Stream.Stream<SwarmServiceRuntime[]> {
            return this.pooled('services', () => this.servicesSubject.stream)
        }

        observeTasks(
            serviceId?: string,
            nodeId?: string
        ): Stream.Stream<SwarmTaskRuntime[]> {
            return this.pooled(
                `tasks:${serviceId ?? '*'}:${nodeId ?? '*'}`,
                () =>
                    this.tasksSubject.stream.pipe(
                        Stream.map((tasks) =>
                            tasks.filter(
                                (task) =>
                                    (serviceId === undefined ||
                                        serviceId === '' ||
                                        task.serviceId === serviceId) &&
                                    (nodeId === undefined ||
                                        nodeId === '' ||
                                        task.nodeId === nodeId)
                            )
                        )
                    )
            )
        }
    }
}
