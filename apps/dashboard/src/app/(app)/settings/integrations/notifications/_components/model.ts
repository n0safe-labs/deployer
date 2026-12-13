import type {
    NotificationRoute,
    NotificationRouteChannelReadiness,
    NotificationRouteDigestStatus,
    NotificationRouteScope,
    NotificationRouteSeverity,
} from '@deployer/bff-contracts/modules/notifications'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The routing screen's words.
 *
 * The API sends facts (scope ids, readiness per channel, a computed overdue
 * flag); this module turns them into the sentences the table shows. Nothing here
 * decides whether a route is configured — that answer is the server's.
 */

export const ROUTE_SCOPES: readonly NotificationRouteScope[] = [
    'platform',
    'project',
    'service',
    'environment',
]

export const ROUTE_SCOPE_LABELS: Readonly<
    Record<NotificationRouteScope, string>
> = {
    platform: 'Platform',
    project: 'Project',
    service: 'Service',
    environment: 'Environment',
}

export function scopeWords(
    route: Pick<
        NotificationRoute,
        'scope' | 'projectId' | 'serviceId' | 'environmentId'
    >
): string {
    switch (route.scope) {
        case 'platform':
            return 'Platform'
        case 'project':
            return `Project ${route.projectId ?? '—'}`
        case 'service':
            return `Service ${route.serviceId ?? '—'}`
        case 'environment':
            return `Environment ${route.environmentId ?? '—'}`
    }
}

/**
 * The three selectable floors.
 *
 * `alert_rules.severity` is a floor, so only a contiguous upper range is
 * expressible. The screen offers these three sets and the server stores the set
 * the operator picked; the route read returns the stored list.
 */
export const ROUTE_FLOORS = [
    {
        value: 'critical',
        label: 'Critical only',
        severities: ['critical'],
    },
    {
        value: 'warning',
        label: 'Warning and above',
        severities: ['warning', 'critical'],
    },
    {
        value: 'info',
        label: 'Info and above',
        severities: ['info', 'warning', 'critical'],
    },
] as const satisfies readonly {
    readonly value: 'critical' | 'warning' | 'info'
    readonly label: string
    readonly severities: readonly NotificationRouteSeverity[]
}[]

export type RouteFloor = (typeof ROUTE_FLOORS)[number]['value']

const SEVERITY_ORDER: readonly NotificationRouteSeverity[] = [
    'critical',
    'warning',
    'info',
    'resolved',
]

const SEVERITY_LABELS: Readonly<Record<NotificationRouteSeverity, string>> = {
    critical: 'Critical',
    warning: 'Warning',
    info: 'Info',
    resolved: 'Recovery',
}

/** The floor a stored set represents; `resolved` is ignored, and only-resolved falls back to info. */
export function severityFloorFrom(
    severities: readonly NotificationRouteSeverity[]
): RouteFloor {
    if (severities.includes('info')) return 'info'
    if (severities.includes('warning')) return 'warning'
    return 'critical'
}

/** The stored set for one chosen floor. */
export function severitiesForFloor(
    floor: RouteFloor
): NotificationRouteSeverity[] {
    const entry = ROUTE_FLOORS.find((candidate) => candidate.value === floor)
    return [...(entry?.severities ?? ROUTE_FLOORS[0].severities)]
}

/**
 * The floor in the operator's words.
 *
 * A legacy non-contiguous row (stored before the floor rule) is shown as the
 * custom set it is, never rounded up to a floor it does not honour.
 */
export function severityWords(
    severities: readonly NotificationRouteSeverity[]
): string {
    if (severities.length === 0) return 'No severity'
    const base = severities.filter((severity) => severity !== 'resolved')
    if (base.length === 0) return 'Recovery only'
    const floor = ROUTE_FLOORS.find(
        (candidate) =>
            candidate.severities.length === base.length &&
            candidate.severities.every((severity) => base.includes(severity))
    )
    const recovery = severities.includes('resolved') ? ' + recovery' : ''
    if (floor !== undefined) return `${floor.label}${recovery}`
    return `Custom: ${SEVERITY_ORDER.filter((severity) =>
        severities.includes(severity)
    )
        .map((severity) => SEVERITY_LABELS[severity])
        .join(', ')}`
}

export function readinessSummary(
    channels: readonly NotificationRouteChannelReadiness[]
): {
    readonly ready: number
    readonly needsSetup: number
    readonly words: string
} {
    const ready = channels.filter((channel) => channel.configured).length
    const needsSetup = channels.length - ready
    if (channels.length === 0)
        return { ready: 0, needsSetup: 0, words: 'No channel' }
    if (needsSetup === 0)
        return { ready, needsSetup, words: `${String(ready)} ready` }
    return {
        ready,
        needsSetup,
        words: `${String(ready)} ready, ${String(needsSetup)} needs setup`,
    }
}

/**
 * The deadline in the operator's words.
 *
 * `overdue` and `overdueByMinutes` are the server's computed facts; the screen
 * never compares a stored flag to its own clock. The relative remaining time is
 * `Time`'s job (it reads the shared tick), so this function stays pure.
 */
export function ackWords(ack: {
    readonly overdue: boolean
    readonly overdueByMinutes: number | null
}): string {
    if (!ack.overdue) return 'On track'
    return `${String(Math.max(1, ack.overdueByMinutes ?? 1))} min late`
}

/** A digest status, one word plus the tone the badge paints. */
export function digestStatusWords(status: NotificationRouteDigestStatus): {
    readonly word: string
    readonly tone: Tone
} {
    switch (status) {
        case 'pending':
            return { word: 'Waiting', tone: 'idle' }
        case 'flushed':
            return { word: 'Sent', tone: 'live' }
        case 'failed':
            return { word: 'Failed', tone: 'fault' }
        case 'not_configured':
            return { word: 'Needs setup', tone: 'idle' }
        case 'suppressed':
            return { word: 'Suppressed', tone: 'idle' }
    }
}

/** The interval a route promises, or a sentence when it asks for none. */
export function windowWords(minutes: number): string {
    if (minutes <= 0) return 'Immediate'
    if (minutes < 60) return `${String(minutes)} min`
    const hours = Math.round(minutes / 60)
    return `${String(hours)} h`
}
