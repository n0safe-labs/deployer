/**
 * The event vocabulary as the delivery grid sees it.
 *
 * ── WHY THIS MIRRORS THE API REGISTRY ──────────────────────────────────────
 * The server owns the vocabulary (`apps/api/shared/.../events.registry.ts`);
 * the web cannot import an API module, so this file restates the types and is
 * the only other place they are listed. Every entry says what a channel
 * actually receives — the copy for a type with no producer states that.
 *
 * ── `planned` IS NOT A SWITCH ──────────────────────────────────────────────
 * A control whose capability cannot be resolved is a lie: `service.down` needs
 * a workload-health writer and `approval.expiring` needs a scheduler, so both
 * are vocabulary only and are NOT offered as toggles.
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
        type: 'deployment.recovered',
        label: 'Deployment recovered',
        description:
            "A failed deployment's next run succeeded; this closes the incident the failure opened.",
    },
    {
        type: 'node.down',
        label: 'Node down',
        description: 'A node left the cluster.',
    },
    {
        type: 'node.up',
        label: 'Node recovered',
        description: 'A node rejoined, which also closes a silence alert.',
    },
    {
        type: 'node.silent',
        label: 'Node silent',
        description: 'A node has not reported for five minutes.',
    },
    {
        type: 'approval.requested',
        label: 'Approval requested',
        description:
            'Someone asked for an approval only an authorised person can give.',
    },
    {
        type: 'platform.health.down',
        label: 'Platform dependency down',
        description:
            "The platform's own database or cache is unhealthy. This is not a deployed service.",
    },
    {
        type: 'platform.health.up',
        label: 'Platform dependency recovered',
        description: "The platform's own dependency answers again.",
    },
] as const

/**
 * In the vocabulary, delivered by nothing yet: shown nowhere as a switch.
 * `service.down`/`service.up` wait on a workload-health producer.
 */
export const PLANNED_EVENT_TYPES = [
    'service.down',
    'service.up',
    'approval.expiring',
] as const

export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]
export type NotificationEventType = NotificationEvent['type']

/** Every type the API accepts in a channel filter, toggled or planned. */
export const NOTIFIABLE_EVENT_TYPES: readonly string[] = [
    ...NOTIFICATION_EVENTS.map((event) => event.type),
    ...PLANNED_EVENT_TYPES,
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
 * A channel that covers every toggled event is stored as `[]` (the API's "all"
 * form), so enabling the last missing event normalises back to `[]`. Toggling
 * rewrites the whole togglable set, so a planned type stored by an old filter is
 * dropped rather than left to look governed.
 */
export function toggleEvent(
    eventTypes: readonly string[],
    event: string
): string[] {
    const enabled = isEventEnabled(eventTypes, event)
    if (!enabled) {
        const next = [
            ...NOTIFICATION_EVENTS.map((row) => row.type).filter((type) =>
                isEventEnabled(eventTypes, type)
            ),
            event,
        ]
        return next.length === NOTIFICATION_EVENTS.length ? [] : next
    }
    const remaining = NOTIFICATION_EVENTS.map((row) => row.type).filter(
        (type) => isEventEnabled(eventTypes, type) && type !== event
    )
    // `[]` means "every event" on the API, so "no events" cannot be stored.
    // Keep the last one on rather than silently muting everything.
    if (remaining.length === 0) return [...eventTypes]
    return remaining
}
