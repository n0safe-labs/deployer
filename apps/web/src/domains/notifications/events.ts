/**
 * The event types this console can toggle per channel.
 *
 * The grid's four switches cover the four dispatcher events the delivery review
 * reviews. The dispatcher declares two more (`node.down`, `node.up`, emitted by
 * the fleet inventory subscriber in
 * `apps/api/tier/fleet/.../node-transition-subscriber.ts`); they have no switch
 * yet, so they are listed below as untoggled rather than hidden, and the
 * rewrite preserves them instead of silently muting them.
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

/** Real notifiable events the grid does not expose a switch for yet. */
const UNTOGGLED_EVENT_TYPES = ['node.down', 'node.up'] as const

/** Every type the dispatcher will deliver, toggled or not. */
export const NOTIFIABLE_EVENT_TYPES: readonly string[] = [
    ...NOTIFICATION_EVENTS.map((event) => event.type),
    ...UNTOGGLED_EVENT_TYPES,
]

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
 * so enabling the last missing event normalises back to `[]` — but only when
 * the untoggled node events are in the list too. Starting from an explicit list
 * that excludes them keeps an explicit four-event list, which is what it means.
 *
 * Toggling rewrites the whole known set, so the two untoggled node events stay
 * on for a channel that was on everything — turning one switch off must not
 * mute events this grid cannot show.
 */
export function toggleEvent(
    eventTypes: readonly string[],
    event: string
): string[] {
    const enabled = isEventEnabled(eventTypes, event)
    if (!enabled) {
        const next = [
            ...NOTIFIABLE_EVENT_TYPES.filter((type) =>
                isEventEnabled(eventTypes, type)
            ),
            event,
        ]
        return next.length === NOTIFIABLE_EVENT_TYPES.length ? [] : next
    }
    const remaining = NOTIFIABLE_EVENT_TYPES.filter(
        (type) => isEventEnabled(eventTypes, type) && type !== event
    )
    // `[]` means "every event" on the API, so "no events" cannot be stored.
    // Keep the last one on rather than silently muting everything.
    if (remaining.length === 0) return [...eventTypes]
    return remaining
}
