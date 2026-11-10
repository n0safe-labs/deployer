import { Context, Effect, Layer } from 'effect'

import { DockerEngine, type DockerError } from '@deployer/docker'
import { ClusterNodeRepository } from '@deployer/node-state'

import {
    SwarmBootstrap,
    type SwarmBootstrapPorts,
} from '../bootstrap/swarm-bootstrap'
import { SwarmCluster, type SwarmClusterShape } from '../cluster/swarm-cluster'
import { SwarmHostHooksService } from '../config'
import { SwarmElectionConfigService } from '../config'

import {
    isEligibleAsMaster,
    scoreCandidate,
    selectMasterWinner,
    type MasterCandidateMetrics,
} from './master-scorer'
import { isQuorumIntact, planQuorum } from './quorum-planner'

export const MASTER_CHANGED_EVENT = 'cluster.master-changed'

export type MasterChangedEvent = {
    readonly nodeId: string
    readonly term: number
    readonly electedAt: string
    readonly reason: string
}

/** Seam for pushing leadership changes to consumers (the mesh stream, the UI). */
export type LeadershipEventSink = {
    readonly notifyMasterChanged: (
        event: MasterChangedEvent
    ) => Effect.Effect<void>
}

/** Candidate metrics for scoring. The engine-probe fallback is built in; a mesh-RTT provider plugs in here. */
export type ClusterMetricsProvider = {
    readonly getCandidateMetrics: () => Effect.Effect<
        MasterCandidateMetrics[],
        unknown
    >
}

/** What one election needs from the container, declared once so callers can name it. */
export type SwarmLeadershipPorts =
    | SwarmCluster
    | DockerEngine
    | ClusterNodeRepository
    | SwarmElectionConfigService

export type SwarmLeadershipShape = {
    /** One full election pass. Public so a test drives it directly instead of waiting on intervals. */
    readonly evaluateNow: () => Effect.Effect<
        void,
        unknown,
        SwarmLeadershipPorts
    >
}

/**
 * Master election, watchdog and takeover for the platform's controlling manager.
 *
 * An adaptive evaluation loop (stable or volatile cadence), candidate scoring, odd-quorum planning with
 * a Raft-intactness gate, a single-winner compare-and-set claim, cooldown and a hysteresis threshold
 * (no flapping), master heartbeat refresh with a watchdog grace, step-down when the persisted view says
 * leadership was lost, and audit history plus a `master-changed` notification.
 */
class SwarmLeadershipImpl implements SwarmLeadershipShape {
    private lastTakeoverAt = 0
    private volatile = false

    constructor(
        private readonly hooks: {
            readonly metricsProvider: ClusterMetricsProvider | null
            readonly eventSink: LeadershipEventSink | null
        }
    ) {}

    /** Engine-probe fallback: the managers `docker node ls` reports, local latency 0, no telemetry. */
    // eslint-disable-next-line @typescript-eslint/unbound-method -- never detached; called as a method
    private engineMetrics(
        cluster: SwarmClusterShape
    ): Effect.Effect<MasterCandidateMetrics[], DockerError, DockerEngine> {
        return Effect.gen(function* () {
            const [snapshot, nodes] = yield* Effect.all(
                [cluster.getLocalClusterSnapshot(), cluster.listSwarmNodes()],
                { concurrency: 'unbounded' }
            )
            const localId = snapshot.localNode.nodeId
            return nodes
                .filter((node) => node.Spec.Role === 'manager')
                .map((node): MasterCandidateMetrics => ({
                    nodeId: node.ID,
                    latency: node.ID === localId ? 0 : 0.5,
                    jitter: node.ID === localId ? 0 : 0.1,
                    memoryPressure: 0,
                    cpuHeadroom: 1,
                    stability: 1,
                    isManager: true,
                    isCurrentMaster:
                        node.ID === (snapshot.master?.nodeId ?? null),
                }))
        })
    }

    evaluateNow(): Effect.Effect<void, unknown, SwarmLeadershipPorts> {
        return Effect.fn('SwarmLeadership.evaluateNow')(function* (
            self: SwarmLeadershipImpl
        ) {
            const cluster = yield* SwarmCluster
            const clusterNode = yield* ClusterNodeRepository
            const config = yield* SwarmElectionConfigService
            const { metricsProvider, eventSink } = self.hooks

            const snapshot = yield* cluster.getLocalClusterSnapshot()
            if (snapshot.localNodeState !== 'active') return

            const row = yield* clusterNode.find()
            const currentTerm = row?.masterTerm ?? 0
            const currentMasterId = row?.masterNodeId ?? null
            const currentHeartbeatAt = row?.lastHeartbeatAt
                ? Date.parse(row.lastHeartbeatAt)
                : 0

            if (row?.isMaster && row.masterNodeId === snapshot.localNode.nodeId)
                yield* clusterNode.touchMasterHeartbeat()
            if (
                row?.isMaster &&
                row.masterNodeId !== snapshot.localNode.nodeId
            ) {
                return yield* Effect.logWarning(
                    `Local node believes it is master but persisted master is ${String(row.masterNodeId)} — stepping down`
                )
            }

            const masterStale =
                currentMasterId !== null &&
                currentHeartbeatAt > 0 &&
                Date.now() - currentHeartbeatAt >
                    config.heartbeatTtlMs + config.masterGraceMs

            const candidates = metricsProvider
                ? yield* metricsProvider.getCandidateMetrics()
                : yield* self.engineMetrics(cluster)
            const winner = selectMasterWinner(candidates)
            const reachableManagers = candidates.filter(
                (candidate) => candidate.isManager
            ).length
            const plan = planQuorum(snapshot.nodeCount, snapshot.managerCount)
            if (
                plan.managerCount > 0 &&
                !isQuorumIntact(reachableManagers, plan.managerCount)
            ) {
                self.volatile = true
                return yield* Effect.logError(
                    `Quorum loss detected (reachable ${String(reachableManagers)}/${String(plan.managerCount)} managers) — election paused`
                )
            }
            self.volatile = false

            if (!winner)
                return yield* Effect.logDebug('No eligible master candidate')
            if (winner.nodeId === currentMasterId && !masterStale) return // incumbent healthy

            if (!masterStale && currentMasterId !== null) {
                const incumbent = candidates.find(
                    (candidate) => candidate.nodeId === currentMasterId
                )
                if (incumbent && isEligibleAsMaster(incumbent)) {
                    const delta =
                        scoreCandidate(incumbent) - scoreCandidate(winner)
                    if (delta < config.deltaMaster) {
                        return yield* Effect.logDebug(
                            `Incumbent ${currentMasterId} within hysteresis (delta=${delta.toFixed(3)}) — no takeover`
                        )
                    }
                }
            }
            if (
                Date.now() - self.lastTakeoverAt < config.cooldownMs &&
                self.lastTakeoverAt > 0
            ) {
                return yield* Effect.logDebug(
                    'Within election cooldown — skipping takeover'
                )
            }

            const reason = masterStale
                ? 'master_heartbeat_stale'
                : 'better_candidate'
            if (
                !(yield* clusterNode.claimMaster(
                    winner.nodeId,
                    currentTerm,
                    reason
                ))
            )
                return

            const previous = row?.masterNodeId ?? null
            const durationMs =
                previous && row?.lastHeartbeatAt
                    ? Math.max(0, Date.now() - Date.parse(row.lastHeartbeatAt))
                    : null
            yield* clusterNode.recordMasterHistory(
                winner.nodeId,
                currentTerm + 1,
                reason,
                durationMs
            )
            self.lastTakeoverAt = Date.now()
            const event: MasterChangedEvent = {
                nodeId: winner.nodeId,
                term: currentTerm + 1,
                electedAt: new Date().toISOString(),
                reason,
            }
            yield* Effect.logInfo(
                `Master elected: ${winner.nodeId} (term=${String(event.term)}, reason=${reason}${previous ? `, previous=${previous}` : ''})`
            )
            if (eventSink) yield* eventSink.notifyMasterChanged(event)
        }).call(this, this)
    }

    /**
     * An immediate pass, then one per cadence (shorter while the quorum is in doubt); a failed pass is
     * logged, never fatal.
     */
    get run(): Effect.Effect<void, never, SwarmLeadershipPorts> {
        // `self` is passed as an ARGUMENT, not `Effect.gen({ self })`: the option binds `this`, and a
        // typed `this` parameter collapses `Effect.fn`'s channels, which is what broke the steps in
        // local-initialization. An ordinary parameter keeps inference exact.
        return Effect.fn('SwarmLeadership.run')(function* (
            self: SwarmLeadershipImpl
        ) {
            const config = yield* SwarmElectionConfigService
            const pass = self
                .evaluateNow()
                .pipe(
                    Effect.catch((error: unknown) =>
                        Effect.logError(
                            `Election evaluation failed: ${error instanceof Error ? error.message : String(error)}`
                        )
                    )
                )
            yield* pass
            for (;;) {
                yield* Effect.sleep(
                    self.volatile ? config.evalVolatileMs : config.evalStableMs
                )
                yield* pass
            }
        }).call(this, this)
    }
}

export class SwarmLeadership extends Context.Service<
    SwarmLeadership,
    SwarmLeadershipShape
>()('swarm/SwarmLeadership') {
    /** The implementation: it owns the mutable election state and yields its collaborators. */
    static readonly live = SwarmLeadershipImpl

    /**
     * Runs the election loop for the lifetime of the layer's scope. The package has no timing defaults:
     * the right cadence depends on the fleet's size and network, which only the app knows.
     *
     * The two hooks stay constructor arguments, and only because they are genuine per-instance seams:
     * a nullable metrics provider and a nullable event sink. There is no sensible ambient default for
     * "nobody is listening", so making them services would add two tags whose only value is `null` in
     * every app that does not use them.
     */
    static readonly layer = (hooks: {
        readonly metricsProvider: ClusterMetricsProvider | null
        readonly eventSink: LeadershipEventSink | null
    }): Layer.Layer<SwarmLeadership, never, SwarmLeadershipPorts> =>
        Layer.effect(
            SwarmLeadership,
            Effect.gen(function* () {
                const leadership = new SwarmLeadership.live(hooks)
                yield* Effect.forkScoped(leadership.run)
                return leadership
            })
        )
}

/**
 * The one implementation of `SwarmLeadershipShape`.
 *
 * A NAMED class: this package emits declarations, and TS4094 forbids private members on an anonymous
 * exported class — and the election state (`lastTakeoverAt`, `volatile`) is genuinely private.
 *
 * The state lives here rather than in a closure because it IS per-instance: one election per app, with
 * its own cooldown and its own quorum-doubt flag. Everything else — the cluster view, the node
 * repository, the cadence config — is yielded, so the requirement channels merge the way Effect
 * composes them.
 */

/**
 * What a HOST'S lifecycle runner drives, in the order the platform needs.
 *
 * `onModuleInit` converges the cluster (a no-op when the app opted out); `run` is the election loop,
 * forked only AFTER convergence. Kept structural — no Nest import — so the package stays framework-free
 * and a script can drive the same two steps.
 */
export type SwarmLifecycleShape = {
    readonly onModuleInit: () => Effect.Effect<
        void,
        unknown,
        SwarmBootstrapPorts
    >
    readonly run: () => Effect.Effect<void, unknown, SwarmLeadershipPorts>
}

export class SwarmLifecycle extends Context.Service<
    SwarmLifecycle,
    SwarmLifecycleShape
>()('swarm/Lifecycle') {}

/**
 * `SwarmLeadership` AND `SwarmLifecycle`, from ONE instance, without forking at construction.
 *
 * WHY ONE INSTANCE
 * `SwarmLeadershipImpl` holds the election state (`lastTakeoverAt`, `volatile`). Two instances would
 * mean two cooldowns and two quorum-doubt flags for one cluster, so the loop and the public service must
 * be the same object.
 *
 * WHY NO `forkScoped`
 * `SwarmLeadership.layer` forks `run` when the layer is BUILT. Inside `SwarmLayer` that would start the
 * election before `SwarmBootstrap.onBoot` had converged the cluster, reversing the platform's boot
 * order. Here the loop is a callable the host's lifecycle drives, so the order stays
 * converge-then-elect.
 */
export const SwarmElectionLive: Layer.Layer<
    SwarmLeadership | SwarmLifecycle,
    never,
    | SwarmCluster
    | ClusterNodeRepository
    | SwarmElectionConfigService
    | SwarmBootstrap
    | SwarmBootstrapPorts
    | SwarmHostHooksService
> = Layer.effectContext(
    Effect.gen(function* () {
        const hooks = yield* SwarmHostHooksService
        const bootstrap = yield* SwarmBootstrap
        const leadership = new SwarmLeadership.live({
            metricsProvider: hooks.metricsProvider,
            eventSink: hooks.eventSink,
        })
        return Context.make(SwarmLeadership, {
            // Bound, not passed by reference: `evaluateNow` is a method on the instance and its body
            // reads `this` (the election state).
            evaluateNow: () => leadership.evaluateNow(),
        }).pipe(
            Context.add(SwarmLifecycle, {
                onModuleInit: () => bootstrap.onBoot,
                run: () => leadership.run,
            })
        )
    })
)
