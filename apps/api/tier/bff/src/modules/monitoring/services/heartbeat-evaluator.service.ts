import { hostname } from 'node:os'

import { Cause, Context, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type {
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'

import {
    HeartbeatNotificationPort,
    normalizeHeartbeatNotificationOutcome,
    type HeartbeatNotificationEvent,
    type HeartbeatNotificationOutcome,
    type HeartbeatNotificationPortRequirements,
    type HeartbeatNotificationPortShape,
} from '../heartbeat-notification.port'
import { HeartbeatMonitorRepository } from '../repositories/heartbeat-monitor.repository'
import { evaluateHeartbeatState } from '../rules/heartbeat.rules'

import type { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import type { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import type { HeartbeatNotificationLedgerRepository } from '../repositories/heartbeat-notification.repository'


/** How often the BFF evaluator scans active heartbeat monitors. */
export const HEARTBEAT_EVALUATOR_INTERVAL_MS = 30_000
/** Bounded batch per tick; the cursor carries the next active id across ticks. */
export const HEARTBEAT_EVALUATOR_BATCH_SIZE = 100

export type HeartbeatEvaluatorOptions = {
    readonly now?: () => Date
    readonly intervalMs?: number
    readonly owner?: string
    readonly batchSize?: number
}

export type HeartbeatEvaluatorRequirements =
    | HeartbeatMonitorRepository
    | HeartbeatNotificationPort
    | HeartbeatNotificationLedgerRepository
    | NotificationRepository
    | NotificationDispatcher
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type HeartbeatEvaluatorTickResult = {
    /** True when this replica acquired the singleton lease and evaluated. */
    readonly leaseHeld: boolean
    readonly evaluatedMonitors: number
    readonly transitions: number
    readonly error: string | null
}

export type HeartbeatEvaluatorServiceShape =
    ServiceLifecycleShape<HeartbeatEvaluatorRequirements> & {
        readonly tick: (
            at?: Date
        ) => Effect.Effect<
            HeartbeatEvaluatorTickResult,
            never,
            HeartbeatEvaluatorRequirements
        >
    }

function causeText(cause: unknown): string {
    if (Cause.isCause(cause)) {
        const squashed = Cause.squash(cause)
        if (squashed !== cause) return causeText(squashed)
    }
    if (cause instanceof Error) return cause.message
    return String(cause)
}

function notifySafely(
    port: HeartbeatNotificationPortShape,
    event: HeartbeatNotificationEvent
): Effect.Effect<
    HeartbeatNotificationOutcome,
    never,
    HeartbeatNotificationPortRequirements
> {
    return port.notify(event).pipe(
        Effect.catchCause((cause) =>
            Effect.succeed(
                normalizeHeartbeatNotificationOutcome({
                    status: 'refused',
                    reason: causeText(cause).slice(0, 500),
                })
            )
        )
    )
}

/**
 * Background heartbeat evaluator.
 *
 * ── SINGLETON LEASE ─────────────────────────────────────────────────────────
 * Every BFF replica runs this lifecycle, but only the replica that claims the
 * `heartbeat_evaluator_state` default row evaluates. A live peer lease skips
 * the tick; an expired lease is taken over without operator action. The finish
 * update is conditional on `leaseOwner = owner`, so a tick that outlived its TTL
 * never clears a peer's fresh lease.
 *
 * ── IDEMPOTENT TRANSITIONS ──────────────────────────────────────────────────
 * The pure rule computes the next state from the row snapshot. The repository
 * applies the transition only while the row still has the same status, state
 * and `last_ping_at` it read, and inserts the timeline event with a unique
 * dedupe key. A ping arriving concurrently wins the conditional update, and a
 * repeated tick sees `changed = false` and writes nothing.
 */
export class HeartbeatEvaluatorService extends Context.Service<
    HeartbeatEvaluatorService,
    HeartbeatEvaluatorServiceShape
>()('bff/HeartbeatEvaluatorService') {
    static readonly live = class HeartbeatEvaluatorServiceImpl implements HeartbeatEvaluatorServiceShape {
        private cursor: string | null = null

        constructor(private readonly options: HeartbeatEvaluatorOptions = {}) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private intervalMs(): number {
            return Math.max(
                1_000,
                Math.trunc(
                    this.options.intervalMs ?? HEARTBEAT_EVALUATOR_INTERVAL_MS
                )
            )
        }

        private batchSize(): number {
            return Math.max(
                1,
                Math.trunc(
                    this.options.batchSize ?? HEARTBEAT_EVALUATOR_BATCH_SIZE
                )
            )
        }

        private owner(): string {
            return this.options.owner ?? `${hostname()}:${String(process.pid)}`
        }

        run(): Effect.Effect<void, never, HeartbeatEvaluatorRequirements> {
            return Effect.repeat(
                Effect.suspend(() => this.tick()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `heartbeat evaluator tick failed: ${causeText(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.intervalMs())
            ).pipe(Effect.asVoid)
        }

        tick(
            at: Date = this.now()
        ): ReturnType<HeartbeatEvaluatorServiceShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const notifications = yield* HeartbeatNotificationPort
                const owner = this.owner()
                const startedAt = at

                const claim = yield* Effect.result(
                    repository.claimEvaluatorLease({
                        owner,
                        ttlMs: this.intervalMs() * 3,
                        now: startedAt,
                    })
                )
                if (claim._tag === 'Failure') {
                    const error = causeText(claim.failure).slice(0, 2_000)
                    yield* Effect.logWarning(
                        `heartbeat evaluator lease claim failed: ${error}`
                    )
                    return {
                        leaseHeld: false,
                        evaluatedMonitors: 0,
                        transitions: 0,
                        error,
                    }
                }
                if (!claim.success) {
                    return {
                        leaseHeld: false,
                        evaluatedMonitors: 0,
                        transitions: 0,
                        error: null,
                    }
                }

                const evaluated = yield* Effect.result(
                    Effect.gen({ self: this }, function* () {
                        const batch = yield* repository.listActiveMonitors({
                            limit: this.batchSize(),
                            afterId: this.cursor,
                        })
                        this.cursor =
                            batch.length < this.batchSize()
                                ? null
                                : (batch[batch.length - 1]?.id ?? null)
                        let visited = 0
                        let transitions = 0
                        for (const monitor of batch) {
                            if (monitor.status !== 'active') continue
                            visited += 1
                            const evaluation = evaluateHeartbeatState(
                                {
                                    status: monitor.status,
                                    state: monitor.state,
                                    lastPingAt: monitor.lastPingAt,
                                    expectedIntervalSeconds:
                                        monitor.expectedIntervalSeconds,
                                    graceSeconds: monitor.graceSeconds,
                                },
                                at
                            )
                            if (!evaluation.changed) continue
                            // A never-pinged monitor stays `unknown`; the only
                            // persisted transition kinds are late/down/recovered.
                            const kind = evaluation.transitionKind
                            if (kind === null) continue
                            const dedupeKey = `transition:${monitor.id}:${kind}:${monitor.lastStateChangedAt?.toISOString() ?? 'none'}`
                            const applied =
                                yield* repository.applyStateTransition({
                                    monitorId: monitor.id,
                                    expectedState: monitor.state,
                                    expectedLastPingAt: monitor.lastPingAt,
                                    nextState: evaluation.nextState,
                                    occurredAt: at,
                                    kind,
                                    dedupeKey,
                                    detail: {
                                        action: evaluation.action,
                                        ageMs: evaluation.ageMs,
                                        expectedIntervalSeconds:
                                            monitor.expectedIntervalSeconds,
                                        graceSeconds: monitor.graceSeconds,
                                        lastPingAt:
                                            monitor.lastPingAt?.toISOString() ??
                                            null,
                                    },
                                })
                            if (!applied.applied) continue
                            transitions += 1
                            if (applied.eventId === null) continue
                            const outcome = yield* notifySafely(notifications, {
                                eventId: applied.eventId,
                                monitorId: monitor.id,
                                organizationId: monitor.organizationId,
                                name: monitor.name,
                                projectId: monitor.projectId,
                                serviceId: monitor.serviceId,
                                kind,
                                previousState: monitor.state,
                                nextState: evaluation.nextState,
                                occurredAt: at,
                                expectedIntervalSeconds:
                                    monitor.expectedIntervalSeconds,
                                graceSeconds: monitor.graceSeconds,
                                lastPingAt: monitor.lastPingAt,
                                source: 'heartbeat-evaluator',
                            })
                            yield* repository
                                .attachNotificationOutcome(
                                    applied.eventId,
                                    outcome as unknown as Record<
                                        string,
                                        unknown
                                    >
                                )
                                .pipe(
                                    Effect.catchCause((cause) =>
                                        Effect.logWarning(
                                            `heartbeat evaluator notification outcome write failed: ${causeText(cause)}`
                                        )
                                    )
                                )
                        }
                        return {
                            evaluatedMonitors: visited,
                            transitions,
                        }
                    })
                )

                if (evaluated._tag === 'Failure') {
                    const error = causeText(evaluated.failure).slice(0, 2_000)
                    yield* Effect.logWarning(
                        `heartbeat evaluator tick failed: ${error}`
                    )
                    yield* repository
                        .finishEvaluatorRun({
                            owner,
                            startedAt,
                            finishedAt: this.now(),
                            error,
                            evaluatedMonitors: 0,
                            transitions: 0,
                        })
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `heartbeat evaluator failure heartbeat write failed: ${causeText(cause)}`
                                )
                            )
                        )
                    return {
                        leaseHeld: true,
                        evaluatedMonitors: 0,
                        transitions: 0,
                        error,
                    }
                }

                yield* repository
                    .finishEvaluatorRun({
                        owner,
                        startedAt,
                        finishedAt: this.now(),
                        error: null,
                        evaluatedMonitors: evaluated.success.evaluatedMonitors,
                        transitions: evaluated.success.transitions,
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `heartbeat evaluator finish heartbeat failed: ${causeText(cause)}`
                            )
                        )
                    )
                return {
                    leaseHeld: true,
                    evaluatedMonitors: evaluated.success.evaluatedMonitors,
                    transitions: evaluated.success.transitions,
                    error: null,
                }
            })
        }
    }
}
