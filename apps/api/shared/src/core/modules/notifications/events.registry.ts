/**
 * The ONE event vocabulary (`OBS-020`, 33 §3).
 *
 * Every notifiable type names its producer, severity, recovery flag, title,
 * deep link and whether a channel switch may offer it. `NOTIFIABLE_EVENT_TYPES`,
 * `RECOVERY_EVENT_TYPES`, the message templates and the channel write validator
 * all read this list; a second list of event names is the defect this replaces.
 *
 * ── WHY `producer` AND NOT A COMMENT ────────────────────────────────────────
 * A switch that governs nothing is a control whose capability cannot be
 * resolved. `planned` types are in the vocabulary (so a stored filter still
 * validates) but are not offered as a switch, because no code emits them yet.
 */

export type NotificationSeverity = 'critical' | 'warning' | 'info' | 'resolved'

/** The subject the event is about, used to build its deep link. */
export type EventSubject = {
    /** `aggregateId` of the envelope: the run, node, approval or dependency. */
    readonly aggregateId: string
    /** The envelope payload, already enriched with the row's project/service. */
    readonly payload: Readonly<Record<string, unknown>>
}

export type EventDefinition = {
    readonly type: string
    readonly severity: NotificationSeverity
    /** A recovery event closes an incident instead of opening one. */
    readonly recovery: boolean
    readonly title: (label: string) => string
    readonly link: (subject: EventSubject) => string | null
    /**
     * `live` = a producer writes it today. `planned` = vocabulary only: not
     * offered as a switch, never claimed as delivered.
     */
    readonly producer: 'live' | 'planned'
}

const idOf = (
    payload: Readonly<Record<string, unknown>>,
    key: string,
    fallback: string
): string => {
    const value = payload[key]
    return typeof value === 'string' && value.length > 0 ? value : fallback
}

// prettier-ignore
export const EVENT_REGISTRY = [
    {
        type: 'deployment.failed',
        severity: 'critical',
        recovery: false,
        title: (label) => `Deployment failed — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/deployments?deploymentId=${encodeURIComponent(idOf(payload, 'deploymentId', aggregateId))}`,
        producer: 'live',
    },
    {
        type: 'deployment.succeeded',
        severity: 'info',
        recovery: false,
        title: (label) => `Deployment succeeded — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/deployments?deploymentId=${encodeURIComponent(idOf(payload, 'deploymentId', aggregateId))}`,
        producer: 'live',
    },
    {
        type: 'deployment.recovered',
        severity: 'resolved',
        recovery: true,
        title: (label) => `Deployment recovered — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/deployments?deploymentId=${encodeURIComponent(idOf(payload, 'deploymentId', aggregateId))}`,
        producer: 'live',
    },
    {
        // No workload health writer exists yet (P1-16): a deployed service's
        // failure is `deployment.failed` today, so this type is not switchable.
        type: 'service.down',
        severity: 'critical',
        recovery: false,
        title: (label) => `Service down — ${label}`,
        link: () => '/dashboard/services',
        producer: 'planned',
    },
    {
        type: 'service.up',
        severity: 'resolved',
        recovery: true,
        title: (label) => `Service recovered — ${label}`,
        link: () => '/dashboard/services',
        producer: 'planned',
    },
    {
        type: 'node.down',
        severity: 'critical',
        recovery: false,
        title: (label) => `Node down — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/nodes/${encodeURIComponent(idOf(payload, 'nodeId', aggregateId))}`,
        producer: 'live',
    },
    {
        type: 'node.up',
        severity: 'resolved',
        recovery: true,
        title: (label) => `Node recovered — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/nodes/${encodeURIComponent(idOf(payload, 'nodeId', aggregateId))}`,
        producer: 'live',
    },
    {
        type: 'node.silent',
        severity: 'warning',
        recovery: false,
        title: (label) => `Node silent — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/nodes/${encodeURIComponent(idOf(payload, 'nodeId', aggregateId))}`,
        producer: 'live',
    },
    {
        // The fleet evacuation sweep emits this once a node's workloads have moved.
        type: 'node.workloads.evacuated',
        severity: 'warning',
        recovery: false,
        title: (label) => `Node evacuated — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/nodes/${encodeURIComponent(idOf(payload, 'nodeId', aggregateId))}`,
        producer: 'live',
    },
    {
        type: 'mesh.link.down',
        severity: 'critical',
        recovery: false,
        title: (label) => `Mesh link down — ${label}`,
        link: () => '/dashboard/network',
        producer: 'live',
    },
    {
        type: 'mesh.link.up',
        severity: 'resolved',
        recovery: true,
        title: (label) => `Mesh link recovered — ${label}`,
        link: () => '/dashboard/network',
        producer: 'live',
    },
    {
        type: 'mesh.link.relayed',
        severity: 'warning',
        recovery: false,
        title: (label) => `Mesh link relayed — ${label}`,
        link: () => '/dashboard/network',
        producer: 'live',
    },
    {
        type: 'mesh.handshake.stale',
        severity: 'warning',
        recovery: false,
        title: (label) => `Mesh handshake stale — ${label}`,
        link: () => '/dashboard/network',
        producer: 'live',
    },
    {
        type: 'certificate.expiring',
        severity: 'warning',
        recovery: false,
        title: (label) => `Certificate expiring — ${label}`,
        link: () => '/dashboard/settings/domains',
        producer: 'live',
    },
    {
        type: 'certificate.expired',
        severity: 'critical',
        recovery: false,
        title: (label) => `Certificate expired — ${label}`,
        link: () => '/dashboard/settings/domains',
        producer: 'live',
    },
    {
        type: 'certificate.renewed',
        severity: 'resolved',
        recovery: true,
        title: (label) => `Certificate renewed — ${label}`,
        link: () => '/dashboard/settings/domains',
        producer: 'live',
    },
    {
        // The on-call worker pages through `deliverToChannel` with this type, so an
        // operator can mute escalations on one channel without muting every incident.
        type: 'on_call.escalated',
        severity: 'critical',
        recovery: false,
        title: (label) => `On-call escalation — ${label}`,
        link: () => '/settings/on-call',
        producer: 'live',
    },
    {
        // A scheduled backup failure is reported by the platform metrics today; no
        // core event producer exists yet, so it is vocabulary without a switch.
        type: 'backup.failed',
        severity: 'critical',
        recovery: false,
        title: (label) => `Backup failed — ${label}`,
        link: () => '/settings/backups',
        producer: 'planned',
    },
    {
        // API keys carry an expiry but no sweep emits a warning yet.
        type: 'api_token.expiring',
        severity: 'warning',
        recovery: false,
        title: (label) => `API token expiring — ${label}`,
        link: () => '/settings/account',
        producer: 'planned',
    },
    {
        type: 'api_token.expired',
        severity: 'critical',
        recovery: false,
        title: (label) => `API token expired — ${label}`,
        link: () => '/settings/account',
        producer: 'planned',
    },
    {
        type: 'approval.requested',
        severity: 'warning',
        recovery: false,
        title: (label) => `Approval requested — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/operations?approval=${encodeURIComponent(idOf(payload, 'approvalId', aggregateId))}`,
        producer: 'live',
    },
    {
        // Expiring needs a scheduled sweep; no producer exists yet.
        type: 'approval.expiring',
        severity: 'warning',
        recovery: false,
        title: (label) => `Approval expiring — ${label}`,
        link: ({ aggregateId, payload }) =>
            `/dashboard/operations?approval=${encodeURIComponent(idOf(payload, 'approvalId', aggregateId))}`,
        producer: 'planned',
    },
    {
        // The platform's OWN dependency health, renamed from `service.down` so
        // "service down" means a deployed project service and nothing else.
        type: 'platform.health.down',
        severity: 'warning',
        recovery: false,
        title: (label) => `Platform dependency down — ${label}`,
        link: () => '/dashboard/operations',
        producer: 'live',
    },
    {
        type: 'platform.health.up',
        severity: 'resolved',
        recovery: true,
        title: (label) => `Platform dependency recovered — ${label}`,
        link: () => '/dashboard/operations',
        producer: 'live',
    },
    {
        type: 'heartbeat.late',
        severity: 'warning',
        recovery: false,
        title: (label) => `Heartbeat monitor late — ${label}`,
        link: ({ aggregateId }) =>
            `/dashboard/monitoring?monitorId=${encodeURIComponent(aggregateId)}`,
        producer: 'live',
    },
    {
        type: 'heartbeat.down',
        severity: 'critical',
        recovery: false,
        title: (label) => `Heartbeat monitor down — ${label}`,
        link: ({ aggregateId }) =>
            `/dashboard/monitoring?monitorId=${encodeURIComponent(aggregateId)}`,
        producer: 'live',
    },
    {
        type: 'heartbeat.recovered',
        severity: 'resolved',
        recovery: true,
        title: (label) => `Heartbeat monitor recovered — ${label}`,
        link: ({ aggregateId }) =>
            `/dashboard/monitoring?monitorId=${encodeURIComponent(aggregateId)}`,
        producer: 'live',
    },
] as const satisfies readonly EventDefinition[]

export type NotifiableEventType = (typeof EVENT_REGISTRY)[number]['type']

export const NOTIFIABLE_EVENT_TYPES: readonly NotifiableEventType[] =
    EVENT_REGISTRY.map((event) => event.type)

/** The types a channel switch may offer: a producer exists for each. */
export const TOGGLABLE_EVENT_TYPES: readonly NotifiableEventType[] =
    EVENT_REGISTRY.filter((event) => event.producer === 'live').map(
        (event) => event.type
    )

export const RECOVERY_EVENT_TYPES: readonly NotifiableEventType[] =
    EVENT_REGISTRY.filter((event) => event.recovery).map((event) => event.type)

const BY_TYPE = new Map<string, EventDefinition>(
    EVENT_REGISTRY.map((event) => [event.type, event])
)

export function eventDefinition(type: string): EventDefinition | null {
    return BY_TYPE.get(type) ?? null
}
