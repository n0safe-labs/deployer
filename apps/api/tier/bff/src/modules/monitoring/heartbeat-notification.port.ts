import { Context, Effect } from 'effect'

import type { HeartbeatMonitorEventKind } from '@deployer/bff-contracts/modules/monitors'

/**
 * Outbound notification hook for heartbeat transitions.
 *
 * The hook is deliberately secret-free: it carries monitor identity, state
 * boundary facts and the transition kind, never the ping token, its hash or a
 * raw request header. It returns an honest outcome; the caller persists that
 * outcome on the transition event (`detail.notification`) instead of pretending
 * a delivery happened.
 */
export const HEARTBEAT_NOTIFICATION_DEPENDENCY =
    'heartbeat-notification-transport'
export const HEARTBEAT_NOTIFICATION_MANUAL_PATH =
    'Configure a notification/webhook transport for heartbeat transitions; the timeline and ping history are persisted and visible in the monitors panel meanwhile.'

export type HeartbeatNotificationEvent = {
    readonly monitorId: string
    readonly organizationId: string
    readonly name: string
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly kind: Extract<
        HeartbeatMonitorEventKind,
        'late' | 'down' | 'recovered'
    >
    readonly previousState: string
    readonly nextState: string
    readonly occurredAt: Date
    readonly expectedIntervalSeconds: number
    readonly graceSeconds: number
    readonly lastPingAt: Date | null
}

export type HeartbeatNotificationOutcome = {
    readonly status: 'delivered' | 'not_called' | 'refused'
    readonly dependency: string | null
    readonly reason: string | null
}

export type HeartbeatNotificationPortShape = {
    readonly notify: (
        event: HeartbeatNotificationEvent
    ) => Effect.Effect<HeartbeatNotificationOutcome>
}

export class HeartbeatNotificationPort extends Context.Service<
    HeartbeatNotificationPort,
    HeartbeatNotificationPortShape
>()('bff/HeartbeatNotificationPort') {}

/**
 * Default implementation: no transport is wired in this BFF build.
 *
 * It returns `not_called` naming the missing dependency and manual path instead
 * of claiming a notification was sent. A real transport (webhook/channel
 * dispatcher) replaces this provider without changing the service/evaluator.
 */
export function createUnconfiguredHeartbeatNotificationPort(): HeartbeatNotificationPortShape {
    return {
        notify: () =>
            Effect.succeed({
                status: 'not_called',
                dependency: HEARTBEAT_NOTIFICATION_DEPENDENCY,
                reason: `No heartbeat notification transport is configured. ${HEARTBEAT_NOTIFICATION_MANUAL_PATH}`,
            }),
    }
}

export function normalizeHeartbeatNotificationOutcome(input: {
    readonly status: HeartbeatNotificationOutcome['status']
    readonly dependency?: string | null
    readonly reason?: string | null
}): HeartbeatNotificationOutcome {
    return {
        status: input.status,
        dependency:
            input.status === 'delivered'
                ? null
                : (input.dependency ?? HEARTBEAT_NOTIFICATION_DEPENDENCY),
        reason:
            input.status === 'delivered'
                ? null
                : (input.reason ?? 'Notification transport refused the event.'),
    }
}
