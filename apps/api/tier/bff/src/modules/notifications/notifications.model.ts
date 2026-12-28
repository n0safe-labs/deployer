import { createHash } from 'node:crypto'

import type {
    NotificationRouteChannelReadiness,
    NotificationRouteEscalation,
    NotificationRouteScope,
    NotificationRouteSeverity,
} from '@deployer/bff-contracts/modules/notifications'
import type { AlertRuleScope } from '@deployer/schema/global/platform/notifications'
import { NOTIFIABLE_EVENT_TYPES, eventDefinition } from '@deployer/shared/core/modules/notifications/events.registry'
import { channelReadiness, parseChannelSecrets } from '@deployer/shared/core/modules/notifications/channel-config'
import type { AlertRuleWrite } from '../alerts/remote/types'
import type { NotificationChannelRow } from './remote/types'

/**
 * The pure half of notification routing.
 *
 * Route matching, the projection into one `alert_rules` row per event type, the
 * computed overdue flag and the deterministic digest ledger key all live here so
 * the service and the specs read the same rules. Nothing in this file touches a
 * store or an Effect.
 */

export type RouteSubject = {
    readonly eventType: string
    readonly severity: NotificationRouteSeverity
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
}

export type RouteMatchShape = {
    readonly enabled: boolean
    readonly scope: NotificationRouteScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly eventTypes: readonly string[]
    readonly severities: readonly NotificationRouteSeverity[]
}

/**
 * Whether a route accepts one event.
 *
 * Scope is a set membership, not a hierarchy: a service route only covers its
 * own service, a project route its project, and an environment route the events
 * that actually name that environment. A platform route covers everything. An
 * empty event/severity list accepts everything, which is how the stored default
 * (`{}`) keeps the meaning the channel matrix gives it.
 */
export function routeMatchesEvent(
    route: RouteMatchShape,
    subject: RouteSubject
): boolean {
    if (!route.enabled) return false
    if (
        route.eventTypes.length > 0 &&
        !route.eventTypes.includes(subject.eventType)
    )
        return false
    if (
        route.severities.length > 0 &&
        !route.severities.includes(subject.severity)
    )
        return false
    // An environment is a scope of its own OR a narrowing on a project/service
    // route; either way the event must name that environment.
    if (
        route.environmentId !== null &&
        route.environmentId !== subject.environmentId
    )
        return false
    switch (route.scope) {
        case 'platform':
            return true
        case 'project':
            return (
                route.projectId !== null &&
                route.projectId === subject.projectId
            )
        case 'service':
            return (
                route.serviceId !== null &&
                route.serviceId === subject.serviceId
            )
        case 'environment':
            return route.environmentId !== null
    }
}

const SEVERITY_RANK: Readonly<Record<NotificationRouteSeverity, number>> = {
    critical: 3,
    warning: 2,
    info: 1,
    resolved: 0,
}

/**
 * The three severity floors a route may select.
 *
 * `alert_rules.severity` is a FLOOR: a rule only matches a signal at or above
 * its level. An arbitrary set (say `info+critical`) cannot be expressed there,
 * so a route stores a contiguous upper range and the projection uses its lowest
 * level. `resolved` is recovery-only and never a floor.
 */
export const ROUTE_SEVERITY_FLOORS = [
    ['critical'],
    ['warning', 'critical'],
    ['info', 'warning', 'critical'],
] as const

export type RouteSeverityFloor = 'critical' | 'warning' | 'info'

/** The lowest selected real level; `resolved` never lowers the floor. */
export function severityFloorOf(
    severities: readonly NotificationRouteSeverity[]
): RouteSeverityFloor {
    let chosen: RouteSeverityFloor = 'info'
    let rank = Number.POSITIVE_INFINITY
    for (const severity of severities) {
        if (severity === 'resolved') continue
        if (SEVERITY_RANK[severity] < rank) {
            chosen = severity
            rank = SEVERITY_RANK[severity]
        }
    }
    return chosen
}

/**
 * Whether the stored set is one of the three expressible floors (optionally
 * plus `resolved`, which is ignored for delivery).
 */
export function severityFloorProblems(
    severities: readonly NotificationRouteSeverity[]
): readonly string[] {
    const base = [...new Set(severities.filter((s) => s !== 'resolved'))]
    const allowed = ROUTE_SEVERITY_FLOORS.some(
        (floor) =>
            floor.length === base.length &&
            floor.every((severity) => base.includes(severity))
    )
    return allowed
        ? []
        : [
              'choose one minimum severity: critical only, warning and above, or info and above (resolved is recovery-only, not a floor)',
          ]
}

/** The alert-rule scope the route's own scope maps to. */
export function projectionScope(scope: NotificationRouteScope): AlertRuleScope {
    return scope === 'service'
        ? 'service'
        : scope === 'project'
          ? 'project'
          : 'platform'
}

/** The projected rule's name, stable across saves of the same route and within the alert-rule limit. */
export function routeRuleName(routeName: string, eventType: string): string {
    const suffix = ` (route) — ${eventType}`
    const room = Math.max(1, 120 - suffix.length)
    return `${routeName.slice(0, room)}${suffix}`.slice(0, 120)
}

export type RouteProjectionInput = {
    readonly id: string
    readonly name: string
    readonly enabled: boolean
    readonly scope: NotificationRouteScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly channelIds: readonly string[]
    readonly severities: readonly NotificationRouteSeverity[]
    readonly cooldownSeconds: number
    readonly digestWindowMinutes: number
    readonly createdBy: string | null
}

/**
 * One `alert_rules` write for a route + event type.
 *
 * `conditionKind: 'event'` is the only kind a route can drive: the dispatcher
 * evaluates those before delivery, which is what makes a route a projection
 * rather than a second send path. `allChannels: false` pins the operator's
 * channel choice, and the route id travels as a label so a later read can
 * attribute the rule without guessing from its name.
 *
 * ── A DIGEST ROUTE'S RULE IS OFF ────────────────────────────────────────────
 * When a route holds events for a digest window, the digest flush is the
 * delivery. Leaving the projected rule enabled would send immediately AND again
 * on flush. The rule is therefore enabled only for an enabled route with no
 * window; a route moved back to 0 re-enables it. The route's own ack/digest
 * state still honours `route.enabled`.
 */
export function routeRuleWrite(
    route: RouteProjectionInput,
    eventType: string
): AlertRuleWrite {
    const scope = projectionScope(route.scope)
    return {
        name: routeRuleName(route.name, eventType),
        description: `Projected from notification route '${route.name}'. Edit the route, not this rule.`,
        scope,
        projectId: scope === 'project' ? route.projectId : null,
        serviceId: scope === 'service' ? route.serviceId : null,
        environmentId: route.environmentId,
        conditionKind: 'event',
        eventType,
        metric: null,
        comparator: null,
        threshold: null,
        durationSeconds: 0,
        severity: severityFloorOf(route.severities),
        routing: {
            channelIds: [...new Set(route.channelIds)],
            allChannels: false,
        },
        labels: { notification_route: route.id },
        cooldownSeconds: route.cooldownSeconds,
        enabled: route.enabled && route.digestWindowMinutes === 0,
        createdBy: route.createdBy,
    }
}

export type RouteValidationInput = {
    readonly name: string
    readonly scope: NotificationRouteScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly eventTypes: readonly string[]
    readonly severities: readonly NotificationRouteSeverity[]
    readonly channelIds: readonly string[]
    readonly cooldownSeconds: number
    readonly escalationPolicyId: string | null
    readonly acknowledgeWithinMinutes: number
    readonly digestWindowMinutes: number
}

/**
 * What a route must satisfy beyond the contract's shape.
 *
 * A planned event has no producer, so a rule projected from it can never fire —
 * exactly the kind of inert control the alerts service refuses. A deadline with
 * no policy would never create an ack row, so it is refused instead of silently
 * saving a promise nobody keeps.
 */
export function routeProblems(route: RouteValidationInput): readonly string[] {
    const problems: string[] = []
    if (route.name.trim() === '') problems.push('the route needs a name')
    if (route.eventTypes.length === 0)
        problems.push('choose at least one event type')
    if (route.severities.length === 0)
        problems.push('choose at least one severity')
    problems.push(...severityFloorProblems(route.severities))
    if (route.channelIds.length === 0)
        problems.push('choose at least one channel')
    if (route.cooldownSeconds < 0)
        problems.push('the cooldown must not be negative')
    if (route.acknowledgeWithinMinutes < 0)
        problems.push('the acknowledgement deadline must not be negative')
    if (route.digestWindowMinutes < 0)
        problems.push('the digest window must not be negative')

    if (route.scope === 'project' && route.projectId === null)
        problems.push('a project route needs a project')
    if (route.scope === 'service' && route.serviceId === null)
        problems.push('a service route needs a service')
    if (route.scope === 'environment' && route.environmentId === null)
        problems.push('an environment route needs an environment')
    if (route.scope !== 'project' && route.projectId !== null)
        problems.push('only a project route may name a project')
    if (route.scope !== 'service' && route.serviceId !== null)
        problems.push('only a service route may name a service')
    if (route.scope === 'platform' && route.environmentId !== null)
        problems.push(
            'a platform route names no environment; use an environment route'
        )

    const known = new Set<string>(NOTIFIABLE_EVENT_TYPES)
    for (const eventType of route.eventTypes) {
        if (!known.has(eventType)) {
            problems.push(`'${eventType}' is not a notifiable event type`)
            continue
        }
        if (eventDefinition(eventType)?.producer !== 'live')
            problems.push(
                `'${eventType}' has no producer, so a route on it can never fire`
            )
    }

    for (const key of ['eventTypes', 'severities', 'channelIds'] as const) {
        const list = route[key]
        if (new Set(list).size !== list.length)
            problems.push(`each ${key} entry may appear only once`)
    }

    if (route.acknowledgeWithinMinutes > 0 && route.escalationPolicyId === null)
        problems.push('an acknowledgement deadline needs an escalation policy')

    return problems
}

/** Whether an ack deadline has passed. Overdue is always computed, never stored. */
export function ackOverdue(
    dueAt: Date,
    at: Date
): { readonly overdue: boolean; readonly overdueByMinutes: number | null } {
    if (at <= dueAt) return { overdue: false, overdueByMinutes: null }
    return {
        overdue: true,
        overdueByMinutes: Math.max(
            1,
            Math.floor((at.getTime() - dueAt.getTime()) / 60_000)
        ),
    }
}

/**
 * The delivery-ledger event id for one route digest.
 *
 * It must be a uuid because `notification_deliveries.event_id` is one, and it
 * must be DERIVED rather than random: a retried flush has to hit the same
 * `(event_id, channel_id)` ledger row so the dispatcher skips a channel that
 * already accepted the message. SHA-256 of the pair, shaped as a v5-style uuid.
 */
export function digestDeliveryEventId(
    routeId: string,
    eventId: string
): string {
    const hex = createHash('sha256')
        .update(`notification-route-digest:${routeId}:${eventId}`)
        .digest('hex')
    const chars = hex.slice(0, 32)
    const variant = (
        (Number.parseInt(chars.slice(16, 17), 16) & 0x3) |
        0x8
    ).toString(16)
    return [
        chars.slice(0, 8),
        chars.slice(8, 12),
        `5${chars.slice(13, 16)}`,
        `${variant}${chars.slice(17, 20)}`,
        chars.slice(20, 32),
    ].join('-')
}

/**
 * One channel's readiness for a route read or a digest flush.
 *
 * It starts from the shared `channelReadiness` (the same predicate the channel
 * screen shows) and adds the one fact that predicate cannot see: an `email`
 * channel also needs the platform's SMTP transport. A missing channel is its own
 * typed answer — never an empty `configured: true`.
 */
export function channelReadinessForRoute(input: {
    readonly channelId: string
    readonly channel: NotificationChannelRow | null
    readonly smtpConfigured: boolean
}): NotificationRouteChannelReadiness {
    const { channel } = input
    if (channel === null)
        return {
            channelId: input.channelId,
            kind: 'unknown',
            configured: false,
            status: 'not_configured',
            missing: ['a channel'],
            reason: 'Not configured: this channel no longer exists.',
        }

    const readiness = channelReadiness({
        kind: channel.kind,
        target: channel.target,
        config: channel.config,
        secrets: parseChannelSecrets(channel.secrets),
    })
    if (!readiness.configured)
        return {
            channelId: channel.id,
            kind: channel.kind,
            configured: false,
            status: 'not_configured',
            missing: [...readiness.missing],
            reason: readiness.reason,
        }

    if (channel.kind === 'email' && !input.smtpConfigured)
        return {
            channelId: channel.id,
            kind: channel.kind,
            configured: false,
            status: 'not_configured',
            missing: ['SMTP credentials'],
            reason: 'Not configured: this platform has no SMTP transport.',
        }

    return {
        channelId: channel.id,
        kind: channel.kind,
        configured: true,
        status: 'ready',
        missing: [],
        reason: null,
    }
}

/** The escalation summary a route read carries, from the shared policy read. */
export function escalationSummaryOf(input: {
    readonly policyId: string
    readonly policyName: string
    readonly enabled: boolean
    readonly repeatCount: number
    readonly repeatAfterMinutes: number
    readonly steps: readonly {
        readonly position: number
        readonly afterMinutes: number
        readonly channelIds: readonly string[]
        readonly userIds: readonly string[]
    }[]
}): NotificationRouteEscalation {
    return {
        policyId: input.policyId,
        name: input.policyName,
        enabled: input.enabled,
        repeatCount: input.repeatCount,
        repeatAfterMinutes: input.repeatAfterMinutes,
        steps: [...input.steps]
            .sort((left, right) => left.position - right.position)
            .map((step) => ({
                position: step.position,
                afterMinutes: step.afterMinutes,
                channelIds: [...step.channelIds],
                userIds: [...step.userIds],
            })),
    }
}
