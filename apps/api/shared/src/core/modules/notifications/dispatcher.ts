import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { channelAcceptsEvent, parseChannelSecrets } from './channel-config'
import {
    CHANNEL_TEST_BUDGET_MS,
    CHANNEL_TEST_MAX_ATTEMPTS,
    CHANNEL_TEST_OVERRUN_MS,
} from './channels/test-budget'
import { NotificationChannelNotFound } from './errors'
import { buildNotificationMessage } from './event-message'
import {
    enrichNotificationEvent,
    normalizeNotificationEvent,
} from './event-normalization'
import {
    isRecoveryEvent,
    type ChannelTarget,
    type DeliveryOutcome,
    type NotificationMessage,
} from './types'

import type { ChannelAdapterRegistryShape } from './channels/registry'
import type {
    NotificationChannelRow,
    NotificationRepositoryShape,
} from './repository'
import type { StorageFailure } from '../database/storage'

/** A service that stays down must not page once a minute: one delivery per cooldown window. */
export const DEFAULT_COOLDOWN_MS = 15 * 60 * 1000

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

export type NotificationDispatcherShape = {
    /** Consumer entry point: one envelope in, at most one delivery per enabled channel. */
    readonly handle: (
        event: CoreDomainEventEnvelope
    ) => Effect.Effect<void, StorageFailure | NotificationDispatchFailed>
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
            private readonly testBudgetMs: number = CHANNEL_TEST_BUDGET_MS
        ) {}

        /** Once per project per process: settings name email recipients but no channel row carries them (`OBS-016`). */
        private readonly warnedEmailProjects = new Set<string>()

        private warnEmailUnavailable(
            projectId: string | null
        ): Effect.Effect<void> {
            if (projectId === null || this.warnedEmailProjects.has(projectId))
                return Effect.void
            this.warnedEmailProjects.add(projectId)
            return Effect.logWarning(
                `notification settings for project ${projectId} name email recipients, ` +
                    'but they are not materialized into an email channel (OBS-016): create an email channel to deliver them'
            )
        }

        /** One attempt, memoized per (event, channel). */
        private send(
            channel: NotificationChannelRow,
            message: NotificationMessage,
            incidentId: string | null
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

        private deliverChannel(
            channel: NotificationChannelRow,
            message: NotificationMessage
        ): Effect.Effect<void, StorageFailure | NotificationDispatchFailed> {
            const { repository, cooldownMs, now } = this
            return Effect.gen({ self: this }, function* () {
                const incident = yield* repository.findOpenIncident(
                    channel.id,
                    message.resourceKey
                )

                if (isRecoveryEvent(message.eventType)) {
                    // No incident means nothing was ever alerted: a "resolved" now would
                    // be the first thing the operator hears about a non-event.
                    if (incident === null) return
                    yield* this.send(channel, message, incident.id)
                    yield* repository.resolveIncident(incident.id)
                    return
                }

                const last = incident?.lastNotifiedAt ?? null
                if (last !== null && now() - last.getTime() < cooldownMs) {
                    yield* repository.recordDelivery({
                        eventId: message.eventId,
                        channelId: channel.id,
                        incidentId: incident?.id ?? null,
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

                yield* this.send(channel, message, open.id)
                yield* repository.touchIncident(open.id)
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
                // and its cooldown, instead of a second "legacy" delivery path.
                const rules = yield* repository.syncAlertRules(context)
                if (rules.emailRecipients > 0) {
                    yield* this.warnEmailUnavailable(context.projectId)
                }

                const eligible = yield* repository.findChannelsForEvent({
                    projectId: message.projectId,
                    eventType: message.eventType,
                    severity: message.severity,
                })
                // The repository already applies the same predicate; repeating it here
                // keeps the rule at the point of delivery even if a store implementation
                // forgets one half of the matrix.
                const channels = eligible.filter((channel) =>
                    channelAcceptsEvent(
                        channel,
                        message.eventType,
                        message.severity
                    )
                )

                const failures: NotificationDispatchFailed[] = []
                yield* Effect.forEach(
                    channels,
                    (channel) =>
                        this.deliverChannel(channel, message).pipe(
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

                const first = failures[0]
                // One failed channel is enough to keep the outbox row for a retry; the
                // channels that succeeded are skipped by the delivery memo.
                if (first !== undefined) return yield* Effect.fail(first)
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
