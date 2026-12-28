import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import { domainError } from '@n0safe-labs/effect-core'
import type { IdentityNotificationRouteRow as NotificationRouteRow } from '@deployer/identity-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { buildNotificationMessage } from '@deployer/shared/core/modules/notifications/event-message/event-message'
import {
    enrichNotificationEvent,
    normalizeNotificationEvent,
} from '@deployer/shared/core/modules/notifications/event-normalization/event-normalization'
import type { NotificationRepositoryShape } from '@deployer/shared/core/modules/notifications/repository'
import { isRecoveryEvent } from '@deployer/shared/core/modules/notifications/types'

import type { NotificationRouteRepositoryShape } from '../repositories/notification-route.repository'

export class NotificationRouteDispatchFailed extends domainError(
    'NotificationRouteDispatchFailed',
    'dependency_missing'
)<{ readonly eventId: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

type RouteSubject = {
    readonly eventType: string
    readonly severity: NotificationRouteRow['severities'][number]
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
}

function routeMatchesEvent(
    route: Pick<
        NotificationRouteRow,
        | 'enabled'
        | 'eventTypes'
        | 'severities'
        | 'environmentId'
        | 'scope'
        | 'projectId'
        | 'serviceId'
    >,
    subject: RouteSubject
): boolean {
    if (!route.enabled) return false
    if (
        route.eventTypes.length > 0 &&
        !route.eventTypes.includes(subject.eventType)
    )
        return false
    if (
        route.severities.length > 0 &&
        !route.severities.includes(subject.severity)
    )
        return false
    if (
        route.environmentId !== null &&
        route.environmentId !== subject.environmentId
    )
        return false
    switch (route.scope) {
        case 'platform':
            return true
        case 'project':
            return (
                route.projectId !== null &&
                route.projectId === subject.projectId
            )
        case 'service':
            return (
                route.serviceId !== null &&
                route.serviceId === subject.serviceId
            )
        case 'environment':
            return route.environmentId !== null
    }
}

function digestDeliveryEventId(routeId: string, eventId: string): string {
    const hex = createHash('sha256')
        .update(`notification-route-digest:${routeId}:${eventId}`)
        .digest('hex')
    const chars = hex.slice(0, 32)
    const variant = (
        (Number.parseInt(chars.slice(16, 17), 16) & 0x3) |
        0x8
    ).toString(16)
    return [
        chars.slice(0, 8),
        chars.slice(8, 12),
        `5${chars.slice(13, 16)}`,
        `${variant}${chars.slice(17, 20)}`,
        chars.slice(20, 32),
    ].join('-')
}

/** The consumer name a stuck routing pipeline is identified by in logs and lag. */
export const NOTIFICATION_ROUTE_CONSUMER_NAME = 'notifications.route'

const MINUTE_MS = 60_000

const failureOf = (
    eventId: string,
    reason: string
): NotificationRouteDispatchFailed =>
    new NotificationRouteDispatchFailed({ eventId, reason })

const asRecord = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object'
        ? (value as Record<string, unknown>)
        : {}

export type NotificationRouteConsumerShape = {
    /**
     * One outbox envelope in: open the acknowledgement deadlines and queue the
     * digests the matching routes ask for. It never sends: delivery stays with
     * the dispatcher, driven by the rules the route projected.
     */
    readonly handle: (
        event: CoreDomainEventEnvelope
    ) => Effect.Effect<
        void,
        StorageFailure | NotificationRouteDispatchFailed,
        DatabasePort
    >
}

/**
 * The routing consumer (`notifications.route`).
 *
 * ── WHY THIS IS NOT A SECOND DISPATCHER ─────────────────────────────────────
 * It writes route state only: an ack deadline and/or a queued digest. The
 * alert-rule projection already made the dispatcher see the route, so sending
 * twice would be a second notification system.
 *
 * ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
 * The outbox is at-least-once. Both writes are unique per `(route, event)` and
 * use `onConflictDoNothing`, so a retried envelope cannot open a second deadline
 * or queue the same digest twice. A store failure is a typed error, so the
 * outbox keeps the row and retries instead of silently dropping the route.
 *
 * ── COLLABORATORS ARE CONSTRUCTOR ARGUMENTS ─────────────────────────────────
 * The outbox hands `handle` an effect with no request service context; the
 * module passes the two stores when Nest builds the provider and supplies the
 * signing context (`DatabasePort`) to the registered handler so the route
 * store can read and write identity-owned routing state.
 */
export class NotificationRouteConsumer extends Context.Service<
    NotificationRouteConsumer,
    NotificationRouteConsumerShape
>()('identity/NotificationRouteConsumer') {
    static readonly live = class NotificationRouteConsumerImpl implements NotificationRouteConsumerShape {
        constructor(
            private readonly routes: NotificationRouteRepositoryShape,
            private readonly messages: NotificationRepositoryShape
        ) {}

        handle(
            event: CoreDomainEventEnvelope
        ): ReturnType<NotificationRouteConsumerShape['handle']> {
            const normalized = normalizeNotificationEvent(event)
            if (normalized === null) return Effect.void
            const payload = asRecord(normalized.payload)
            const { routes, messages } = this

            return Effect.gen(function* () {
                const context = yield* messages
                    .resolveEventContext({
                        projectId: payload.projectId,
                        serviceId: payload.serviceId,
                        deploymentId: payload.deploymentId,
                    })
                    .pipe(
                        Effect.mapError(() =>
                            failureOf(
                                event.eventId,
                                'the event context could not be resolved'
                            )
                        )
                    )
                const enriched = enrichNotificationEvent(normalized, context)
                const message = buildNotificationMessage(enriched)
                // Not a notifiable event: the registry says so, and silently
                // pretending otherwise would page for every bus message.
                if (message === null) return

                const candidates = yield* routes
                    .listRoutes()
                    .pipe(
                        Effect.mapError(() =>
                            failureOf(
                                event.eventId,
                                'the routing rules could not be read'
                            )
                        )
                    )
                const matched = candidates.filter((route) =>
                    routeMatchesEvent(route, {
                        eventType: message.eventType,
                        severity: message.severity,
                        projectId: context.projectId,
                        serviceId: context.serviceId,
                        environmentId: context.environmentId,
                    })
                )
                if (matched.length === 0) return

                const occurredAt = new Date(message.occurredAt)
                const occurredAtMs = Number.isFinite(occurredAt.getTime())
                    ? occurredAt.getTime()
                    : Date.now()
                const at = new Date(occurredAtMs)

                // A recovery closes the deadlines it is about, even for a route
                // that does not subscribe to the recovery event: the outage is
                // over, so nobody needs to acknowledge it any more.
                if (isRecoveryEvent(message.eventType)) {
                    yield* routes
                        .cancelPendingAcksForResource(
                            message.resourceKey,
                            new Date()
                        )
                        .pipe(
                            Effect.mapError(() =>
                                failureOf(
                                    event.eventId,
                                    'the open deadlines could not be closed'
                                )
                            )
                        )
                }

                for (const route of matched) {
                    if (
                        route.acknowledgeWithinMinutes > 0 &&
                        route.escalationPolicyId !== null &&
                        !isRecoveryEvent(message.eventType)
                    ) {
                        yield* routes
                            .createAck({
                                routeId: route.id,
                                eventId: message.eventId,
                                resourceKey: message.resourceKey,
                                escalationPolicyId: route.escalationPolicyId,
                                dueAt: new Date(
                                    occurredAtMs +
                                        route.acknowledgeWithinMinutes *
                                            MINUTE_MS
                                ),
                            })
                            .pipe(
                                Effect.mapError(() =>
                                    failureOf(
                                        event.eventId,
                                        'the acknowledgement deadline could not be stored'
                                    )
                                )
                            )
                    }

                    if (route.digestWindowMinutes > 0) {
                        yield* routes
                            .createDigest({
                                routeId: route.id,
                                eventId: message.eventId,
                                deliveryEventId: digestDeliveryEventId(
                                    route.id,
                                    message.eventId
                                ),
                                eventType: message.eventType,
                                severity: message.severity,
                                title: message.title,
                                body: message.body,
                                resourceKey: message.resourceKey,
                                projectId: message.projectId,
                                link: message.link,
                                channelIds: route.channelIds,
                                occurredAt: at,
                                dueAt: new Date(
                                    occurredAtMs +
                                        route.digestWindowMinutes * MINUTE_MS
                                ),
                            })
                            .pipe(
                                Effect.mapError(() =>
                                    failureOf(
                                        event.eventId,
                                        'the digest could not be queued'
                                    )
                                )
                            )
                    }
                }
            })
        }
    }
}
