import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    alertRuleChannelIds,
    alertSignalLabels,
} from '../alert-rules/alert-rules'
import { channelAcceptsEvent, parseChannelSecrets } from '../channel-config'
import {
    CHANNEL_TEST_BUDGET_MS,
    CHANNEL_TEST_MAX_ATTEMPTS,
    CHANNEL_TEST_OVERRUN_MS,
} from '../channels/test-budget'
import { NotificationChannelNotFound } from '../errors'
import { buildNotificationMessage } from '../event-message/event-message'
import {
    enrichNotificationEvent,
    normalizeNotificationEvent,
} from '../event-normalization/event-normalization'
import {
    isMaintenanceSuppressible,
    maintenanceSuppressionCategoryOf,
} from '../maintenance-rules/maintenance-rules'
import {
    isRecoveryEvent,
    type ChannelTarget,
    type DeliveryOutcome,
    type NotificationMessage,
} from '../types'

import type { AlertRuleRepositoryShape } from '../alert-control.repository'
import type { MaintenanceWindowDefinition } from '../maintenance-rules/maintenance-rules'
import type { ChannelAdapterRegistryShape } from '../channels/registry'
import type { NotificationControlRepositoryShape } from '../control.repository'
import type {
    NotificationChannelRow,
    NotificationRepositoryShape,
} from '../repository'
import type { StorageFailure } from '../../database/storage'

/** A service that stays down must not page once a minute: one delivery per cooldown window. */
export const DEFAULT_COOLDOWN_MS = 15 * 60 * 1000

/** The one severity order the dispatcher uses to decide whether a rule raises a level. */
const SEVERITY_RANK = {
    info: 1,
    warning: 2,
    critical: 3,
} as const

/** How one channel delivery is routed, attributed and scoped. */
type DeliveryOptions = {
    /** The alert rule that selected this delivery, if any. */
    readonly ruleId?: string | null
    /** Explicit channel routing; null/undefined means every accepting channel. */
    readonly channelIds?: readonly string[] | null
    /** A rule-level cooldown for this delivery; null uses the channel default. */
    readonly cooldownMs?: number | null
    /** A rule may raise the delivered severity; it never lowers it. */
    readonly severity?: 'critical' | 'warning' | 'info' | null
    /** Maintenance/silence scope; defaults come from the message. */
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly nodeId?: string | null
    readonly labels?: Readonly<Record<string, string>>
}

/**
 * A channel refused or could not be reached. Internal: it makes the consumer fail so
 * the outbox retries the row; the message itself carries no secret.
 */
export class NotificationDispatchFailed extends domainError(
    'NotificationDispatchFailed',
    'dependency_missing'
)<{
    readonly channelId: string
    readonly eventId: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The durable seam from real alert/incident delivery to the runtime runbook
 * dispatcher. Called at most once per non-recovery dispatch, after maintenance
 * and silence checks, when a channel has no open incident yet; the receiver
 * owns matching, dedupe and audit, and must never be failed by this hook.
 */
export type RunbookIncidentTrigger = (input: {
    readonly trigger: 'alert' | 'incident'
    readonly dedupeKey: string
    readonly reason: string
    readonly eventType: string
    readonly eventId: string
    readonly projectId: string | null
    readonly serviceId: string | null
}) => Effect.Effect<void, never>

export type NotificationDispatcherShape = {
    /** Consumer entry point: one envelope in, at most one delivery per enabled channel. */
    readonly handle: (
        event: CoreDomainEventEnvelope
    ) => Effect.Effect<void, StorageFailure | NotificationDispatchFailed>
    /**
     * A caller-composed message, delivered through the same channel lookup,
     * maintenance/silence evaluation and delivery ledger as an outbox event.
     *
     * The platform-alert evaluator uses this: it computed the alert on read and
     * already matched a rule, so it needs the dedupe/cooldown path without
     * pretending the alert arrived on the event bus.
     */
    readonly dispatchAlert: (input: {
        readonly message: NotificationMessage
        /** The rule that routed this alert; null for an unrouted platform message. */
        readonly ruleId?: string | null
        /** Explicit routing; null means every accepting channel. */
        readonly channelIds?: readonly string[] | null
        /** Overrides the channel cooldown when a rule names one. */
        readonly cooldownMs?: number | null
        /** A rule may raise the delivered severity; it never lowers it. */
        readonly severity?: 'critical' | 'warning' | 'info' | null
        /** Scope for maintenance/silence evaluation. */
        readonly projectId?: string | null
        readonly serviceId?: string | null
        readonly nodeId?: string | null
        readonly labels?: Readonly<Record<string, string>>
    }) => Effect.Effect<void, StorageFailure | NotificationDispatchFailed>
    /** The "Send test" button's real delivery (`OBS-013`): no fabrication. */
    readonly testChannel: (
        channelId: string
    ) => Effect.Effect<
        DeliveryOutcome,
        StorageFailure | NotificationChannelNotFound
    >
    /**
     * One delivery to one channel, outside the cooldown/incident rules.
     *
     * The escalation worker uses this: its own history row is the dedupe, and an
     * escalation must fire even while the incident's notification cooldown is
     * active. The delivery ledger still records the attempt under `eventId`.
     */
    readonly deliverToChannel: (input: {
        readonly channelId: string
        readonly eventId: string
        readonly incidentId: string | null
        readonly message: NotificationMessage
    }) => Effect.Effect<
        DeliveryOutcome,
        | StorageFailure
        | NotificationChannelNotFound
        | NotificationDispatchFailed
    >
}

const targetOf = (channel: NotificationChannelRow): ChannelTarget => ({
    kind: channel.kind,
    url: channel.target,
    signingSecret: channel.signingSecret,
    config: channel.config,
    secrets: parseChannelSecrets(channel.secrets),
    userIds: channel.config.userIds ?? [],
    recipients: channel.config.recipients ?? [],
})

/** The node an event is about, for a node-scoped maintenance window. */
function nodeIdOf(
    event: CoreDomainEventEnvelope,
    payload: Record<string, unknown>
): string | null {
    const value = payload.nodeId
    if (typeof value === 'string' && value.length > 0) return value
    if (event.aggregateType === 'node' && event.aggregateId.length > 0)
        return event.aggregateId
    return null
}

/** The scope ids an escalation's `<aggregateType>:<aggregateId>` key carries. */
function scopeOfResourceKey(resourceKey: string): {
    readonly serviceId: string | null
    readonly nodeId: string | null
} {
    const separator = resourceKey.indexOf(':')
    if (separator <= 0) return { serviceId: null, nodeId: null }
    const kind = resourceKey.slice(0, separator)
    const id = resourceKey.slice(separator + 1)
    if (id.length === 0) return { serviceId: null, nodeId: null }
    if (kind === 'service') return { serviceId: id, nodeId: null }
    if (kind === 'node') return { serviceId: null, nodeId: id }
    return { serviceId: null, nodeId: null }
}

/**
 * The notification engine: maps events to channels, deduplicates incidents and
 * records every delivery attempt.
 *
 * ── IDEMPOTENCY ────────────────────────────────────────────────────────────
 * The outbox is at-least-once. A retried event must not re-send to a channel that
 * already accepted it, so the delivery table is the memo: `(eventId, channelId)` is
 * unique and a prior `delivered` short-circuits. A failed channel is retried; the
 * successes beside it are not.
 *
 * ── DEDUPE AND RECOVERY (`OBS-023`) ─────────────────────────────────────────
 * An alert opens/uses ONE incident per (channel, resource). Inside the cooldown it is
 * suppressed; after it, a repeat notifies again. A recovery event with no open
 * incident sends nothing (there was never an alert) and one with an incident sends
 * exactly one "resolved".
 */
export class NotificationDispatcher extends Context.Service<
    NotificationDispatcher,
    NotificationDispatcherShape
>()('shared/NotificationDispatcher') {
    static readonly live = class NotificationDispatcherImpl implements NotificationDispatcherShape {
        constructor(
            private readonly repository: NotificationRepositoryShape,
            private readonly adapters: ChannelAdapterRegistryShape,
            private readonly cooldownMs: number = DEFAULT_COOLDOWN_MS,
            private readonly now: () => number = () => Date.now(),
            /**
             * The adapter budget for a channel TEST (never the alert path). The
             * dispatcher stops waiting `CHANNEL_TEST_OVERRUN_MS` later, so a test
             * still answers inside the dashboard proxy's 10 s abort.
             */
            private readonly testBudgetMs: number = CHANNEL_TEST_BUDGET_MS,
            /**
             * Per-person routing and maintenance windows. Optional so a caller that
             * composes only the channel store (tests, older hosts) still works; the
             * module always provides it.
             */
            private readonly control: NotificationControlRepositoryShape | null = null,
            /**
             * First-class alert rules and ad-hoc silences. Optional for the same
             * reason: a host that only reads the channel store is still a valid
             * dispatcher, it simply has no rule routing.
             */
            private readonly alerts: AlertRuleRepositoryShape | null = null,
            /**
             * Real alert/incident → runbook dispatch. Optional like `control` and
             * `alerts`: a dispatcher without it still pages, it just never
             * triggers a runbook.
             */
            private readonly triggerRunbooks: RunbookIncidentTrigger | null = null
        ) {}

        /** One attempt, memoized per (event, channel). */
        private send(
            channel: NotificationChannelRow,
            message: NotificationMessage,
            incidentId: string | null,
            ruleId: string | null = null
        ): Effect.Effect<
            DeliveryOutcome,
            StorageFailure | NotificationDispatchFailed
        > {
            const { repository, adapters } = this
            return Effect.gen(function* () {
                const prior = yield* repository.findDelivery(
                    message.eventId,
                    channel.id
                )
                if (prior?.status === 'delivered') return { delivered: true }

                const adapter = adapters.get(channel.kind)
                if (adapter === null) {
                    const reason = `no adapter registered for '${channel.kind}'`
                    yield* repository.recordDelivery({
                        eventId: message.eventId,
                        channelId: channel.id,
                        incidentId,
                        ruleId,
                        status: 'failed',
                        error: reason,
                        attempts: 0,
                    })
                    return yield* new NotificationDispatchFailed({
                        channelId: channel.id,
                        eventId: message.eventId,
                        reason,
                    })
                }

                const outcome = yield* adapter.send(targetOf(channel), message)
                yield* repository.recordDelivery({
                    eventId: message.eventId,
                    channelId: channel.id,
                    incidentId,
                    ruleId,
                    status: outcome.delivered ? 'delivered' : 'failed',
                    statusCode: outcome.statusCode,
                    error: outcome.error,
                    attempts: outcome.attempts ?? 1,
                })
                // A `gone` outcome is recorded as failed and NOT re-queued: the transport
                // proved the destination can never accept another message (a retired push
                // endpoint), so a retry would pay for a call that cannot succeed. The row
                // carries the reason, so the ledger still explains the silence.
                if (!outcome.delivered && outcome.gone !== true)
                    return yield* new NotificationDispatchFailed({
                        channelId: channel.id,
                        eventId: message.eventId,
                        reason: outcome.error ?? 'delivery failed',
                    })
                return outcome
            })
        }

        /**
         * One fault/suppression ledger row per dispatch decision, written at the
         * maintenance point (never per channel). A ledger write failure must not
         * block delivery: log-and-continue, the delivery ledger stays authoritative.
         */
        private recordMaintenanceLedger(input: {
            readonly window: MaintenanceWindowDefinition | null
            readonly eventId: string
            readonly eventType: string
            readonly projectId: string | null
            readonly serviceId: string | null
            readonly nodeId: string | null
            readonly suppressed: boolean
            readonly reason: string
        }): Effect.Effect<void> {
            const control = this.control
            if (control === null) return Effect.void
            const windowName = input.window?.name ?? 'unknown'
            return Effect.try(() =>
                control.recordMaintenanceSuppression({
                    windowId: input.window?.id ?? null,
                    windowName,
                    eventId: input.eventId,
                    eventType: input.eventType,
                    category: maintenanceSuppressionCategoryOf(input.eventType),
                    scope: input.window?.scope ?? 'platform',
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    nodeId: input.nodeId,
                    reason: input.reason,
                    suppressed: input.suppressed,
                })
            ).pipe(
                Effect.flatten,
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `maintenance suppression ledger write failed for '${input.eventType}' during window '${windowName}': ${String(cause)}`
                    )
                )
            )
        }

        private deliverChannel(
            channel: NotificationChannelRow,
            message: NotificationMessage,
            options: DeliveryOptions = {}
        ): Effect.Effect<void, StorageFailure | NotificationDispatchFailed> {
            const { repository, cooldownMs, now, alerts } = this
            const ruleId = options.ruleId ?? null
            const effectiveCooldownMs = options.cooldownMs ?? cooldownMs
            return Effect.gen({ self: this }, function* () {
                const incident = yield* repository.findOpenIncident(
                    channel.id,
                    message.resourceKey
                )

                if (isRecoveryEvent(message.eventType)) {
                    // No incident means nothing was ever alerted: a "resolved" now would
                    // be the first thing the operator hears about a non-event.
                    if (incident === null) return
                    yield* this.send(channel, message, incident.id, ruleId)
                    yield* repository.resolveIncident(incident.id)
                    return
                }

                const last = incident?.lastNotifiedAt ?? null
                if (
                    last !== null &&
                    now() - last.getTime() < effectiveCooldownMs
                ) {
                    yield* repository.recordDelivery({
                        eventId: message.eventId,
                        channelId: channel.id,
                        incidentId: incident?.id ?? null,
                        ruleId,
                        status: 'suppressed',
                        error: 'inside cooldown',
                        attempts: 0,
                    })
                    return
                }

                const open =
                    incident ??
                    (yield* repository.openIncident({
                        channelId: channel.id,
                        resourceKey: message.resourceKey,
                        eventType: message.eventType,
                    }))

                const outcome = yield* this.send(
                    channel,
                    message,
                    open.id,
                    ruleId
                )
                yield* repository.touchIncident(open.id)
                // The rule's own clock follows a SUCCESSFUL delivery, not the
                // attempt: a failed channel is retried by the outbox and must not
                // restart the window in which the rule may page again.
                if (outcome.delivered && ruleId !== null && alerts !== null) {
                    yield* alerts.markAlertRuleNotified(
                        ruleId,
                        message.resourceKey,
                        new Date(now())
                    )
                }
            })
        }

        handle(
            event: CoreDomainEventEnvelope
        ): Effect.Effect<void, StorageFailure | NotificationDispatchFailed> {
            const normalized = normalizeNotificationEvent(event)
            if (normalized === null) return Effect.void
            const payload =
                normalized.payload !== null &&
                typeof normalized.payload === 'object'
                    ? (normalized.payload as Record<string, unknown>)
                    : {}

            const { repository } = this
            return Effect.gen({ self: this }, function* () {
                const context = yield* repository.resolveEventContext({
                    projectId: payload.projectId,
                    serviceId: payload.serviceId,
                    deploymentId: payload.deploymentId,
                })
                const enriched = enrichNotificationEvent(normalized, context)
                const message = buildNotificationMessage(enriched)
                if (message === null) return

                // The settings the notification tab writes become channels here, once per
                // event: a project with no project-scoped channel still gets its Slack alert
                // and its cooldown, instead of a second "legacy" delivery path. Email
                // addresses in the settings and `alert_email` materialize the same way.
                yield* repository.syncAlertRules(context)

                const labels = alertSignalLabels({
                    eventType: message.eventType,
                    projectId: message.projectId,
                    serviceId: context.serviceId,
                    severity: message.severity,
                })
                // A first-class rule may narrow the destination and raise the severity.
                // `matchEventRules` already returns the single best attribution (service
                // beats project beats platform, then severity); no rule means the event
                // keeps the historical "every accepting channel" routing. A recovery is
                // not a new condition: it follows the incident's own channel.
                const match =
                    this.alerts === null || isRecoveryEvent(message.eventType)
                        ? null
                        : ((yield* this.alerts.matchEventRules({
                              kind: 'event',
                              name: message.eventType,
                              subjectKey: message.resourceKey,
                              projectId: message.projectId,
                              serviceId: context.serviceId,
                              environmentId: context.environmentId,
                              severity:
                                  message.severity === 'resolved'
                                      ? 'info'
                                      : message.severity,
                              value: null,
                              since: message.occurredAt,
                              labels,
                              title: message.title,
                              message: message.body,
                              occurredAt: message.occurredAt,
                          }))[0] ?? null)

                yield* this.dispatchMessage(message, {
                    ruleId: match?.rule.id ?? null,
                    channelIds:
                        match === null ? null : alertRuleChannelIds(match.rule),
                    cooldownMs:
                        match === null
                            ? null
                            : match.rule.cooldownSeconds * 1000,
                    projectId: message.projectId,
                    serviceId: context.serviceId,
                    nodeId: nodeIdOf(normalized, payload),
                    // The rule's static labels join the event's intrinsic ones so
                    // a label-scoped silence can target the team that owns it.
                    labels: {
                        ...labels,
                        ...(match?.rule.labels ?? {}),
                    },
                    // A rule may RAISE the event's severity (a warning the
                    // operator wants paged as critical); it never lowers it,
                    // because that would make a critical event quietly miss a
                    // critical-only channel.
                    severity:
                        match === null ||
                        message.severity === 'resolved' ||
                        SEVERITY_RANK[match.rule.severity] <=
                            SEVERITY_RANK[message.severity]
                            ? null
                            : match.rule.severity,
                })
            })
        }

        /** Shared delivery path for outbox events and computed platform alerts. */
        private dispatchMessage(
            message: NotificationMessage,
            options: DeliveryOptions & {
                readonly preferences?: boolean
            } = {}
        ): Effect.Effect<void, StorageFailure | NotificationDispatchFailed> {
            const { repository, control, alerts, now, triggerRunbooks } = this
            return Effect.gen({ self: this }, function* () {
                const delivered: NotificationMessage =
                    options.severity === null || options.severity === undefined
                        ? message
                        : { ...message, severity: options.severity }
                const eligible = yield* repository.findChannelsForEvent({
                    projectId: delivered.projectId,
                    eventType: delivered.eventType,
                    severity: delivered.severity,
                })
                // The repository already applies the same predicate; repeating it here
                // keeps the rule at the point of delivery even if a store implementation
                // forgets one half of the matrix.
                const accepting = eligible.filter((channel) =>
                    channelAcceptsEvent(
                        channel,
                        delivered.eventType,
                        delivered.severity
                    )
                )
                const channels =
                    options.channelIds === null ||
                    options.channelIds === undefined
                        ? accepting
                        : accepting.filter((channel) =>
                              options.channelIds?.includes(channel.id)
                          )

                // A maintenance window silences every channel, including personal
                // digests — but only fault-shaped events (see
                // `maintenance-rules.ts`): the operator asked for the window, not for
                // one transport to keep ringing, and a hard failure is never noise
                // the window accounts for. The suppression is a ledger row per
                // channel, so the screen can explain the silence afterwards; the
                // fault/suppression ledger gets exactly one row per decision.
                const maintenance =
                    control === null
                        ? null
                        : yield* control.evaluateMaintenance({
                              projectId:
                                  options.projectId ?? delivered.projectId,
                              serviceId: options.serviceId ?? null,
                              nodeId: options.nodeId ?? null,
                              at: new Date(now()),
                          })
                if (maintenance?.notificationsSuppressed === true) {
                    const window =
                        maintenance.active.find(
                            (entry) => entry.suppressNotifications
                        ) ?? null
                    const windowName = window?.name ?? 'unknown'
                    const ledgerScope = {
                        window,
                        eventId: delivered.eventId,
                        eventType: delivered.eventType,
                        projectId: options.projectId ?? delivered.projectId,
                        serviceId: options.serviceId ?? null,
                        nodeId: options.nodeId ?? null,
                    }
                    if (isMaintenanceSuppressible(delivered.eventType)) {
                        const reason = `maintenance window '${windowName}' suppresses notifications`
                        yield* this.recordMaintenanceLedger({
                            ...ledgerScope,
                            suppressed: true,
                            reason,
                        })
                        yield* Effect.forEach(
                            channels,
                            (channel) =>
                                repository.recordDelivery({
                                    eventId: delivered.eventId,
                                    channelId: channel.id,
                                    incidentId: null,
                                    ruleId: options.ruleId ?? null,
                                    status: 'suppressed',
                                    error: reason,
                                    attempts: 0,
                                }),
                            { concurrency: 4, discard: true }
                        )
                        return
                    }
                    // Not suppressible: record the refusal and deliver normally
                    // below — never return early for a hard/unknown failure.
                    yield* this.recordMaintenanceLedger({
                        ...ledgerScope,
                        suppressed: false,
                        reason: `${maintenanceSuppressionCategoryOf(delivered.eventType)} failure '${delivered.eventType}' is not suppressible during maintenance window '${windowName}'`,
                    })
                }

                // An ad-hoc silence is evaluated immediately before delivery and after
                // maintenance: the operator's "stop paging now" beats the schedule, and
                // the ledger still records one suppressed row per channel.
                const silence =
                    alerts === null
                        ? null
                        : yield* alerts.evaluateSilences({
                              ruleId: options.ruleId ?? null,
                              projectId:
                                  options.projectId ?? delivered.projectId,
                              serviceId: options.serviceId ?? null,
                              labels:
                                  options.labels ??
                                  alertSignalLabels({
                                      eventType: delivered.eventType,
                                      projectId: delivered.projectId,
                                      severity: delivered.severity,
                                  }),
                              at: new Date(now()),
                          })
                if (silence?.silenced === true) {
                    const reason = silence.reason ?? 'silenced'
                    yield* Effect.forEach(
                        channels,
                        (channel) =>
                            repository.recordDelivery({
                                eventId: delivered.eventId,
                                channelId: channel.id,
                                incidentId: null,
                                ruleId: options.ruleId ?? null,
                                status: 'suppressed',
                                error: reason,
                                attempts: 0,
                            }),
                        { concurrency: 4, discard: true }
                    )
                    return
                }

                // A fitting runbook is triggered once for a real incident, not on
                // every cooldown repeat: an already-open incident on every accepting
                // channel means this alert was delivered before.
                if (
                    triggerRunbooks !== null &&
                    channels.length > 0 &&
                    !isRecoveryEvent(delivered.eventType)
                ) {
                    const openIncidents = yield* Effect.forEach(
                        channels,
                        (channel) =>
                            repository.findOpenIncident(
                                channel.id,
                                delivered.resourceKey
                            ),
                        { concurrency: 1 }
                    )
                    if (openIncidents.some((incident) => incident === null)) {
                        const reason =
                            `${delivered.title}: ${delivered.body}`.slice(
                                0,
                                2_000
                            )
                        yield* triggerRunbooks({
                            trigger: delivered.eventType.startsWith('incident.')
                                ? 'incident'
                                : 'alert',
                            dedupeKey: delivered.resourceKey,
                            reason,
                            eventType: delivered.eventType,
                            eventId: delivered.eventId,
                            projectId: options.projectId ?? delivered.projectId,
                            serviceId: options.serviceId ?? null,
                        }).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runbook trigger for '${delivered.eventType}' (${delivered.resourceKey}) failed: ${String(cause)}`
                                )
                            )
                        )
                    }
                }

                const failures: NotificationDispatchFailed[] = []
                yield* Effect.forEach(
                    channels,
                    (channel) =>
                        this.deliverChannel(channel, delivered, options).pipe(
                            Effect.catchIf(
                                (error) =>
                                    error instanceof NotificationDispatchFailed,
                                (failure) =>
                                    Effect.sync(() => {
                                        failures.push(failure)
                                    })
                            )
                        ),
                    { concurrency: 4, discard: true }
                )

                // Personal routes are evaluated after the shared channels: one person's
                // quiet hours must not stop the team channel, and a digest is a separate
                // delivery ledger row on the person's managed channel.
                if (options.preferences !== false) {
                    const preferenceFailures =
                        yield* this.deliverPreferences(delivered)
                    failures.push(...preferenceFailures)
                }

                const first = failures[0]
                // One failed channel is enough to keep the outbox row for a retry; the
                // channels that succeeded are skipped by the delivery memo.
                if (first !== undefined) return yield* Effect.fail(first)
            })
        }

        dispatchAlert(
            input: Parameters<NotificationDispatcherShape['dispatchAlert']>[0]
        ): ReturnType<NotificationDispatcherShape['dispatchAlert']> {
            return this.dispatchMessage(input.message, {
                ruleId: input.ruleId ?? null,
                channelIds: input.channelIds ?? null,
                cooldownMs: input.cooldownMs ?? null,
                severity: input.severity ?? null,
                projectId: input.projectId ?? input.message.projectId,
                serviceId: input.serviceId ?? null,
                nodeId: input.nodeId ?? null,
                labels: input.labels,
            })
        }

        /**
         * Deliver the event to the people whose preferences accept it.
         *
         * An immediate plan goes through the same `deliverChannel` path as a shared
         * channel (cooldown, one-open-incident, ledger). A held/digest plan is queued
         * durably and recorded as a suppression on the person's channel; the digest
         * worker sends it when `due_at` passes.
         */
        private deliverPreferences(
            message: NotificationMessage
        ): Effect.Effect<NotificationDispatchFailed[], StorageFailure> {
            const { control, repository, now } = this
            if (control === null) return Effect.succeed([])
            return Effect.gen({ self: this }, function* () {
                const at = new Date(now())
                const targets = yield* control.resolvePreferenceTargets({
                    message,
                    at,
                })
                const failures: NotificationDispatchFailed[] = []
                yield* Effect.forEach(
                    targets,
                    (target) =>
                        Effect.gen({ self: this }, function* () {
                            if (target.plan.kind === 'immediate') {
                                yield* this.deliverChannel(
                                    target.channel,
                                    message
                                ).pipe(
                                    Effect.catchIf(
                                        (error) =>
                                            error instanceof
                                            NotificationDispatchFailed,
                                        (failure) =>
                                            Effect.sync(() => {
                                                failures.push(failure)
                                            })
                                    )
                                )
                                return
                            }

                            const dueAt = target.plan.dueAt
                            yield* control.enqueueDigest({
                                userId: target.userId,
                                channelId: target.channel.id,
                                dueAt,
                                message,
                            })
                            yield* repository.recordDelivery({
                                eventId: message.eventId,
                                channelId: target.channel.id,
                                incidentId: null,
                                status: 'suppressed',
                                error:
                                    target.plan.kind === 'held'
                                        ? `quiet hours until ${dueAt.toISOString()}`
                                        : `digest due ${dueAt.toISOString()}`,
                                attempts: 0,
                            })
                        }),
                    { concurrency: 2, discard: true }
                )
                return failures
            })
        }

        deliverToChannel(
            input: Parameters<
                NotificationDispatcherShape['deliverToChannel']
            >[0]
        ): ReturnType<NotificationDispatcherShape['deliverToChannel']> {
            const { repository } = this
            return Effect.gen({ self: this }, function* () {
                const channel = yield* repository.findChannel(input.channelId)
                if (channel === null)
                    return yield* new NotificationChannelNotFound({
                        channelId: input.channelId,
                    })
                const message: NotificationMessage = {
                    ...input.message,
                    eventId: input.eventId,
                }
                if (!channel.enabled) {
                    yield* repository.recordDelivery({
                        eventId: input.eventId,
                        channelId: channel.id,
                        incidentId: input.incidentId,
                        status: 'failed',
                        error: 'channel is disabled',
                        attempts: 0,
                    })
                    return {
                        delivered: false,
                        error: 'channel is disabled',
                    }
                }
                if (
                    !channelAcceptsEvent(
                        channel,
                        message.eventType,
                        message.severity
                    )
                ) {
                    const error = `channel is muted for ${message.eventType}`
                    yield* repository.recordDelivery({
                        eventId: input.eventId,
                        channelId: channel.id,
                        incidentId: input.incidentId,
                        status: 'suppressed',
                        error,
                        attempts: 0,
                    })
                    return { delivered: false, error }
                }
                // An escalation is a page, not an escape hatch from an operator's
                // maintenance window. Scope ids come from the incident's own
                // `<kind>:<id>` key when the message does not carry them.
                if (this.control !== null) {
                    const scope = scopeOfResourceKey(message.resourceKey)
                    const maintenance = yield* this.control.evaluateMaintenance(
                        {
                            projectId: message.projectId,
                            serviceId: scope.serviceId,
                            nodeId: scope.nodeId,
                            at: new Date(this.now()),
                        }
                    )
                    if (maintenance.notificationsSuppressed) {
                        const window =
                            maintenance.active.find(
                                (entry) => entry.suppressNotifications
                            ) ?? null
                        const windowName = window?.name ?? 'unknown'
                        const ledgerScope = {
                            window,
                            eventId: input.eventId,
                            eventType: message.eventType,
                            projectId: message.projectId,
                            serviceId: scope.serviceId,
                            nodeId: scope.nodeId,
                        }
                        if (isMaintenanceSuppressible(message.eventType)) {
                            const error = `maintenance window '${windowName}' suppresses notifications`
                            yield* this.recordMaintenanceLedger({
                                ...ledgerScope,
                                suppressed: true,
                                reason: error,
                            })
                            yield* repository.recordDelivery({
                                eventId: input.eventId,
                                channelId: channel.id,
                                incidentId: input.incidentId,
                                status: 'suppressed',
                                error,
                                attempts: 0,
                            })
                            return { delivered: false, error }
                        }
                        // Not suppressible: record the refusal and fall through
                        // to the send below — an escalation of a hard failure
                        // must page even inside a maintenance window.
                        yield* this.recordMaintenanceLedger({
                            ...ledgerScope,
                            suppressed: false,
                            reason: `${maintenanceSuppressionCategoryOf(message.eventType)} failure '${message.eventType}' is not suppressible during maintenance window '${windowName}'`,
                        })
                    }
                }
                // A silence is a page-level stop, not a channel preference: an
                // escalation thread must not keep paging through the operator's
                // explicit "we are working on it" window either.
                if (this.alerts !== null) {
                    const scope = scopeOfResourceKey(message.resourceKey)
                    const silence = yield* this.alerts.evaluateSilences({
                        ruleId: null,
                        projectId: message.projectId,
                        serviceId: scope.serviceId,
                        labels: alertSignalLabels({
                            eventType: message.eventType,
                            projectId: message.projectId,
                            serviceId: scope.serviceId,
                            severity: message.severity,
                        }),
                        at: new Date(this.now()),
                    })
                    if (silence.silenced) {
                        const error = silence.reason ?? 'silenced'
                        yield* repository.recordDelivery({
                            eventId: input.eventId,
                            channelId: channel.id,
                            incidentId: input.incidentId,
                            status: 'suppressed',
                            error,
                            attempts: 0,
                        })
                        return { delivered: false, error }
                    }
                }
                return yield* this.send(channel, message, input.incidentId)
            })
        }

        testChannel(
            channelId: string
        ): Effect.Effect<
            DeliveryOutcome,
            StorageFailure | NotificationChannelNotFound
        > {
            const { repository, adapters, testBudgetMs } = this
            return Effect.gen(function* () {
                const channel = yield* repository.findChannel(channelId)
                if (channel === null)
                    return yield* new NotificationChannelNotFound({ channelId })
                const adapter = adapters.get(channel.kind)
                // A test IS a delivery attempt: writing the row before returning is
                // what makes "last attempt" survive a reload (`OBS-024`).
                const eventId = randomUUID()
                // The adapter gets a tighter budget than the dispatcher's own answer
                // deadline: the adapter can stop on its own terms (HTTP timeout, SMTP
                // watchdog), and the backstop covers an adapter that cannot be
                // interrupted (an `Effect.promise` still waiting on a socket).
                const outcome: DeliveryOutcome =
                    adapter === null
                        ? {
                              delivered: false,
                              error: `no adapter registered for '${channel.kind}'`,
                          }
                        : yield* adapter
                              .send(
                                  targetOf(channel),
                                  {
                                      eventId,
                                      eventType: 'notification.test',
                                      severity: 'info',
                                      title: `Test notification — ${channel.name}`,
                                      body: 'This is a real delivery from Deployer: your channel is configured correctly.',
                                      resourceKey: `notification-channel:${channel.id}`,
                                      projectId: channel.projectId,
                                      occurredAt: new Date().toISOString(),
                                      link: null,
                                  },
                                  {
                                      maxAttempts: CHANNEL_TEST_MAX_ATTEMPTS,
                                      budgetMs: testBudgetMs,
                                  }
                              )
                              .pipe(
                                  Effect.timeoutOrElse({
                                      duration:
                                          testBudgetMs +
                                          CHANNEL_TEST_OVERRUN_MS,
                                      orElse: () =>
                                          Effect.succeed({
                                              delivered: false,
                                              error: `test timed out after ${String(testBudgetMs)}ms`,
                                              attempts:
                                                  CHANNEL_TEST_MAX_ATTEMPTS,
                                          }),
                                  })
                              )

                // Outside the timed scope on purpose: a timed-out test still has to
                // write one failed row, or the screen would show nothing at all.
                yield* repository.recordDelivery({
                    eventId,
                    channelId: channel.id,
                    incidentId: null,
                    status: outcome.delivered ? 'delivered' : 'failed',
                    statusCode: outcome.statusCode,
                    error: outcome.error,
                    attempts: outcome.attempts ?? 1,
                })
                return outcome
            })
        }
    }
}
