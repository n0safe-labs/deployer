import type { Effect } from 'effect'

/**
 * The event types a notification may be built from (`OBS-004` emits more over time;
 * this list is what the dispatcher understands TODAY).
 *
 * Success events are deliberately not notifiable by default: a deployment that
 * succeeded is a state, not an incident, and a channel that only wants failures
 * should not have to filter it. They exist so a rule can opt in.
 */
export const NOTIFIABLE_EVENT_TYPES = [
    'deployment.failed',
    'deployment.succeeded',
    'service.down',
    'service.up',
    'node.down',
    'node.up',
    'mesh.link.down',
    'mesh.link.up',
    'mesh.link.relayed',
    'mesh.handshake.stale',
    'certificate.expiring',
    'certificate.expired',
    'certificate.renewed',
] as const

export type NotifiableEventType = (typeof NOTIFIABLE_EVENT_TYPES)[number]

/** Recovery events close an incident instead of opening one. */
export const RECOVERY_EVENT_TYPES: readonly string[] = [
    'service.up',
    'deployment.recovered',
    'node.up',
    'mesh.link.up',
    'certificate.renewed',
]

export type ChannelKind =
    | 'slack'
    | 'discord'
    | 'webhook'
    | 'push'
    | 'email'

/** Platform channels see every project; project channels only their own. */
export type ChannelScope = 'platform' | 'project'

export type NotificationSeverity = 'critical' | 'warning' | 'info' | 'resolved'

/** What an adapter renders. Adapter-specific formatting is the adapter's business. */
export type NotificationMessage = {
    readonly eventId: string
    readonly eventType: string
    readonly severity: NotificationSeverity
    readonly title: string
    readonly body: string
    /** `<aggregateType>:<aggregateId>` — the incident key. */
    readonly resourceKey: string
    readonly projectId: string | null
    readonly occurredAt: string
    readonly link: string | null
}

/** Everything an adapter needs about the channel it is sending to. */
export type ChannelTarget = {
    readonly kind: ChannelKind
    /** Secret https URL (decrypted at send time, never in a read response). */
    readonly url: string | null
    readonly signingSecret: string | null
    /** `push` kind only: the accounts to deliver to. */
    readonly userIds: readonly string[]
    /** `email` kind only: the addresses to deliver to (non-secret). */
    readonly recipients: readonly string[]
}

/** The outcome of ONE delivery attempt. A non-2xx answer is an outcome, not a defect. */
export type DeliveryOutcome = {
    readonly delivered: boolean
    readonly statusCode?: number
    readonly error?: string
    /** The transport proved the destination is gone (push 404/410): retire it. */
    readonly gone?: boolean
}

/** A channel adapter. Implementations must not throw for an HTTP failure; they report it. */
export type ChannelAdapter = {
    readonly kind: ChannelKind
    readonly send: (
        target: ChannelTarget,
        message: NotificationMessage
    ) => Effect.Effect<DeliveryOutcome>
}

/** True when the event type has a message template. */
export function isNotifiableEvent(
    eventType: string
): eventType is NotifiableEventType {
    return (NOTIFIABLE_EVENT_TYPES as readonly string[]).includes(eventType)
}

export function isRecoveryEvent(eventType: string): boolean {
    return RECOVERY_EVENT_TYPES.includes(eventType)
}
