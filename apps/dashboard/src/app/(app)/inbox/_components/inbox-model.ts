import type {
    InboxAttentionKind,
    InboxAttentionSource,
    InboxBell,
    InboxIncident,
    InboxItem,
    InboxSource,
} from '@deployer/bff-contracts'

/** The sources the inbox reads, in the operator's words. */
const SOURCE_WORDS: Record<InboxSource, string> = {
    approvals: 'approval requests',
    admissions: 'capacity requests',
    services: 'services',
    deployments: 'deployments',
    nodes: 'nodes',
    ingress: 'the public edge and mesh',
    incidents: 'incidents',
    access_reviews: 'access reviews',
    deliveries: 'notification deliveries',
    attention: 'the attention store',
}

export function sourceWords(sources: readonly InboxSource[]): string[] {
    return sources.map((source) => SOURCE_WORDS[source])
}

const DETAIL_SOURCE_WORDS: Record<string, string> = {
    resource: 'the affected service',
    deployments: 'the service’s deployments',
    audit: 'notes and acknowledgements',
    rollbacks: 'rollbacks',
    deliveries: 'notification deliveries',
    replicas: 'running replicas',
    postmortem: 'the postmortem',
}

/** Detail and list sources of an incident, in the operator's words. Unknown names pass through. */
export function incidentSourceWords(sources: readonly string[]): string[] {
    return sources.map((source) => DETAIL_SOURCE_WORDS[source] ?? source)
}

export const KINDS = [
    'all',
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
    'incident',
    'access_review',
    'delivery_failure',
    'service',
    'watch',
] as const
export type KindFilter = (typeof KINDS)[number]

const KIND_WORDS: Record<InboxAttentionKind, string> = {
    approval: 'Approval',
    admission: 'Capacity request',
    deployment: 'Deployment',
    node: 'Node',
    edge: 'Public edge',
    mesh: 'Mesh',
    incident: 'Incident',
    access_review: 'Access review',
    delivery_failure: 'Notification delivery',
    service: 'Service',
    watch: 'Watch',
}

export function kindWord(kind: InboxAttentionKind): string {
    return KIND_WORDS[kind]
}

export function kindFilterLabel(kind: KindFilter): string {
    return kind === 'all' ? 'All kinds' : kindWord(kind)
}

export const SOURCE_FILTERS = [
    'all',
    'approvals',
    'admissions',
    'deployments',
    'nodes',
    'ingress',
    'incidents',
    'access_reviews',
    'deliveries',
    'events',
] as const
export type SourceFilter = (typeof SOURCE_FILTERS)[number]

const SOURCE_FILTER_WORDS: Record<SourceFilter, string> = {
    all: 'All sources',
    approvals: 'Approvals',
    admissions: 'Capacity requests',
    deployments: 'Deployments',
    nodes: 'Nodes',
    ingress: 'Edge and mesh',
    incidents: 'Incidents',
    access_reviews: 'Access reviews',
    deliveries: 'Notification deliveries',
    events: 'Service events',
}

export function sourceFilterLabel(source: SourceFilter): string {
    return SOURCE_FILTER_WORDS[source]
}

/** The contract's source value for a filter, or undefined for `all`. */
export function sourceFilterValue(
    source: SourceFilter
): InboxAttentionSource | undefined {
    return source === 'all' ? undefined : source
}

export const SEVERITY_FILTERS = ['all', 'blocking', 'action'] as const
export type SeverityFilter = (typeof SEVERITY_FILTERS)[number]

export function severityFilterLabel(severity: SeverityFilter): string {
    return severity === 'all'
        ? 'All severities'
        : severity === 'blocking'
          ? 'Blocking'
          : 'Needs action'
}

/** The contract's severity value for a filter, or undefined for `all`. */
export function severityFilterValue(
    severity: SeverityFilter
): 'blocking' | 'action' | undefined {
    return severity === 'all' ? undefined : severity
}

/**
 * The bell in one sentence.
 *
 * ── WHY THIS IS A PURE FUNCTION ─────────────────────────────────────────────
 * The screen must not render a number it computed differently from the server.
 * The sentence is built from the server's counts only, and a source that did not
 * answer adds "not checked" instead of pretending the queue is empty.
 */
export function bellSummary(bell: InboxBell): string {
    const work = [
        bell.blocking === 0 ? null : `${String(bell.blocking)} blocking`,
        bell.action === 0 ? null : `${String(bell.action)} need action`,
    ].filter((part): part is string => part !== null)
    const unseen =
        bell.unseen === 0 ? 'Nothing new' : `${String(bell.unseen)} new`
    const firstMissing = bell.notChecked[0]
    const missing =
        firstMissing === undefined
            ? ''
            : ` · not checked: ${SOURCE_WORDS[firstMissing]}`
    return work.length === 0
        ? `${unseen}${missing}`
        : `${unseen} · ${work.join(' · ')}${missing}`
}

/** Blocking stops work; action is something a person should do. Word and tone, never colour alone. */
export function severityMark(severity: InboxItem['severity']): {
    tone: 'fault' | 'idle'
    word: string
} {
    return severity === 'blocking'
        ? { tone: 'fault', word: 'Blocking' }
        : { tone: 'idle', word: 'Needs action' }
}

/** The ISO time `hours` after `now`. The server caps a snooze at one day. */
export function snoozeUntil(now: Date, hours: number): string {
    return new Date(now.getTime() + hours * 3_600_000).toISOString()
}

export const SNOOZE_CHOICES: readonly { hours: number; label: string }[] = [
    { hours: 1, label: 'Snooze for 1 hour' },
    { hours: 4, label: 'Snooze for 4 hours' },
    { hours: 24, label: 'Snooze until tomorrow' },
]

export function incidentSeverityMark(severity: InboxIncident['severity']): {
    tone: 'fault' | 'idle'
    word: string
} {
    return severityMark(severity)
}

/** An incident's state as a mark: an open one is a fault until it is closed. */
export function incidentStateMark(state: InboxIncident['state']): {
    tone: 'fault' | 'live'
    word: string
} {
    return state === 'open'
        ? { tone: 'fault', word: 'Open' }
        : { tone: 'live', word: 'Closed' }
}

type EntryTone = 'blocking' | 'action' | 'recovered' | 'muted'

/** A timeline entry's tone as a mark. `recovered` is the server's verdict from observed evidence. */
export function entryMark(tone: EntryTone): {
    tone: 'fault' | 'idle' | 'live'
    word: string
} {
    switch (tone) {
        case 'blocking':
            return { tone: 'fault', word: 'Blocking' }
        case 'action':
            return { tone: 'idle', word: 'Needs action' }
        case 'recovered':
            return { tone: 'live', word: 'Recovered' }
        case 'muted':
            return { tone: 'idle', word: 'Info' }
    }
}

const ENTRY_KIND_WORDS = {
    alert: 'Alert',
    deploy: 'Deployment',
    rollback: 'Rollback',
    note: 'Note',
    recovery: 'Recovery',
    close: 'Close',
} as const

export function entryKindWord(kind: keyof typeof ENTRY_KIND_WORDS): string {
    return ENTRY_KIND_WORDS[kind]
}

/** A permission as a sentence a second person can consent to; the raw name is the fallback. */
const ACTIONS: readonly { prefix: string; verb: string }[] = [
    { prefix: 'deployment:', verb: 'Deploy or change a deployment of' },
    { prefix: 'service:', verb: 'Change' },
    { prefix: 'project:', verb: 'Change' },
    { prefix: 'user:', verb: 'Change the account' },
    { prefix: 'role', verb: 'Change a role' },
    { prefix: 'platform.secret:', verb: 'Act on a platform secret for' },
]

export function approvalAction(permission: string): string {
    const known = ACTIONS.find((entry) => permission.startsWith(entry.prefix))
    return known === undefined ? `Use ${permission} on` : known.verb
}

const SCOPE_LABELS: Record<string, string> = {
    serviceId: 'Service',
    projectId: 'Project',
    environment: 'Environment',
    userId: 'Account',
    roleId: 'Role',
    platform: 'Platform',
}

/** The request's scope as labelled facts, known keys first in a stable order, then the rest. */
export function approvalFacts(
    scope: Record<string, unknown>
): { label: string; value: string }[] {
    const text = (value: unknown): string =>
        typeof value === 'string' ? value : JSON.stringify(value)
    const known = Object.entries(SCOPE_LABELS)
        .filter(([key]) => scope[key] !== undefined && scope[key] !== null)
        .map(([key, label]) => ({ label, value: text(scope[key]) }))
    const rest = Object.entries(scope)
        .filter(
            ([key, value]) =>
                !(key in SCOPE_LABELS) && value !== undefined && value !== null
        )
        .map(([key, value]) => ({ label: key, value: text(value) }))
    return [...known, ...rest]
}
