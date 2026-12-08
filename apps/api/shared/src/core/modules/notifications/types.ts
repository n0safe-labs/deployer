import {
    RECOVERY_EVENT_TYPES,
    eventDefinition,
    type NotifiableEventType,
} from './events.registry'

import type {
    ChannelSecrets,
    NotificationChannelConfig,
    NotificationSeverity,
} from './channel-config'
import type { Effect } from 'effect'

export {
    NOTIFIABLE_EVENT_TYPES,
    TOGGLABLE_EVENT_TYPES,
    RECOVERY_EVENT_TYPES,
    eventDefinition,
    type NotifiableEventType,
} from './events.registry'

/**
 * The transports the platform ships with.
 *
 * `push` is registered by identity; every other member is registered by the
 * shared notifications module at boot. A kind with no registered adapter is an
 * honest delivery failure recorded against the channel, never a silent skip.
 */
export type ChannelKind =
    | 'slack'
    | 'discord'
    | 'webhook'
    | 'push'
    | 'email'
    | 'ntfy'
    | 'gotify'
    | 'pushover'
    | 'mattermost'
    | 'teams'
    | 'lark'
    | 'resend'
    | 'apprise'

export type {
    NotificationChannelConfig,
    NotificationSeverity,
} from './channel-config'
export type { ChannelSecrets } from './channel-config'

/** Platform channels see every project; project channels only their own. */
export type ChannelScope = 'platform' | 'project'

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
    /** Non-secret adapter configuration, including the event matrix. */
    readonly config: NotificationChannelConfig
    /** Sealed credentials, parsed only at send time. */
    readonly secrets: ChannelSecrets
    /** `push` kind only: the accounts to deliver to. */
    readonly userIds: readonly string[]
    /** `email` / `resend` kinds: the addresses to deliver to (non-secret). */
    readonly recipients: readonly string[]
}

/**
 * Bounds for ONE send. Omitted on the real alert path, where the adapter's
 * production retry behaviour applies. A channel test passes one attempt and a
 * total budget so the request cannot outlive the screen that triggered it.
 */
export type ChannelSendOptions = {
    /** Attempts inside the adapter's own retry budget; 1 means no retry. */
    readonly maxAttempts?: number
    /** Total time the adapter may spend, including every phase. */
    readonly budgetMs?: number
}

/** The outcome of ONE delivery attempt. A non-2xx answer is an outcome, not a defect. */
export type DeliveryOutcome = {
    readonly delivered: boolean
    readonly statusCode?: number
    readonly error?: string
    /** The transport proved the destination is gone (push 404/410): retire it. */
    readonly gone?: boolean
    /** HTTP attempts made inside the adapter's bounded retry budget. */
    readonly attempts?: number
}

/** A channel adapter. Implementations must not throw for an HTTP failure; they report it. */
export type ChannelAdapter = {
    readonly kind: ChannelKind
    readonly send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) => Effect.Effect<DeliveryOutcome>
}

/** True when the event type has a message template. */
export function isNotifiableEvent(
    eventType: string
): eventType is NotifiableEventType {
    return eventDefinition(eventType) !== null
}

export function isRecoveryEvent(eventType: string): boolean {
    return (RECOVERY_EVENT_TYPES as readonly string[]).includes(eventType)
}
