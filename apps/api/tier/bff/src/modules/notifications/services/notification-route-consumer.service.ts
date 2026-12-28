import { Context, Effect } from 'effect'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'
import { buildNotificationMessage } from '@deployer/shared/core/modules/notifications/event-message/event-message'
import {
    enrichNotificationEvent,
    normalizeNotificationEvent,
} from '@deployer/shared/core/modules/notifications/event-normalization/event-normalization'
import { isRecoveryEvent } from '@deployer/shared/core/modules/notifications/types'

import { NotificationRouteDispatchFailed } from '../notifications.errors'
import type { NotificationRepositoryShape } from '../remote/notification.repository'
import {
    digestDeliveryEventId,
    routeMatchesEvent,
} from '../notifications.model'

import type { NotificationRouteRepositoryShape } from '../repositories/notification-route.repository'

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
        ServiceClients | PlatformSecret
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
 * signing context (`ServiceClients`, `PlatformSecret`) to the registered
 * handler so the remote route and channel stores can sign their calls.
 */
export class NotificationRouteConsumer extends Context.Service<
    NotificationRouteConsumer,
    NotificationRouteConsumerShape
>()('bff/NotificationRouteConsumer') {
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
