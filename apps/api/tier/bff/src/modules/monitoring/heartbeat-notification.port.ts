import { Context, Effect } from 'effect'

import type { HeartbeatMonitorEventKind } from '@deployer/bff-contracts/modules/monitors'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type {
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'

import { HEARTBEAT_NOTIFICATION_DEPENDENCY } from './rules/heartbeat-notification.rules'

import type { HeartbeatNotificationLedgerRepository } from './repositories/heartbeat-notification.repository'
import type { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import type { PlatformAuditService } from '../platform-audit/services/platform-audit.service'


export {
    HEARTBEAT_NOTIFICATION_DEPENDENCY,
    HEARTBEAT_NOTIFICATION_MANUAL_PATH,
} from './rules/heartbeat-notification.rules'

/**
 * Outbound notification hook for heartbeat transitions.
 *
 * The hook is deliberately secret-free: it carries monitor identity, state
 * boundary facts and the transition kind, never the ping token, its hash or a
 * raw request header. The live implementation persists a per-channel delivery
 * ledger and an audit outcome; the caller also records the returned outcome on
 * the transition event (`detail.notification`).
 */

export type HeartbeatNotificationEvent = {
    /** The persisted heartbeat timeline event id (`heartbeat_monitor_events.id`). */
    readonly eventId: string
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
    /** Which producer wrote the transition; drives the system audit actor label. */
    readonly source: 'heartbeat-evaluator' | 'heartbeat-ping'
}

export type HeartbeatNotificationOutcomeStatus =
    'delivered' | 'partial' | 'suppressed' | 'not_called' | 'refused'

export type HeartbeatNotificationOutcomeCounts = {
    readonly delivered: number
    readonly failed: number
    readonly pending: number
    readonly suppressed: number
    readonly notConfigured: number
}

export type HeartbeatNotificationOutcome = {
    readonly status: HeartbeatNotificationOutcomeStatus
    readonly dependency: string | null
    readonly reason: string | null
    readonly counts?: HeartbeatNotificationOutcomeCounts
}

export type HeartbeatNotificationPortRequirements =
    | HeartbeatNotificationLedgerRepository
    | NotificationRepository
    | NotificationDispatcher
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type HeartbeatNotificationPortShape = {
    readonly notify: (
        event: HeartbeatNotificationEvent
    ) => Effect.Effect<
        HeartbeatNotificationOutcome,
        never,
        HeartbeatNotificationPortRequirements
    >
}

export class HeartbeatNotificationPort extends Context.Service<
    HeartbeatNotificationPort,
    HeartbeatNotificationPortShape
>()('bff/HeartbeatNotificationPort') {}

export function normalizeHeartbeatNotificationOutcome(input: {
    readonly status: HeartbeatNotificationOutcomeStatus
    readonly dependency?: string | null
    readonly reason?: string | null
    readonly counts?: HeartbeatNotificationOutcomeCounts
}): HeartbeatNotificationOutcome {
    const settled =
        input.status === 'delivered' || input.status === 'suppressed'
    return {
        status: input.status,
        dependency: settled
            ? null
            : (input.dependency ?? HEARTBEAT_NOTIFICATION_DEPENDENCY),
        reason:
            input.status === 'delivered'
                ? null
                : (input.reason ??
                  (settled
                      ? 'Notification was suppressed.'
                      : 'Notification transport refused the event.')),
        ...(input.counts === undefined ? {} : { counts: input.counts }),
    }
}
