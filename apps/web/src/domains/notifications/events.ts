/**
 * The event types the notification dispatcher understands TODAY
 * (`apps/api/shared/src/core/modules/notifications/types.ts`).
 *
 * The contract stores free strings, so this list is the UI's mirror of the
 * dispatcher's `NOTIFIABLE_EVENT_TYPES`. A channel that names an event the
 * dispatcher does not emit simply never fires — which is why the grid only
 * offers what can actually be sent, and says so.
 */
export const NOTIFICATION_EVENTS = [
    {
        type: 'deployment.failed',
        label: 'Deployment failed',
        description: 'A deployment did not reach a healthy state.',
    },
    {
        type: 'deployment.succeeded',
        label: 'Deployment succeeded',
        description: 'A deployment finished and passed its health check.',
    },
    {
        type: 'service.down',
        label: 'Service down',
        description: 'A service stopped answering its health check.',
    },
    {
        type: 'service.up',
        label: 'Service recovered',
        description: 'A service came back after being reported down.',
    },
] as const

export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]
export type NotificationEventType = NotificationEvent['type']

const ALL_EVENT_TYPES: readonly string[] = NOTIFICATION_EVENTS.map(
    (event) => event.type
)

/**
 * Whether an event reaches the channel.
 *
 * The API's rule: an EMPTY `eventTypes` means "every event". Treating an empty
 * array as "nothing enabled" would silently mute every new channel.
 */
export function isEventEnabled(
    eventTypes: readonly string[],
    event: string
): boolean {
    return eventTypes.length === 0 || eventTypes.includes(event)
}

/**
 * The next `eventTypes` after toggling one cell.
 *
 * A channel that covers every event is stored as `[]` (the API's "all" form),
 * so enabling the last missing event normalises back to `[]` instead of
 * accumulating an explicit list that drifts when a new event type lands.
 */
export function toggleEvent(
    eventTypes: readonly string[],
    event: string
): string[] {
    const enabled = isEventEnabled(eventTypes, event)
    if (!enabled) {
        const next = [
            ...ALL_EVENT_TYPES.filter((type) =>
                isEventEnabled(eventTypes, type)
            ),
            event,
        ]
        return next.length === ALL_EVENT_TYPES.length ? [] : next
    }
    const remaining = ALL_EVENT_TYPES.filter(
        (type) => isEventEnabled(eventTypes, type) && type !== event
    )
    // `[]` means "every event" on the API, so "no events" cannot be stored.
    // Keep the last one on rather than silently muting everything.
    if (remaining.length === 0) return [...eventTypes]
    return remaining
}
