import { Context, Effect, Fiber, Layer } from 'effect'

import {
    SupervisorEventBus,
    type SupervisorEventBusShape,
} from '../events/event-bus'

import {
    convergeAll,
    DEGRADED_RETRY_INTERVAL_MS,
    everyInterval,
    logStateTransitions,
    RECONCILE_SWEEP_INTERVAL_MS,
    retryDegraded,
} from './drift-control'
import {
    DEFAULT_REGISTRATION_WAIT_MS,
    SupervisorRegistryImpl,
    type SupervisorRegistryShape,
} from './registry'

import type { HealthSnapshot } from '../supervisor/spec'
import type { SupervisorState } from '../supervisor/state'
import type { AnySupervisor } from '../supervisor/supervisor'

export type SupervisorOrchestratorShape = SupervisorRegistryShape & {
    /** A registered supervisor `predicate` accepts, waiting for it to register if need be. */
    readonly getMatching: (
        predicate: (supervisor: AnySupervisor) => boolean,
        options?: { timeoutMs?: number }
    ) => Effect.Effect<AnySupervisor | null>
    /** A registered supervisor by id, waiting for it to register if need be. */
    readonly getById: (
        supervisorId: string,
        options?: { timeoutMs?: number }
    ) => Effect.Effect<AnySupervisor | null>
    /** Converges every registered supervisor in parallel, each failure isolated; the state each ended in. */
    readonly ensureAll: Effect.Effect<Map<string, SupervisorState>>
    /** Converges one supervisor now; null when there is none by that id. */
    readonly convergeNow: (
        supervisorId: string
    ) => Effect.Effect<SupervisorState | null>
    /** The supervisors whose last convergence failed. The app never stops for one: health and events surface it. */
    readonly degraded: Effect.Effect<AnySupervisor[]>
    /** Every supervisor's health, probed in parallel, each published as a `health-snapshot` event. */
    readonly healthOfAll: Effect.Effect<HealthSnapshot<unknown>[]>
    /**
     * Converges everything once, then keeps correcting drift: degraded supervisors are retried and
     * every supervisor is converged again on a slower cadence. Returns a handle that stops both loops.
     */
    readonly startDriftControl: Effect.Effect<{
        readonly stop: Effect.Effect<void>
    }>
}

/**
 * The one implementation of `SupervisorOrchestratorShape`.
 *
 * A NAMED class: declaration emit cannot describe the private members of an anonymous exported
 * class (TS4094), and this package emits declarations.
 *
 * It EXTENDS the registry implementation rather than holding one. The shape is
 * `SupervisorRegistryShape & {…}` — the orchestrator IS the registry plus drift control, both
 * operating on the same map — so inheritance states that directly: `register`, `list`, `has`,
 * `get`, `find` and `awaitMatch` are inherited, not re-forwarded, and there is exactly one map.
 */
class SupervisorOrchestratorImpl
    extends SupervisorRegistryImpl
    implements SupervisorOrchestratorShape
{
    private readonly intervals: {
        readonly degradedRetryMs?: number
        readonly reconcileSweepMs?: number
    }
    private readonly lastHealth = new Map<string, string>()

    constructor(
        bus?: SupervisorEventBusShape,
        intervals: {
            degradedRetryMs?: number
            reconcileSweepMs?: number
        } = {}
    ) {
        super(bus)
        this.intervals = intervals
    }

    getMatching(
        predicate: (supervisor: AnySupervisor) => boolean,
        options: { timeoutMs?: number } = {}
    ): Effect.Effect<AnySupervisor | null> {
        return this.awaitMatch(
            predicate,
            options.timeoutMs ?? DEFAULT_REGISTRATION_WAIT_MS
        )
    }

    getById(
        supervisorId: string,
        options: { timeoutMs?: number } = {}
    ): Effect.Effect<AnySupervisor | null> {
        return this.awaitMatch(
            (supervisor: AnySupervisor) => supervisor.id === supervisorId,
            options.timeoutMs ?? DEFAULT_REGISTRATION_WAIT_MS
        )
    }

    get ensureAll(): Effect.Effect<Map<string, SupervisorState>> {
        return Effect.suspend(() =>
            convergeAll(this.list()).pipe(
                Effect.map((states) => new Map(states))
            )
        )
    }

    convergeNow(supervisorId: string): Effect.Effect<SupervisorState | null> {
        const supervisor = this.get(supervisorId)
        return supervisor === null
            ? Effect.succeed(null)
            : supervisor.ensureDesiredState
    }

    get degraded(): Effect.Effect<AnySupervisor[]> {
        return Effect.suspend(() =>
            Effect.forEach(this.list(), (supervisor) =>
                supervisor.getStateSnapshot.pipe(
                    Effect.map((snapshot) =>
                        snapshot.state === 'degraded' ? [supervisor] : []
                    )
                )
            ).pipe(Effect.map((groups) => groups.flat()))
        )
    }

    get healthOfAll(): Effect.Effect<HealthSnapshot<unknown>[]> {
        return Effect.suspend(() =>
            Effect.gen({ self: this }, function* () {
                const snapshots = yield* Effect.forEach(
                    this.list(),
                    (supervisor) => supervisor.getHealthAndNotify,
                    { concurrency: 'unbounded' }
                )
                const fingerprint = (snapshot: HealthSnapshot<unknown>) =>
                    JSON.stringify({
                        healthy: snapshot.healthy,
                        state: snapshot.state,
                        detail: snapshot.detail,
                        warnings: snapshot.warnings,
                    })
                const changed =
                    snapshots.length !== this.lastHealth.size ||
                    snapshots.some(
                        (snapshot) =>
                            this.lastHealth.get(snapshot.supervisorId) !==
                            fingerprint(snapshot)
                    )
                if (changed) {
                    const unhealthy = snapshots.filter(
                        (snapshot) => !snapshot.healthy
                    )
                    if (unhealthy.length > 0) {
                        yield* Effect.logWarning(
                            `Health transition: ${String(snapshots.length - unhealthy.length)}/${String(snapshots.length)} supervisors healthy — ${unhealthy.map((snapshot) => `"${snapshot.supervisorId}": ${snapshot.detail ?? 'unhealthy'}`).join('; ')}`
                        )
                    } else {
                        yield* Effect.logInfo(
                            `Health transition: all ${String(snapshots.length)} supervisor(s) healthy`
                        )
                    }
                    this.lastHealth.clear()
                    for (const snapshot of snapshots)
                        this.lastHealth.set(
                            snapshot.supervisorId,
                            fingerprint(snapshot)
                        )
                }
                return snapshots
            })
        )
    }

    get startDriftControl(): Effect.Effect<{
        readonly stop: Effect.Effect<void>
    }> {
        const { intervals } = this
        return Effect.gen({ self: this }, function* () {
            const knownStates = new Map<string, SupervisorState>()
            const detailOf = (id: string): Effect.Effect<string | null> => {
                const supervisor = this.get(id)
                return (
                    supervisor?.getStateSnapshot ??
                    Effect.succeed({ state: 'idle' as SupervisorState, detail: null })
                ).pipe(Effect.map((snapshot) => snapshot.detail))
            }
            const trackStates = (
                next: ReadonlyMap<string, SupervisorState>,
                log: boolean
            ): Effect.Effect<void> =>
                (log
                    ? logStateTransitions(knownStates, next, detailOf)
                    : Effect.void
                ).pipe(
                    Effect.tap(() =>
                        Effect.sync(() => {
                            knownStates.clear()
                            for (const [id, state] of next)
                                knownStates.set(id, state)
                        })
                    )
                )
            const syncStates = (): Effect.Effect<void> =>
                Effect.forEach(this.list(), (supervisor) =>
                    supervisor.getStateSnapshot.pipe(
                        Effect.map(
                            (snapshot) =>
                                [supervisor.id, snapshot.state] as const
                        )
                    )
                ).pipe(
                    Effect.flatMap((entries) =>
                        trackStates(new Map(entries), false)
                    )
                )
            const loops = yield* Effect.forkDetach(
                Effect.gen({ self: this }, function* () {
                    const results = yield* this.ensureAll
                    for (const [id, state] of results) {
                        knownStates.set(id, state)
                        const snapshot = yield* this.get(id)
                            ?.getStateSnapshot ??
                            Effect.succeed({ state, detail: null })
                        if (state === 'degraded') {
                            yield* Effect.logWarning(
                                `⚠️ Supervisor "${id}" DEGRADED after boot convergence: ${snapshot.detail ?? 'unknown'}`
                            )
                        } else if (state === 'pending') {
                            yield* Effect.logInfo(
                                `⏳ Supervisor "${id}" deferred (pending): ${snapshot.detail ?? 'awaiting prerequisite'}`
                            )
                        } else {
                            yield* Effect.logInfo(
                                `✅ Supervisor "${id}" ${state}`
                            )
                        }
                    }
                    yield* Effect.raceAll([
                        everyInterval(
                            'Degraded-supervisor retry',
                            intervals.degradedRetryMs ??
                                DEGRADED_RETRY_INTERVAL_MS,
                            Effect.suspend(() =>
                                retryDegraded(this.list())
                            ).pipe(Effect.tap(() => syncStates()))
                        ),
                        everyInterval(
                            'Reconcile sweep',
                            intervals.reconcileSweepMs ??
                                RECONCILE_SWEEP_INTERVAL_MS,
                            Effect.suspend(() => this.ensureAll).pipe(
                                Effect.flatMap((next) =>
                                    trackStates(next, true)
                                )
                            )
                        ),
                    ])
                })
            )
            return { stop: Fiber.interrupt(loops) }
        })
    }
}

export class SupervisorOrchestrator extends Context.Service<
    SupervisorOrchestrator,
    SupervisorOrchestratorShape
>()('supervision/SupervisorOrchestrator') {
    /** The orchestrator over the app's event bus; its drift control stops with the layer's scope. */
    static readonly Live: Layer.Layer<
        SupervisorOrchestrator,
        never,
        SupervisorEventBus
    > = Layer.effect(
        SupervisorOrchestrator,
        Effect.gen(function* () {
            const orchestrator = new SupervisorOrchestrator.live(
                yield* SupervisorEventBus
            )
            const control = yield* orchestrator.startDriftControl
            yield* Effect.addFinalizer(() => control.stop)
            return orchestrator
        })
    )

    /** The implementation: it owns the registry and takes the bus. */
    static readonly live = SupervisorOrchestratorImpl
}
