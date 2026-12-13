import { randomUUID } from 'node:crypto'

import { Context, Effect, Schedule } from 'effect'

import {
    serviceLifecycle,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'

import { eventDefinition } from '../events.registry'
import {
    type ChannelTarget,
    type DeliveryOutcome,
    type NotificationMessage,
} from '../types'

import {
    escalationAttemptKey,
    nextEscalationDue,
    planEscalationStep,
    type EscalationStepDefinition,
} from './escalation-plan'
import { resolveOnCall } from './on-call'

import type {
    EscalationEventResult,
    EscalationRuntimeRepositoryShape,
    IncidentEscalationRow,
    OnCallPolicyView,
} from './on-call.repository'
import type { StorageFailure } from '../../database/storage'
import type { ChannelAdapterRegistryShape } from '../channels/registry'
import type { NotificationDispatcherShape } from '../dispatcher/dispatcher'

/** One pass every 30 s: a minute-level escalation does not need sub-second polling. */
export const ESCALATION_POLL_INTERVAL_MS = 30_000

/** The attempt ledger is a diagnostic, not a permanent record: 30 days is enough. */
export const ESCALATION_HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export type NotificationEscalationOptions = {
    readonly intervalMs?: number
    readonly now?: () => Date
    readonly historyRetentionMs?: number
}

export type NotificationEscalationShape = ServiceLifecycleShape & {
    /** One reconcile pass at `at` (tests pass the fake clock). Never fails: a failed incident is logged and the others still run. */
    readonly reconcile: (at?: Date) => Effect.Effect<void>
    /** An acknowledgement stops every active escalation for this resource. */
    readonly acknowledge: (input: {
        readonly resourceKey: string
        readonly userId: string
        readonly at?: Date
    }) => Effect.Effect<void, StorageFailure>
    /** A recovery/close resolves the escalation; no later step fires. */
    readonly resolve: (input: {
        readonly resourceKey: string
        readonly at?: Date
    }) => Effect.Effect<void, StorageFailure>
}

type TargetOutcome = {
    readonly delivered: boolean
    readonly error: string | null
}

type EscalationTarget =
    | { readonly kind: 'channel'; readonly channelId: string }
    | { readonly kind: 'users'; readonly userIds: readonly string[] }

const asSteps = (policy: OnCallPolicyView): EscalationStepDefinition[] =>
    policy.steps
        .map((step) => ({
            id: step.id,
            position: step.position,
            afterMinutes: step.afterMinutes,
            channelIds: [...step.channelIds],
            userIds: [...step.userIds],
        }))
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))

const errorText = (cause: unknown): string => {
    if (cause instanceof Error) return cause.message
    return String(cause)
}

/**
 * The escalation worker.
 *
 * ── WHERE IT RUNS ────────────────────────────────────────────────────────────
 * `NotificationsModule` provides it, and identity is the process that imports that
 * module (it is the notification dispatcher host and owns the push adapter). The BFF
 * composes screens and writes acknowledgements; it does not run a second worker.
 *
 * ── WHAT "ACKNOWLEDGED" MEANS ───────────────────────────────────────────────
 * The escalation row is stopped by the BFF's incident acknowledgement hook. The
 * worker re-reads the state each pass, so a row acknowledged between two passes
 * cannot fire. The same applies to recovery: the anchor incident's state is read
 * from `notification_incidents`, not inferred from an event.
 *
 * ── DEDUPE ──────────────────────────────────────────────────────────────────
 * `notification_escalation_events (escalation_id, step_id, cycle)` is unique. A
 * worker claims a row BEFORE sending. Two replicas therefore send at most once;
 * a crash after the claim can lose that step (documented, at-most-once), never
 * duplicate it. A failed delivery is recorded as `failed` and is not retried by a
 * later pass; the next step still fires because failure isolation is per target.
 */
export class NotificationEscalation extends Context.Service<
    NotificationEscalation,
    NotificationEscalationShape
>()('shared/NotificationEscalation') {
    static readonly live = class NotificationEscalationImpl implements NotificationEscalationShape {
        constructor(
            private readonly repository: EscalationRuntimeRepositoryShape,
            private readonly dispatcher: NotificationDispatcherShape,
            private readonly adapters: ChannelAdapterRegistryShape,
            private readonly options: NotificationEscalationOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private retentionMs(): number {
            return (
                this.options.historyRetentionMs ??
                ESCALATION_HISTORY_RETENTION_MS
            )
        }

        reconcile(at: Date = this.now()): Effect.Effect<void> {
            const { repository } = this
            return Effect.gen({ self: this }, function* () {
                // A failed prune must not stop paging: the ledger is bounded by the
                // read limit too, so a retention failure is a warning, not an outage.
                yield* repository
                    .pruneEscalationEvents(
                        new Date(at.getTime() - this.retentionMs())
                    )
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `escalation history prune failed: ${errorText(cause)}`
                            )
                        )
                    )

                // Recovery can resolve the anchor incident between two passes. An
                // acknowledged escalation still becomes `resolved` on recovery.
                const awaiting =
                    yield* repository.listEscalationsAwaitingResolution()
                const active = new Map<string, IncidentEscalationRow>()
                for (const entry of awaiting) {
                    if (!entry.resourceOpen) {
                        yield* repository.updateEscalation(
                            entry.escalation.id,
                            {
                                status: 'resolved',
                                resolvedAt: at,
                                nextDueAt: null,
                            }
                        )
                        continue
                    }
                    if (entry.escalation.status === 'active') {
                        active.set(entry.escalation.id, entry.escalation)
                    }
                }

                // Advance every live escalation, not only the ones whose anchor is
                // still in the current open set. An anchor row can resolve while
                // another channel's row for the same campaign stays open.
                for (const escalation of active.values()) {
                    yield* this.advance(escalation, at).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `escalation ${escalation.id} failed: ${errorText(cause)}`
                            )
                        )
                    )
                }

                const anchors = yield* repository.listOpenIncidentAnchors()
                for (const anchor of anchors) {
                    const existing =
                        yield* repository.findEscalationByIncidentId(
                            anchor.incidentId
                        )
                    if (existing !== null) continue
                    // The anchor row can resolve while another channel's row
                    // for the same outage stays open. Reuse that campaign's
                    // escalation instead of starting a second one.
                    const openForResource =
                        yield* repository.findOpenEscalationForResource(
                            anchor.resourceKey
                        )
                    if (openForResource !== null) continue
                    // A rule-bound policy wins over the default; an unbound
                    // incident keeps today's default behaviour. A policy the
                    // rule names but that no longer exists falls back to the
                    // default rather than leaving the page unanswered.
                    const boundPolicyId =
                        yield* repository.findRuleEscalationPolicyForIncident(
                            anchor.incidentId
                        )
                    const policy =
                        boundPolicyId === null
                            ? yield* repository.findDefaultPolicyWithSteps()
                            : yield* repository.findPolicyWithSteps(
                                  boundPolicyId
                              )
                    // No default policy is a configuration fact, not an error:
                    // incidents still notify channels through the dispatcher.
                    if (policy === null) continue
                    const escalation = yield* repository.createEscalation({
                        notificationIncidentId: anchor.incidentId,
                        resourceKey: anchor.resourceKey,
                        eventType: anchor.eventType,
                        policyId: policy.policy.id,
                        scheduleId: policy.policy.scheduleId,
                        cycleStartedAt: anchor.openedAt,
                    })
                    yield* this.advance(escalation, at).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `escalation ${escalation.id} failed: ${errorText(cause)}`
                            )
                        )
                    )
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `escalation reconcile failed: ${errorText(cause)}`
                    )
                )
            )
        }

        private advance(
            escalation: IncidentEscalationRow,
            at: Date
        ): Effect.Effect<void, StorageFailure> {
            const { repository } = this
            return Effect.gen({ self: this }, function* () {
                if (escalation.status !== 'active') return
                if (escalation.policyId === null) {
                    yield* repository.updateEscalation(escalation.id, {
                        status: 'stopped',
                        stoppedAt: at,
                        stopReason: 'the policy was deleted',
                        nextDueAt: null,
                    })
                    return
                }

                const policy = yield* repository.findPolicyWithSteps(
                    escalation.policyId
                )
                if (policy === null) {
                    yield* repository.updateEscalation(escalation.id, {
                        status: 'stopped',
                        stoppedAt: at,
                        stopReason: 'the policy was deleted',
                        nextDueAt: null,
                    })
                    return
                }
                if (!policy.policy.enabled) {
                    yield* repository.updateEscalation(escalation.id, {
                        status: 'stopped',
                        stoppedAt: at,
                        stopReason: 'the policy is disabled',
                        nextDueAt: null,
                    })
                    return
                }

                const steps = asSteps(policy)
                const attempts = yield* repository.listStepAttempts(
                    escalation.id
                )
                const attempted = new Set(
                    attempts.map((attempt) =>
                        escalationAttemptKey(attempt.cycle, attempt.stepId)
                    )
                )
                const schedule =
                    policy.policy.scheduleId === null
                        ? null
                        : yield* repository.findScheduleForResolution(
                              policy.policy.scheduleId
                          )

                const decision = planEscalationStep({
                    steps,
                    cycle: escalation.cycle,
                    cycleStartedAt: escalation.cycleStartedAt,
                    repeatCount: policy.policy.repeatCount,
                    repeatAfterMinutes: policy.policy.repeatAfterMinutes,
                    now: at,
                    attempted,
                })

                if (decision.kind === 'wait') {
                    yield* repository.updateEscalation(escalation.id, {
                        nextDueAt: decision.dueAt,
                    })
                    return
                }
                if (decision.kind === 'exhausted') {
                    yield* repository.updateEscalation(escalation.id, {
                        status: 'exhausted',
                        stopReason: 'all escalation steps were attempted',
                        nextDueAt: null,
                    })
                    return
                }
                if (decision.kind === 'advance-cycle') {
                    yield* repository.updateEscalation(escalation.id, {
                        cycle: decision.cycle,
                        cycleStartedAt: decision.cycleStartedAt,
                        nextDueAt: nextEscalationDue({
                            steps,
                            cycle: decision.cycle,
                            cycleStartedAt: decision.cycleStartedAt,
                            repeatCount: policy.policy.repeatCount,
                            repeatAfterMinutes:
                                policy.policy.repeatAfterMinutes,
                            attempted,
                        }),
                    })
                    return
                }

                const step = decision.step
                const current =
                    schedule === null
                        ? null
                        : resolveOnCall(
                              schedule.schedule,
                              schedule.members,
                              schedule.overrides,
                              at
                          )
                const explicitUsers = [...step.userIds]
                const userIds =
                    explicitUsers.length > 0
                        ? explicitUsers
                        : current === null
                          ? []
                          : [current.userId]
                const channelIds = [...step.channelIds]

                const claimed = yield* repository.claimEscalationEvent({
                    escalationId: escalation.id,
                    stepId: step.id,
                    stepPosition: step.position,
                    cycle: decision.cycle,
                    scheduledFor: decision.scheduledFor,
                    channelIds,
                    userIds,
                })
                // Another worker already claimed this step. Its own state update
                // owns nextDueAt; this pass must send nothing.
                if (claimed === null) return

                const result =
                    channelIds.length === 0 && userIds.length === 0
                        ? ({
                              status: 'no_target',
                              error: 'the step names no channel or user, and no schedule resolved a current member',
                              channelIds,
                              userIds,
                          } satisfies EscalationEventResult)
                        : yield* this.deliver(
                              escalation,
                              step,
                              channelIds,
                              userIds,
                              at
                          )

                yield* repository.finishEscalationEvent(claimed.id, result)
                const nextDue = nextEscalationDue({
                    steps,
                    cycle: decision.cycle,
                    cycleStartedAt: escalation.cycleStartedAt,
                    repeatCount: policy.policy.repeatCount,
                    repeatAfterMinutes: policy.policy.repeatAfterMinutes,
                    attempted: new Set([
                        ...attempted,
                        escalationAttemptKey(decision.cycle, step.id),
                    ]),
                })
                yield* repository.updateEscalation(escalation.id, {
                    lastDispatchedAt: at,
                    nextDueAt: nextDue,
                })
            })
        }

        private messageFor(
            escalation: IncidentEscalationRow,
            step: EscalationStepDefinition,
            at: Date,
            eventId: string
        ): NotificationMessage {
            const definition = eventDefinition(escalation.eventType)
            const severity =
                definition === null || definition.severity === 'resolved'
                    ? 'critical'
                    : definition.severity
            const title =
                definition === null
                    ? `Escalation step ${String(step.position + 1)} — ${escalation.resourceKey}`
                    : `Escalation step ${String(step.position + 1)} — ${definition.title(escalation.resourceKey)}`
            return {
                eventId,
                // The escalation is its own event so a channel can mute on-call pages
                // without muting the incident that opened them. The title/severity still
                // describe the anchor, which is what the person needs to act on.
                eventType: 'on_call.escalated',
                severity,
                title,
                body: `No acknowledgement for ${escalation.resourceKey}. This is escalation step ${String(step.position + 1)} (${String(step.afterMinutes)} min into the current cycle).`,
                resourceKey: escalation.resourceKey,
                projectId: null,
                occurredAt: at.toISOString(),
                link: '/settings/on-call',
            }
        }

        private deliver(
            escalation: IncidentEscalationRow,
            step: EscalationStepDefinition,
            channelIds: readonly string[],
            userIds: readonly string[],
            at: Date
        ): Effect.Effect<EscalationEventResult> {
            const targets: EscalationTarget[] = [
                ...channelIds.map(
                    (channelId) =>
                        ({
                            kind: 'channel',
                            channelId,
                        }) satisfies EscalationTarget
                ),
                ...(userIds.length === 0
                    ? []
                    : ([
                          {
                              kind: 'users',
                              userIds,
                          },
                      ] satisfies EscalationTarget[])),
            ]

            return Effect.gen({ self: this }, function* () {
                const outcomes = yield* Effect.forEach(
                    targets,
                    (target) =>
                        this.deliverTarget(escalation, step, target, at),
                    { concurrency: 4 }
                )
                const delivered = outcomes.filter(
                    (outcome) => outcome.delivered
                ).length
                const errors = [
                    ...new Set(
                        outcomes.flatMap((outcome) =>
                            outcome.error === null ? [] : [outcome.error]
                        )
                    ),
                ]
                if (outcomes.length === 0) {
                    return {
                        status: 'no_target',
                        error: 'the step resolved no delivery target',
                        channelIds,
                        userIds,
                    }
                }
                if (delivered === outcomes.length) {
                    return {
                        status: 'delivered',
                        error: null,
                        channelIds,
                        userIds,
                    }
                }
                return {
                    status: delivered > 0 ? 'partial' : 'failed',
                    error: errors.join('; ').slice(0, 1000),
                    channelIds,
                    userIds,
                }
            })
        }

        /**
         * One target, isolated.
         *
         * A missing channel, a disabled channel, an adapter that is not registered
         * (a deployment without identity has no push adapter) and a transport
         * failure are all outcomes. The other targets in the same step still run.
         */
        private deliverTarget(
            escalation: IncidentEscalationRow,
            step: EscalationStepDefinition,
            target: EscalationTarget,
            at: Date
        ): Effect.Effect<TargetOutcome> {
            const { dispatcher, adapters } = this
            return Effect.gen({ self: this }, function* () {
                const eventId = randomUUID()
                const message = this.messageFor(escalation, step, at, eventId)

                if (target.kind === 'channel') {
                    const channelId = target.channelId
                    const outcome = yield* dispatcher
                        .deliverToChannel({
                            channelId,
                            eventId,
                            incidentId: escalation.notificationIncidentId,
                            message,
                        })
                        .pipe(
                            Effect.catch((error) =>
                                Effect.succeed({
                                    delivered: false,
                                    error: `channel ${channelId}: ${errorText(error)}`,
                                } satisfies DeliveryOutcome)
                            ),
                            Effect.catchCause((cause) =>
                                Effect.succeed({
                                    delivered: false,
                                    error: `channel ${channelId}: ${errorText(cause)}`,
                                } satisfies DeliveryOutcome)
                            )
                        )
                    return {
                        delivered: outcome.delivered,
                        error: outcome.delivered
                            ? null
                            : (outcome.error ??
                              ('statusCode' in outcome &&
                              outcome.statusCode !== undefined
                                  ? `status ${String(outcome.statusCode)}`
                                  : 'delivery failed')),
                    } satisfies TargetOutcome
                }

                const adapter = adapters.get('push')
                if (adapter === null) {
                    return {
                        delivered: false,
                        error: 'no push adapter registered in this process',
                    } satisfies TargetOutcome
                }
                const channel: ChannelTarget = {
                    kind: 'push',
                    url: null,
                    signingSecret: null,
                    config: {},
                    secrets: {},
                    userIds: target.userIds,
                    recipients: [],
                }
                const outcome = yield* adapter.send(channel, message).pipe(
                    Effect.catchCause((cause) =>
                        Effect.succeed({
                            delivered: false,
                            error: errorText(cause),
                        } satisfies DeliveryOutcome)
                    )
                )
                return {
                    delivered: outcome.delivered,
                    error: outcome.delivered
                        ? null
                        : (outcome.error ?? 'push delivery failed'),
                } satisfies TargetOutcome
            })
        }

        acknowledge(input: {
            readonly resourceKey: string
            readonly userId: string
            readonly at?: Date
        }): Effect.Effect<void, StorageFailure> {
            return this.repository
                .acknowledgeEscalationsForResource(
                    input.resourceKey,
                    input.userId,
                    input.at ?? this.now()
                )
                .pipe(Effect.asVoid)
        }

        resolve(input: {
            readonly resourceKey: string
            readonly at?: Date
        }): Effect.Effect<void, StorageFailure> {
            return this.repository
                .resolveEscalationsForResource(
                    input.resourceKey,
                    input.at ?? this.now()
                )
                .pipe(Effect.asVoid)
        }

        run(): Effect.Effect<void> {
            const interval =
                this.options.intervalMs ?? ESCALATION_POLL_INTERVAL_MS
            return this.reconcile().pipe(
                Effect.repeat(Schedule.spaced(interval)),
                Effect.asVoid
            )
        }
    }
}

export const notificationEscalationLifecycle = () =>
    serviceLifecycle(NotificationEscalation)
