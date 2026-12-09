import { randomUUID } from 'node:crypto'

import { Clock, Context, Duration, Effect } from 'effect'

import { resolveNodeId } from '@deployer/env'
import type { EffectHostShape } from '@deployer/nest-effect'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

import {
    evaluateRotationHealth,
    healthTransition,
    SECRET_ROTATION_STALE_GRACE_SECONDS,
    SECRET_ROTATION_TICK_MS,
    type RotationHealthStatus,
} from '../rotation.rules'
import {
    SecretRotationRepository,
    type SecretRotationPolicy,
} from '../repositories/secret-rotation.repository'

import {
    SecretRotationEngine,
    type SecretRotationEngineDeps,
    type SecretRotationEngineShape,
} from './secret-rotation-engine.service'
import { SecretRotationNotifier } from './secret-rotation.notifier'

/** What one tick did, for the log and the spec. */
export type RotationTickResult = {
    readonly leader: boolean
    readonly due: number
    readonly succeeded: number
    readonly failed: number
    readonly unsupported: number
    readonly skipped: number
    readonly staleLeases: number
    readonly error: string | null
}

export type SecretRotationSchedulerDeps =
    | SecretRotationEngine
    | SecretRotationEngineDeps
    | SecretRotationRepository
    | SecretRotationNotifier
    | RuntimeDb
    | RuntimeDatabasePort

export type SecretRotationSchedulerShape = {
    /**
     * One leader-gated cycle. Never fails: a database or adapter failure is
     * recorded in `secret_rotation_state.last_error` and tried again next tick,
     * because a scheduler that dies on one transient error stops every rotation.
     */
    readonly runTick: () => Effect.Effect<
        RotationTickResult,
        never,
        SecretRotationSchedulerDeps
    >
    /** The process lifetime: tick, sleep, repeat. */
    readonly run: () => Effect.Effect<never, never, SecretRotationSchedulerDeps>
}

/** The tick interval, overridable for an operator who needs a slower clock. */
export function secretRotationTickMs(
    env: Readonly<Record<string, string | undefined>> = process.env
): number {
    const configured = Number.parseInt(env.SECRET_ROTATION_TICK_MS ?? '', 10)
    return Number.isFinite(configured) && configured >= 5_000
        ? configured
        : SECRET_ROTATION_TICK_MS
}

const errorMessage = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

/**
 * The rotation clock.
 *
 * ── LEADER SAFETY ─────────────────────────────────────────────────────────
 * One conditional UPDATE on `secret_rotation_state` decides which replica
 * ticks. The winner renews the lease on every tick and writes `last_success_at`
 * only after a full cycle; a peer that does not win does nothing. A lease that
 * is past its expiry is DOWN, even if the previous holder is still alive, so a
 * hung process cannot keep the duty while doing no work.
 *
 * ── WHAT A TICK DOES ──────────────────────────────────────────────────────
 * Sweep expired leases (alerts are emitted once per lease), run every due
 * policy once, then mark the tick successful. A policy failure is the ENGINE's
 * outcome (`failed` with backoff, or `unsupported` terminal); it never aborts
 * the other policies.
 */
export class SecretRotationScheduler extends Context.Service<
    SecretRotationScheduler,
    SecretRotationSchedulerShape
>()('runtime/SecretRotationScheduler') {
    static readonly live = class SecretRotationSchedulerImpl implements SecretRotationSchedulerShape {
        /** Stable for this process run, distinct across replicas on one node. */
        private readonly owner = `${resolveNodeId()}:${String(process.pid)}:${randomUUID().slice(0, 8)}`
        /** The last health status this process alerted on; only a transition rings. */
        private lastHealth: RotationHealthStatus | null = null

        runTick(): ReturnType<SecretRotationSchedulerShape['runTick']> {
            return Effect.gen({ self: this }, function* () {
                const now = new Date(yield* Clock.currentTimeMillis)
                const repository = yield* SecretRotationRepository
                const engine = yield* SecretRotationEngine
                const notifier = yield* SecretRotationNotifier
                const tickMs = secretRotationTickMs()
                const leaseTtlMs = tickMs * 3

                // Observe the state BEFORE claiming it: a stale transition is
                // about the previous holder, not about this process.
                const previous = yield* repository
                    .readState()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                const decision = evaluateRotationHealth(
                    previous ?? {
                        id: 'default',
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        lastTickAt: null,
                        lastSuccessAt: null,
                        lastError: null,
                        updatedAt: new Date(0),
                    },
                    now,
                    SECRET_ROTATION_STALE_GRACE_SECONDS
                )
                const transition = healthTransition(
                    this.lastHealth,
                    decision.status
                )
                if (transition === 'stale') {
                    yield* notifier
                        .notify({
                            event: 'secret-rotation.stale',
                            policyId: null,
                            policyName: null,
                            targetKind: null,
                            message:
                                decision.reason ??
                                'the rotation scheduler is stale',
                            dedupeKey:
                                previous?.lastSuccessAt?.toISOString() ??
                                'never',
                        })
                        .pipe(Effect.asVoid)
                } else if (transition === 'recovered') {
                    yield* notifier
                        .notify({
                            event: 'secret-rotation.recovered',
                            policyId: null,
                            policyName: null,
                            targetKind: null,
                            message:
                                'the rotation scheduler completed a tick again',
                            dedupeKey: now.toISOString(),
                        })
                        .pipe(Effect.asVoid)
                }
                this.lastHealth = decision.status

                const lease = yield* repository
                    .acquireLease({
                        owner: this.owner,
                        now,
                        ttlMs: leaseTtlMs,
                    })
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (lease === null) {
                    // A peer owns the duty; this replica does nothing at all.
                    return {
                        leader: false,
                        due: 0,
                        succeeded: 0,
                        failed: 0,
                        unsupported: 0,
                        skipped: 0,
                        staleLeases: 0,
                        error: null,
                    }
                }

                const cycle = Effect.gen(function* () {
                    const swept = yield* engine.sweepExpiredLeases(now)
                    const due = yield* repository
                        .duePolicies(now, 20)
                        .pipe(Effect.catch(() => Effect.succeed([])))
                    let succeeded = 0
                    let failed = 0
                    let unsupported = 0
                    let skipped = 0
                    for (const policy of due) {
                        const run = yield* runPolicy(engine, policy, now).pipe(
                            Effect.catch(() => Effect.succeed(null))
                        )
                        switch (run?.status) {
                            case 'succeeded':
                                succeeded += 1
                                break
                            case 'failed':
                                failed += 1
                                break
                            case 'unsupported':
                                unsupported += 1
                                break
                            default:
                                skipped += 1
                        }
                    }
                    return {
                        due: due.length,
                        succeeded,
                        failed,
                        unsupported,
                        skipped,
                        staleLeases: swept.stale,
                    }
                })

                const executed = yield* cycle.pipe(Effect.result)
                if (executed._tag === 'Failure') {
                    const message = errorMessage(executed.failure)
                    yield* repository
                        .markTickError(message, now)
                        .pipe(Effect.ignore)
                    return {
                        leader: true,
                        due: 0,
                        succeeded: 0,
                        failed: 0,
                        unsupported: 0,
                        skipped: 0,
                        staleLeases: 0,
                        error: message,
                    }
                }

                yield* repository.markTickSuccess(now).pipe(Effect.ignore)
                return {
                    leader: true,
                    ...executed.success,
                    error: null,
                }
            })
        }

        run(): ReturnType<SecretRotationSchedulerShape['run']> {
            return Effect.gen({ self: this }, function* () {
                const tickMs = secretRotationTickMs()
                yield* Effect.forever(
                    Effect.gen({ self: this }, function* () {
                        yield* this.runTick()
                        yield* Effect.sleep(Duration.millis(tickMs))
                    })
                )
                return yield* Effect.never
            })
        }
    }
}

/** One policy, isolated: a thrown defect in one cannot stop the others. */
function runPolicy(
    engine: SecretRotationEngineShape,
    policy: SecretRotationPolicy,
    now: Date
): Effect.Effect<
    { readonly status: string } | null,
    never,
    SecretRotationEngineDeps
> {
    return engine.rotatePolicy(policy.id, { trigger: 'schedule', now }).pipe(
        Effect.map((run) => (run === null ? null : { status: run.status })),
        Effect.catchCause(() => Effect.succeed(null))
    )
}

export const SECRET_ROTATION_LOOP = Symbol('runtime:secret-rotation-loop')

/**
 * Forks the rotation clock with the module and stops it with the application.
 * There is no start-up delay: a policy that is already due runs on the first
 * tick, and a fresh worker process starts in the `never_ran` state.
 */
export function startSecretRotationScheduler(host: EffectHostShape) {
    const stop = host.fork(
        'runtime/secret-rotation-scheduler',
        Effect.gen(function* () {
            const scheduler = yield* SecretRotationScheduler
            yield* scheduler.run()
        })
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
