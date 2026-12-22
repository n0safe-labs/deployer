import { createHash } from 'node:crypto'

import type {
    NotificationMessage,
    NotificationSeverity,
} from '@deployer/shared/core/modules/notifications/index'

import type { HeartbeatNotificationEvent } from '../heartbeat-notification.port'

/** Dependencies a heartbeat notification names when it cannot deliver. */
export const HEARTBEAT_NOTIFICATION_DEPENDENCY = 'notification-route'
export const HEARTBEAT_NOTIFICATION_TRANSPORT_DEPENDENCY =
    'heartbeat-notification-transport'
export const HEARTBEAT_NOTIFICATION_CHANNEL_DEPENDENCY = 'notification-channel'
export const HEARTBEAT_NOTIFICATION_MANUAL_PATH =
    'Configure a notification route for heartbeat.late, heartbeat.down and heartbeat.recovered in Settings → Notifications with at least one configured channel; the monitor timeline and ping history stay visible meanwhile.'
export const HEARTBEAT_NOTIFICATION_CHANNEL_MANUAL_PATH =
    'Configure a notification channel in Settings → Notifications (or pick a different channel) and retry the test; no message was sent.'
export const HEARTBEAT_NOTIFICATION_STORE_DEPENDENCY =
    'heartbeat-notification-ledger'

/** Notification event types the heartbeat producer emits. */
export const HEARTBEAT_NOTIFICATION_EVENT_TYPES = {
    late: 'heartbeat.late',
    down: 'heartbeat.down',
    recovered: 'heartbeat.recovered',
} as const

export const HEARTBEAT_NOTIFICATION_SEVERITIES: Readonly<
    Record<HeartbeatNotificationEvent['kind'], NotificationSeverity>
> = {
    late: 'warning',
    down: 'critical',
    recovered: 'resolved',
}

/** Bounded retry budget for a failed transition delivery. */
export const HEARTBEAT_NOTIFICATION_RETRY_MAX_ATTEMPTS = 5
export const HEARTBEAT_NOTIFICATION_RETRY_BASE_DELAY_MS = 60_000
export const HEARTBEAT_NOTIFICATION_RETRY_MAX_DELAY_MS = 30 * 60_000
export const HEARTBEAT_NOTIFICATION_RETRY_CLAIM_TTL_MS = 2 * 60_000
export const HEARTBEAT_NOTIFICATION_RETRY_INTERVAL_MS = 30_000
export const HEARTBEAT_NOTIFICATION_RETRY_BATCH_SIZE = 100

function deterministicUuid(input: string): string {
    const hex = createHash('sha256').update(input).digest('hex').slice(0, 32)
    const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8)
        .toString(16)
        .padStart(1, '0')
    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        `5${hex.slice(13, 16)}`,
        `${variant}${hex.slice(17, 20)}`,
        hex.slice(20, 32),
    ].join('-')
}

/**
 * Deterministic delivery event id per `(heartbeat event, channel)`; the
 * unrouted refusal uses the same derivation with `null` channel. Retries and
 * re-evaluations reuse the key so the dispatcher's ledger never double-sends.
 */
export function heartbeatDeliveryEventId(
    eventId: string,
    channelId: string | null
): string {
    return deterministicUuid(
        `heartbeat-notification:${eventId}:${channelId ?? 'unrouted'}`
    )
}

/** Deterministic test-send event id scoped to monitor/channel/idempotency key. */
export function heartbeatTestEventId(
    monitorId: string,
    channelId: string,
    idempotencyKey: string
): string {
    return deterministicUuid(
        `heartbeat-notification-test:${monitorId}:${channelId}:${idempotencyKey}`
    )
}

export type HeartbeatNotificationRoute = {
    readonly id: string
    readonly enabled: boolean
    readonly scope: 'platform' | 'project' | 'service' | 'environment'
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly eventTypes: readonly string[]
    readonly severities: readonly NotificationSeverity[]
    readonly channelIds: readonly string[]
}

export type HeartbeatNotificationRouteMatch = {
    readonly routeIds: readonly string[]
    readonly channelIds: readonly string[]
    readonly routeIdByChannel: Readonly<Record<string, string>>
}

function routeMatchesHeartbeat(
    route: HeartbeatNotificationRoute,
    input: {
        readonly kind: HeartbeatNotificationEvent['kind']
        readonly projectId: string | null
        readonly serviceId: string | null
    }
): boolean {
    if (!route.enabled) return false
    // Heartbeat monitors carry no environment; an environment route cannot match.
    if (route.environmentId !== null) return false
    const eventType = HEARTBEAT_NOTIFICATION_EVENT_TYPES[input.kind]
    if (route.eventTypes.length > 0 && !route.eventTypes.includes(eventType)) {
        return false
    }
    const severity = HEARTBEAT_NOTIFICATION_SEVERITIES[input.kind]
    if (route.severities.length > 0 && !route.severities.includes(severity)) {
        return false
    }
    switch (route.scope) {
        case 'platform':
            return true
        case 'project':
            return (
                route.projectId !== null && route.projectId === input.projectId
            )
        case 'service':
            return (
                route.serviceId !== null && route.serviceId === input.serviceId
            )
        case 'environment':
            return false
    }
}

/**
 * Resolve the union of channels the enabled routes select for one heartbeat
 * transition. Route order is preserved and the first selecting route is kept
 * as the channel's attribution.
 */
export function matchHeartbeatNotificationRoutes(
    routes: readonly HeartbeatNotificationRoute[],
    input: {
        readonly kind: HeartbeatNotificationEvent['kind']
        readonly projectId: string | null
        readonly serviceId: string | null
    }
): HeartbeatNotificationRouteMatch {
    const routeIds: string[] = []
    const channelIds: string[] = []
    const routeIdByChannel: Record<string, string> = {}
    for (const route of routes) {
        if (!routeMatchesHeartbeat(route, input)) continue
        routeIds.push(route.id)
        for (const channelId of route.channelIds) {
            if (routeIdByChannel[channelId] === undefined) {
                routeIdByChannel[channelId] = route.id
                channelIds.push(channelId)
            }
        }
    }
    return { routeIds, channelIds, routeIdByChannel }
}

export function heartbeatNotificationMessage(input: {
    readonly event: HeartbeatNotificationEvent
    readonly eventId: string
}): NotificationMessage {
    const { event } = input
    const severity = HEARTBEAT_NOTIFICATION_SEVERITIES[event.kind]
    const facts = [
        `state: ${event.previousState} → ${event.nextState}`,
        `interval: ${String(event.expectedIntervalSeconds)}s`,
        `grace: ${String(event.graceSeconds)}s`,
        event.lastPingAt === null
            ? 'last ping: never'
            : `last ping: ${event.lastPingAt.toISOString()}`,
    ]
    const title =
        event.kind === 'late'
            ? `Heartbeat monitor late — ${event.name}`
            : event.kind === 'down'
              ? `Heartbeat monitor down — ${event.name}`
              : `Heartbeat monitor recovered — ${event.name}`
    return {
        eventId: input.eventId,
        eventType: HEARTBEAT_NOTIFICATION_EVENT_TYPES[event.kind],
        severity,
        title,
        body: `Heartbeat monitor "${event.name}" is ${event.kind} (${facts.join(' · ')})`,
        resourceKey: `heartbeat-monitor:${event.monitorId}`,
        projectId: event.projectId,
        occurredAt: event.occurredAt.toISOString(),
        link: `/dashboard/monitoring?monitorId=${encodeURIComponent(event.monitorId)}`,
    }
}

export function heartbeatTestMessage(input: {
    readonly monitorId: string
    readonly monitorName: string
    readonly channelName: string
    readonly projectId: string | null
    readonly occurredAt: Date
    readonly eventId: string
}): NotificationMessage {
    return {
        eventId: input.eventId,
        eventType: 'notification.test',
        severity: 'info',
        title: `Test notification — ${input.monitorName}`,
        body: `This is a real heartbeat notification test from Deployer for channel "${input.channelName}".`,
        resourceKey: `heartbeat-monitor:${input.monitorId}`,
        projectId: input.projectId,
        occurredAt: input.occurredAt.toISOString(),
        link: null,
    }
}

/** Exponential backoff capped at `maxDelayMs`; `failedAttempt` is 1-based. */
export function heartbeatNotificationRetryDelayMs(
    failedAttempt: number,
    options: {
        readonly baseDelayMs?: number | undefined
        readonly maxDelayMs?: number | undefined
    } = {}
): number {
    const base = Math.max(
        1,
        options.baseDelayMs ?? HEARTBEAT_NOTIFICATION_RETRY_BASE_DELAY_MS
    )
    const cap = Math.max(
        base,
        options.maxDelayMs ?? HEARTBEAT_NOTIFICATION_RETRY_MAX_DELAY_MS
    )
    const exponent = Math.min(Math.max(0, Math.trunc(failedAttempt) - 1), 20)
    return Math.min(cap, base * 2 ** exponent)
}

/** Bound a persisted error to the ledger CHECK (1000 chars). */
export function boundedHeartbeatNotificationError(value: string): string {
    return value.trim().slice(0, 1000)
}
