import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

import { Context, Effect, Schedule } from 'effect'

import type {
    HeartbeatNotificationDeliveries,
    HeartbeatNotificationDelivery,
} from '@deployer/bff-contracts/modules/monitors/heartbeat-notifications'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    channelReadiness,
    NotificationChannelNotFound,
    NotificationDispatchFailed,
    NotificationDispatcher,
    NotificationRepository,
    parseChannelSecrets,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    NotificationChannelRow,
    NotificationMessage,
    NotificationSeverity,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    normalizeHeartbeatNotificationOutcome,
    type HeartbeatNotificationEvent,
    type HeartbeatNotificationOutcome,
    type HeartbeatNotificationOutcomeCounts,
    type HeartbeatNotificationPortShape,
} from '../heartbeat-notification.port'
import {
    HeartbeatNotificationChannelUnavailableError,
    HeartbeatMonitorNotFoundError,
} from '../monitoring.errors'
import { HeartbeatMonitorRepository } from '../repositories/heartbeat-monitor.repository'
import {
    HeartbeatNotificationLedgerRepository,
    toHeartbeatNotificationRoute,
    type HeartbeatNotificationDeliveryRecord,
    type HeartbeatNotificationRetryRecord,
} from '../repositories/heartbeat-notification.repository'
import {
    heartbeatDeliveryEventId,
    heartbeatNotificationMessage,
    heartbeatNotificationRetryDelayMs,
    heartbeatTestEventId,
    heartbeatTestMessage,
    HEARTBEAT_NOTIFICATION_CHANNEL_DEPENDENCY,
    HEARTBEAT_NOTIFICATION_CHANNEL_MANUAL_PATH,
    HEARTBEAT_NOTIFICATION_DEPENDENCY,
    HEARTBEAT_NOTIFICATION_EVENT_TYPES,
    HEARTBEAT_NOTIFICATION_MANUAL_PATH,
    HEARTBEAT_NOTIFICATION_RETRY_BATCH_SIZE,
    HEARTBEAT_NOTIFICATION_RETRY_CLAIM_TTL_MS,
    HEARTBEAT_NOTIFICATION_RETRY_INTERVAL_MS,
    HEARTBEAT_NOTIFICATION_RETRY_MAX_ATTEMPTS,
    HEARTBEAT_NOTIFICATION_SEVERITIES,
    HEARTBEAT_NOTIFICATION_STORE_DEPENDENCY,
    HEARTBEAT_NOTIFICATION_TRANSPORT_DEPENDENCY,
    matchHeartbeatNotificationRoutes,
} from '../rules/heartbeat-notification.rules'

import type { PlatformAuditServiceShape } from '../../platform-audit/services/platform-audit.service'


/** Retry tick result exposed for tests and lifecycle logs. */
export type HeartbeatNotificationRetryResult = {
    readonly claimed: number
    readonly retried: number
    readonly delivered: number
    readonly failed: number
    readonly suppressed: number
    readonly notConfigured: number
}

export type HeartbeatNotificationServiceOptions = {
    readonly now?: () => Date
    readonly owner?: string
    readonly intervalMs?: number
    readonly batchSize?: number
    readonly claimTtlMs?: number
    readonly maxAttempts?: number
    readonly baseDelayMs?: number
    readonly maxDelayMs?: number
}

type HeartbeatNotificationDeps =
    | HeartbeatNotificationLedgerRepository
    | HeartbeatMonitorRepository
    | NotificationRepository
    | NotificationDispatcher
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type HeartbeatNotificationServiceShape =
    ServiceLifecycleShape<HeartbeatNotificationDeps> & {
        readonly notify: HeartbeatNotificationPortShape['notify']
        readonly testSend: (input: {
            readonly actorUserId: string
            readonly actorLabel: string
            readonly monitorId: string
            readonly channelId: string
            readonly idempotencyKey?: string | undefined
        }) => Effect.Effect<
            HeartbeatNotificationDelivery,
            | HeartbeatMonitorNotFoundError
            | HeartbeatNotificationChannelUnavailableError
            | StorageFailure,
            | HeartbeatNotificationLedgerRepository
            | HeartbeatMonitorRepository
            | NotificationRepository
            | NotificationDispatcher
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >
        readonly listDeliveries: (
            monitorId: string,
            query: { readonly limit: number }
        ) => Effect.Effect<
            HeartbeatNotificationDeliveries,
            HeartbeatMonitorNotFoundError | StorageFailure,
            | HeartbeatNotificationLedgerRepository
            | HeartbeatMonitorRepository
            | DatabasePort
        >
        readonly retryDue: (
            at?: Date
        ) => Effect.Effect<
            HeartbeatNotificationRetryResult,
            never,
            | HeartbeatNotificationLedgerRepository
            | NotificationRepository
            | NotificationDispatcher
            | DatabasePort
        >
    }

type HeartbeatNotificationAttemptResult = {
    readonly status: 'delivered' | 'failed' | 'suppressed' | 'not_configured'
    readonly error: string | null
    readonly statusCode: number | null
}

type HeartbeatNotificationChannelResult = {
    readonly channelId: string
    readonly routeId: string | null
    readonly status: 'delivered' | 'failed' | 'suppressed' | 'not_configured'
    readonly error: string | null
}

function causeText(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    return String(cause)
}

function ignoreFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    warning: string
): Effect.Effect<void, never, R> {
    return effect.pipe(
        Effect.catchCause((cause) =>
            Effect.logWarning(`${warning}: ${causeText(cause)}`)
        )
    )
}

function iso(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function toDeliveryView(
    row: HeartbeatNotificationDeliveryRecord
): HeartbeatNotificationDelivery {
    return {
        id: row.id,
        monitorId: row.monitorId,
        eventId: row.eventId,
        deliveryEventId: row.deliveryEventId,
        kind: row.kind,
        channelId: row.channelId,
        routeId: row.routeId,
        status: row.status,
        attempts: row.attempts,
        nextAttemptAt: iso(row.nextAttemptAt),
        lastError: row.lastError,
        statusCode: row.statusCode,
        deliveredAt: iso(row.deliveredAt),
        occurredAt: row.occurredAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function emptyCounts(): {
    -readonly [K in keyof HeartbeatNotificationOutcomeCounts]: number
} {
    return {
        delivered: 0,
        failed: 0,
        pending: 0,
        suppressed: 0,
        notConfigured: 0,
    }
}

function outcomeSummary(outcome: HeartbeatNotificationOutcome): string {
    const dependency =
        outcome.dependency === null ? '' : ` [${outcome.dependency}]`
    const counts = outcome.counts
    if (counts === undefined)
        return `${outcome.status}${dependency}${outcome.reason === null ? '' : `: ${outcome.reason}`}`
    return `${outcome.status}${dependency} (delivered ${String(counts.delivered)}, failed ${String(counts.failed)}, pending ${String(counts.pending)}, suppressed ${String(counts.suppressed)}, not configured ${String(counts.notConfigured)})${outcome.reason === null ? '' : `: ${outcome.reason}`}`
}

function aggregateOutcome(
    results: readonly HeartbeatNotificationChannelResult[]
): HeartbeatNotificationOutcome {
    const counts = emptyCounts()
    for (const result of results) {
        if (result.status === 'delivered') counts.delivered += 1
        else if (result.status === 'failed') counts.failed += 1
        else if (result.status === 'suppressed') counts.suppressed += 1
        else counts.notConfigured += 1
    }
    const details = results
        .filter((result) => result.status !== 'delivered')
        .map(
            (result) =>
                `${result.channelId}: ${result.status}${result.error === null ? '' : ` (${result.error})`}`
        )
    const summary = details.join('; ')
    if (counts.delivered > 0) {
        if (
            counts.failed === 0 &&
            counts.notConfigured === 0 &&
            counts.suppressed === 0 &&
            counts.pending === 0
        ) {
            return normalizeHeartbeatNotificationOutcome({
                status: 'delivered',
                dependency: null,
                reason: null,
                counts,
            })
        }
        return normalizeHeartbeatNotificationOutcome({
            status: 'partial',
            dependency:
                counts.notConfigured > 0
                    ? HEARTBEAT_NOTIFICATION_DEPENDENCY
                    : HEARTBEAT_NOTIFICATION_TRANSPORT_DEPENDENCY,
            reason: summary.slice(0, 800),
            counts,
        })
    }
    if (
        counts.failed === 0 &&
        counts.notConfigured === 0 &&
        counts.suppressed > 0
    ) {
        return normalizeHeartbeatNotificationOutcome({
            status: 'suppressed',
            dependency: null,
            reason: summary.slice(0, 800),
            counts,
        })
    }
    if (counts.notConfigured > 0) {
        return normalizeHeartbeatNotificationOutcome({
            status: 'refused',
            dependency: HEARTBEAT_NOTIFICATION_DEPENDENCY,
            reason: `${summary} ${HEARTBEAT_NOTIFICATION_MANUAL_PATH}`.slice(
                0,
                800
            ),
            counts,
        })
    }
    return normalizeHeartbeatNotificationOutcome({
        status: 'refused',
        dependency: HEARTBEAT_NOTIFICATION_TRANSPORT_DEPENDENCY,
        reason: (summary || 'No channel accepted the notification.').slice(
            0,
            800
        ),
        counts,
    })
}

function retryMessage(
    row: HeartbeatNotificationRetryRecord
): NotificationMessage {
    const kind = row.kind === 'test' ? null : row.kind
    const eventType =
        kind === null
            ? 'notification.test'
            : HEARTBEAT_NOTIFICATION_EVENT_TYPES[kind]
    const severity: NotificationSeverity =
        kind === null ? 'info' : HEARTBEAT_NOTIFICATION_SEVERITIES[kind]
    return {
        eventId: row.deliveryEventId,
        eventType,
        severity,
        title: row.title,
        body: row.body,
        resourceKey: `heartbeat-monitor:${row.monitorId}`,
        projectId: row.projectId,
        occurredAt: row.occurredAt.toISOString(),
        link: row.link,
    }
}

function channelReadinessReason(
    channel: NotificationChannelRow | null
): string | null {
    if (channel === null) return 'the routed channel no longer exists'
    if (!channel.enabled) return 'the routed channel is disabled'
    const readiness = channelReadiness({
        kind: channel.kind,
        target: channel.target,
        config: channel.config,
        secrets: parseChannelSecrets(channel.secrets),
    })
    return readiness.configured
        ? null
        : (readiness.reason ?? 'the channel is not configured')
}

/**
 * Heartbeat notification dispatcher, ledger reader and retry worker.
 *
 * ── WHY THIS IS THE REAL DISPATCHER ─────────────────────────────────────────
 * Transitions resolve enabled notification routes for the monitor's project /
 * service scope, fan out to each configured channel through the shared
 * `NotificationDispatcher.deliverToChannel` (same adapters, maintenance/silence
 * evaluation and transport ledger), persist a per-channel row in the heartbeat
 * ledger with a deterministic delivery event id, and audit the outcome with the
 * system actor that produced the transition. No route or no configured channel
 * persists `not_configured` and returns a typed refusal naming
 * `notification-route` + the manual path — never a fake delivery.
 *
 * ── WHY THE LIFECYCLE RETRIES ───────────────────────────────────────────────
 * Failed channel deliveries are retried by the `run` lifecycle loop (no
 * controller polling). Rows are claimed with a TTL lease (`FOR UPDATE SKIP
 * LOCKED` in the repository), attempt counts and `next_attempt_at` carry a
 * bounded exponential backoff, and a row that exhausts the budget stays
 * `failed` with `next_attempt_at = null` for the operator to see.
 */
export class HeartbeatNotificationService extends Context.Service<
    HeartbeatNotificationService,
    HeartbeatNotificationServiceShape
>()('bff/HeartbeatNotificationService') {
    static readonly live = class HeartbeatNotificationServiceImpl implements HeartbeatNotificationServiceShape {
        constructor(
            private readonly options: HeartbeatNotificationServiceOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private owner(): string {
            return this.options.owner ?? `${hostname()}:${String(process.pid)}`
        }

        private intervalMs(): number {
            return Math.max(
                1_000,
                Math.trunc(
                    this.options.intervalMs ??
                        HEARTBEAT_NOTIFICATION_RETRY_INTERVAL_MS
                )
            )
        }

        private batchSize(): number {
            return Math.min(
                Math.max(
                    1,
                    Math.trunc(
                        this.options.batchSize ??
                            HEARTBEAT_NOTIFICATION_RETRY_BATCH_SIZE
                    )
                ),
                500
            )
        }

        private claimTtlMs(): number {
            return Math.max(
                1,
                Math.trunc(
                    this.options.claimTtlMs ??
                        HEARTBEAT_NOTIFICATION_RETRY_CLAIM_TTL_MS
                )
            )
        }

        private maxAttempts(): number {
            return Math.max(
                1,
                Math.trunc(
                    this.options.maxAttempts ??
                        HEARTBEAT_NOTIFICATION_RETRY_MAX_ATTEMPTS
                )
            )
        }

        private retryDelayMs(failedAttempt: number): number {
            return heartbeatNotificationRetryDelayMs(failedAttempt, {
                baseDelayMs: this.options.baseDelayMs,
                maxDelayMs: this.options.maxDelayMs,
            })
        }

        run(): Effect.Effect<void, unknown, HeartbeatNotificationDeps> {
            return Effect.repeat(
                Effect.suspend(() => this.retryDue()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `heartbeat notification retry tick failed: ${causeText(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.intervalMs())
            ).pipe(Effect.asVoid)
        }

        private attempt(input: {
            readonly row: HeartbeatNotificationDeliveryRecord
            readonly message: NotificationMessage
            readonly channelId: string
            readonly at: Date
            readonly maxAttempts: number
            readonly owner?: string
        }): Effect.Effect<
            HeartbeatNotificationAttemptResult,
            never,
            | HeartbeatNotificationLedgerRepository
            | NotificationRepository
            | NotificationDispatcher
            | DatabasePort
        > {
            return Effect.gen({ self: this }, function* () {
                const ledger = yield* HeartbeatNotificationLedgerRepository
                const notifications = yield* NotificationRepository
                const dispatcher = yield* NotificationDispatcher
                const nextAttempts = input.row.attempts + 1
                const result = yield* Effect.result(
                    dispatcher.deliverToChannel({
                        channelId: input.channelId,
                        eventId: input.message.eventId,
                        incidentId: null,
                        message: input.message,
                    })
                )
                if (result._tag === 'Failure') {
                    const failure = result.failure
                    if (failure instanceof NotificationChannelNotFound) {
                        const error = 'the channel was deleted'
                        yield* ignoreFailure(
                            ledger.markDeliveryNotConfigured(input.row.id, {
                                at: input.at,
                                error,
                                owner: input.owner,
                            }),
                            'heartbeat notification ledger not-configured write failed'
                        )
                        return {
                            status: 'not_configured' as const,
                            error,
                            statusCode: null,
                        }
                    }
                    const error =
                        failure instanceof NotificationDispatchFailed
                            ? failure.reason
                            : causeText(failure)
                    const retryable = nextAttempts < input.maxAttempts
                    yield* ignoreFailure(
                        ledger.markDeliveryFailed(input.row.id, {
                            at: input.at,
                            attempts: nextAttempts,
                            nextAttemptAt: retryable
                                ? new Date(
                                      input.at.getTime() +
                                          this.retryDelayMs(nextAttempts)
                                  )
                                : null,
                            lastError: error,
                            statusCode: null,
                            owner: input.owner,
                        }),
                        'heartbeat notification ledger failure write failed'
                    )
                    return {
                        status: 'failed' as const,
                        error,
                        statusCode: null,
                    }
                }
                const outcome = result.success
                if (outcome.delivered) {
                    yield* ignoreFailure(
                        ledger.markDeliveryDelivered(input.row.id, {
                            at: input.at,
                            attempts: nextAttempts,
                            statusCode: outcome.statusCode ?? null,
                            owner: input.owner,
                        }),
                        'heartbeat notification ledger delivered write failed'
                    )
                    return {
                        status: 'delivered' as const,
                        error: null,
                        statusCode: outcome.statusCode ?? null,
                    }
                }
                const recorded = yield* notifications
                    .findDelivery(input.message.eventId, input.channelId)
                    .pipe(Effect.catchCause(() => Effect.succeed(null)))
                if (recorded?.status === 'suppressed') {
                    const error = outcome.error ?? 'suppressed'
                    yield* ignoreFailure(
                        ledger.markDeliverySuppressed(input.row.id, {
                            at: input.at,
                            attempts: nextAttempts,
                            lastError: error,
                            owner: input.owner,
                        }),
                        'heartbeat notification ledger suppressed write failed'
                    )
                    return {
                        status: 'suppressed' as const,
                        error,
                        statusCode: null,
                    }
                }
                if (recorded?.status === 'delivered') {
                    yield* ignoreFailure(
                        ledger.markDeliveryDelivered(input.row.id, {
                            at: input.at,
                            attempts: nextAttempts,
                            statusCode: outcome.statusCode ?? null,
                            owner: input.owner,
                        }),
                        'heartbeat notification ledger delivered write failed'
                    )
                    return {
                        status: 'delivered' as const,
                        error: null,
                        statusCode: outcome.statusCode ?? null,
                    }
                }
                const error = outcome.error ?? 'delivery failed'
                const retryable = nextAttempts < input.maxAttempts
                yield* ignoreFailure(
                    ledger.markDeliveryFailed(input.row.id, {
                        at: input.at,
                        attempts: nextAttempts,
                        nextAttemptAt: retryable
                            ? new Date(
                                  input.at.getTime() +
                                      this.retryDelayMs(nextAttempts)
                              )
                            : null,
                        lastError: error,
                        statusCode: outcome.statusCode ?? null,
                        owner: input.owner,
                    }),
                    'heartbeat notification ledger failure write failed'
                )
                return {
                    status: 'failed' as const,
                    error,
                    statusCode: outcome.statusCode ?? null,
                }
            })
        }

        private auditOutcome(
            event: HeartbeatNotificationEvent,
            outcome: HeartbeatNotificationOutcome,
            audit: PlatformAuditServiceShape
        ): Effect.Effect<void, never, PlatformAuditRepository | DatabasePort> {
            const actorLabel =
                event.source === 'heartbeat-evaluator'
                    ? 'system:heartbeat-evaluator'
                    : 'system:heartbeat-ping'
            return audit.recordQuietly({
                actorUserId: null,
                actorLabel,
                action: 'heartbeat.notification.outcome',
                resourceType: 'heartbeat_monitor',
                resourceId: event.monitorId,
                projectId: event.projectId,
                serviceId: event.serviceId,
                summary:
                    `Heartbeat monitor "${event.name}" ${event.kind} (${event.previousState} → ${event.nextState}): ${outcomeSummary(outcome)}`.slice(
                        0,
                        2000
                    ),
                ...(outcome.reason === null
                    ? {}
                    : { metadata: { reason: outcome.reason.slice(0, 2000) } }),
                occurredAt: event.occurredAt,
            })
        }

        notify(
            event: HeartbeatNotificationEvent
        ): ReturnType<HeartbeatNotificationPortShape['notify']> {
            return Effect.gen({ self: this }, function* () {
                const audit = yield* PlatformAuditService
                const outcome = yield* Effect.gen({ self: this }, function* () {
                    const ledger = yield* HeartbeatNotificationLedgerRepository
                    const notifications = yield* NotificationRepository
                    const at = this.now()
                    const routes = yield* ledger.listEnabledRoutesForMonitor({
                        projectId: event.projectId,
                        serviceId: event.serviceId,
                    })
                    const matched = matchHeartbeatNotificationRoutes(
                        routes.map(toHeartbeatNotificationRoute),
                        {
                            kind: event.kind,
                            projectId: event.projectId,
                            serviceId: event.serviceId,
                        }
                    )
                    const message = heartbeatNotificationMessage({
                        event,
                        eventId: heartbeatDeliveryEventId(
                            event.eventId,
                            matched.channelIds[0] ?? null
                        ),
                    })
                    if (matched.channelIds.length === 0) {
                        const noRouteReason =
                            `No enabled notification route matched heartbeat ${event.kind} for this monitor. ${HEARTBEAT_NOTIFICATION_MANUAL_PATH}`.slice(
                                0,
                                800
                            )
                        yield* ledger.ensureDelivery({
                            organizationId: event.organizationId,
                            monitorId: event.monitorId,
                            eventId: event.eventId,
                            deliveryEventId: heartbeatDeliveryEventId(
                                event.eventId,
                                null
                            ),
                            kind: event.kind,
                            channelId: null,
                            routeId: null,
                            title: message.title,
                            body: message.body,
                            link: message.link,
                            occurredAt: event.occurredAt,
                            status: 'not_configured',
                            nextAttemptAt: null,
                            lastError: noRouteReason,
                        })
                        return normalizeHeartbeatNotificationOutcome({
                            status: 'refused',
                            dependency: HEARTBEAT_NOTIFICATION_DEPENDENCY,
                            reason: noRouteReason,
                            counts: {
                                delivered: 0,
                                failed: 0,
                                pending: 0,
                                suppressed: 0,
                                notConfigured: 1,
                            },
                        })
                    }
                    const results: HeartbeatNotificationChannelResult[] = []
                    for (const channelId of matched.channelIds) {
                        const routeId =
                            matched.routeIdByChannel[channelId] ?? null
                        const deliveryEventId = heartbeatDeliveryEventId(
                            event.eventId,
                            channelId
                        )
                        const channelMessage = heartbeatNotificationMessage({
                            event,
                            eventId: deliveryEventId,
                        })
                        const channel =
                            yield* notifications.findChannel(channelId)
                        const readinessProblem = channelReadinessReason(channel)
                        if (channel === null || readinessProblem !== null) {
                            const reason =
                                readinessProblem ??
                                'the routed channel is not configured'
                            yield* ledger.ensureDelivery({
                                organizationId: event.organizationId,
                                monitorId: event.monitorId,
                                eventId: event.eventId,
                                deliveryEventId,
                                kind: event.kind,
                                channelId,
                                routeId,
                                title: channelMessage.title,
                                body: channelMessage.body,
                                link: channelMessage.link,
                                occurredAt: event.occurredAt,
                                status: 'not_configured',
                                nextAttemptAt: null,
                                lastError: reason,
                            })
                            results.push({
                                channelId,
                                routeId,
                                status: 'not_configured',
                                error: reason,
                            })
                            continue
                        }
                        const ensured = yield* ledger.ensureDelivery({
                            organizationId: event.organizationId,
                            monitorId: event.monitorId,
                            eventId: event.eventId,
                            deliveryEventId,
                            kind: event.kind,
                            channelId,
                            routeId,
                            title: channelMessage.title,
                            body: channelMessage.body,
                            link: channelMessage.link,
                            occurredAt: event.occurredAt,
                            status: 'pending',
                            attempts: 0,
                            nextAttemptAt: at,
                        })
                        if (ensured.row.status === 'delivered') {
                            results.push({
                                channelId,
                                routeId,
                                status: 'delivered',
                                error: null,
                            })
                            continue
                        }
                        if (
                            ensured.row.status === 'suppressed' ||
                            ensured.row.status === 'not_configured'
                        ) {
                            results.push({
                                channelId,
                                routeId,
                                status: ensured.row.status,
                                error: ensured.row.lastError,
                            })
                            continue
                        }
                        if (
                            ensured.row.status === 'failed' &&
                            (ensured.row.nextAttemptAt === null ||
                                ensured.row.nextAttemptAt.getTime() >
                                    at.getTime())
                        ) {
                            results.push({
                                channelId,
                                routeId,
                                status: 'failed',
                                error: ensured.row.lastError,
                            })
                            continue
                        }
                        const attempt = yield* this.attempt({
                            row: ensured.row,
                            message: channelMessage,
                            channelId,
                            at,
                            maxAttempts: this.maxAttempts(),
                        })
                        results.push({
                            channelId,
                            routeId,
                            status: attempt.status,
                            error: attempt.error,
                        })
                    }
                    return aggregateOutcome(results)
                }).pipe(
                    Effect.catchCause((cause) =>
                        Effect.succeed(
                            normalizeHeartbeatNotificationOutcome({
                                status: 'refused',
                                dependency:
                                    HEARTBEAT_NOTIFICATION_STORE_DEPENDENCY,
                                reason: causeText(cause).slice(0, 500),
                            })
                        )
                    )
                )
                yield* this.auditOutcome(event, outcome, audit)
                return outcome
            })
        }

        testSend(
            input: Parameters<HeartbeatNotificationServiceShape['testSend']>[0]
        ): ReturnType<HeartbeatNotificationServiceShape['testSend']> {
            return Effect.gen({ self: this }, function* () {
                const monitors = yield* HeartbeatMonitorRepository
                const ledger = yield* HeartbeatNotificationLedgerRepository
                const notifications = yield* NotificationRepository
                const audit = yield* PlatformAuditService
                const monitor = yield* monitors.findById(input.monitorId)
                if (monitor === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: input.monitorId,
                    })
                }
                const refusal = (reason: string) =>
                    new HeartbeatNotificationChannelUnavailableError({
                        channelId: input.channelId,
                        dependency: HEARTBEAT_NOTIFICATION_CHANNEL_DEPENDENCY,
                        manualPath: HEARTBEAT_NOTIFICATION_CHANNEL_MANUAL_PATH,
                        reason,
                    })
                const channel = yield* notifications.findChannel(
                    input.channelId
                )
                if (channel === null) {
                    return yield* refusal('the channel does not exist')
                }
                if (!(
                    channel.scope === 'platform' ||
                    (monitor.projectId !== null &&
                        channel.projectId === monitor.projectId)
                )) {
                    return yield* refusal(
                        'the channel is not in the monitor project scope'
                    )
                }
                const readinessProblem = channelReadinessReason(channel)
                if (readinessProblem !== null) {
                    return yield* refusal(readinessProblem)
                }
                const at = this.now()
                const eventId =
                    input.idempotencyKey === undefined
                        ? randomUUID()
                        : heartbeatTestEventId(
                              monitor.id,
                              channel.id,
                              input.idempotencyKey
                          )
                const deliveryEventId = heartbeatDeliveryEventId(
                    eventId,
                    channel.id
                )
                const message = heartbeatTestMessage({
                    monitorId: monitor.id,
                    monitorName: monitor.name,
                    channelName: channel.name,
                    projectId: monitor.projectId,
                    occurredAt: at,
                    eventId: deliveryEventId,
                })
                const ensured = yield* ledger.ensureDelivery({
                    organizationId: monitor.organizationId,
                    monitorId: monitor.id,
                    eventId,
                    deliveryEventId,
                    kind: 'test',
                    channelId: channel.id,
                    routeId: null,
                    title: message.title,
                    body: message.body,
                    link: message.link,
                    occurredAt: at,
                    status: 'pending',
                    nextAttemptAt: at,
                })
                let row = ensured.row
                if (ensured.created || row.status === 'pending') {
                    const attempt = yield* this.attempt({
                        row,
                        message,
                        channelId: channel.id,
                        at,
                        maxAttempts: 1,
                    })
                    row = {
                        ...row,
                        status: attempt.status,
                        attempts: row.attempts + 1,
                        lastError: attempt.error,
                        statusCode: attempt.statusCode,
                        nextAttemptAt: null,
                        deliveredAt: attempt.status === 'delivered' ? at : null,
                        claimOwner: null,
                        claimExpiresAt: null,
                        updatedAt: at,
                    }
                }
                yield* audit.recordQuietly({
                    actorUserId: input.actorUserId,
                    actorLabel: input.actorLabel,
                    action: 'heartbeat.notification.test_sent',
                    resourceType: 'heartbeat_monitor',
                    resourceId: monitor.id,
                    projectId: monitor.projectId,
                    serviceId: monitor.serviceId,
                    summary:
                        `Test notification for heartbeat monitor "${monitor.name}" on channel "${channel.name}": ${row.status}`.slice(
                            0,
                            2000
                        ),
                    metadata: {
                        method: 'POST',
                        path: `/monitors/${monitor.id}/notifications/test`,
                        status: 200,
                        changedKeys: ['channelId', 'idempotencyKey'],
                        ...(row.lastError === null
                            ? {}
                            : { reason: row.lastError.slice(0, 2000) }),
                    },
                })
                return toDeliveryView(row)
            })
        }

        listDeliveries(
            monitorId: string,
            query: { readonly limit: number }
        ): ReturnType<HeartbeatNotificationServiceShape['listDeliveries']> {
            return Effect.gen({ self: this }, function* () {
                const monitors = yield* HeartbeatMonitorRepository
                const ledger = yield* HeartbeatNotificationLedgerRepository
                const monitor = yield* monitors.findById(monitorId)
                if (monitor === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId,
                    })
                }
                const rows = yield* ledger.listDeliveriesForMonitor(
                    monitorId,
                    query.limit
                )
                return {
                    items: rows.map(toDeliveryView),
                    limit: query.limit,
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        retryDue(
            at: Date = this.now()
        ): ReturnType<HeartbeatNotificationServiceShape['retryDue']> {
            return Effect.gen({ self: this }, function* () {
                const ledger = yield* HeartbeatNotificationLedgerRepository
                const owner = this.owner()
                const claimed = yield* ledger
                    .claimDueDeliveries({
                        owner,
                        at,
                        limit: this.batchSize(),
                        claimTtlMs: this.claimTtlMs(),
                    })
                    .pipe(
                        Effect.catchCause((cause) => {
                            const warning = Effect.logWarning(
                                `heartbeat notification retry claim failed: ${causeText(cause)}`
                            )
                            return warning.pipe(
                                Effect.as(
                                    [] as HeartbeatNotificationRetryRecord[]
                                )
                            )
                        })
                    )
                let delivered = 0
                let failed = 0
                let suppressed = 0
                let notConfigured = 0
                let retried = 0
                for (const row of claimed) {
                    if (row.channelId === null) continue
                    retried += 1
                    const attempt = yield* this.attempt({
                        row,
                        message: retryMessage(row),
                        channelId: row.channelId,
                        at,
                        maxAttempts: this.maxAttempts(),
                        owner,
                    })
                    if (attempt.status === 'delivered') delivered += 1
                    else if (attempt.status === 'suppressed') suppressed += 1
                    else if (attempt.status === 'not_configured')
                        notConfigured += 1
                    else failed += 1
                }
                return {
                    claimed: claimed.length,
                    retried,
                    delivered,
                    failed,
                    suppressed,
                    notConfigured,
                }
            })
        }
    }
}
