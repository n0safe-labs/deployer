import type {
    InboxIncident,
    InboxIncidentTimelineEntry,
} from '@deployer/bff-contracts'
import type { SortState } from '@deployer/ui/dashboard'

/** The sources an incident read composes, in the operator's words. */
const SOURCE_WORDS: Record<string, string> = {
    resource: 'the affected service',
    deployments: 'the service’s deployments',
    audit: 'notes and acknowledgements',
    rollbacks: 'rollbacks',
    deliveries: 'notification deliveries',
    replicas: 'running replicas',
}

/** A list's `notChecked` names, as words a sentence can use. Unknown names pass through. */
export function incidentSourceWords(sources: readonly string[]): string[] {
    return sources.map((source) => SOURCE_WORDS[source] ?? source)
}

/** Blocking stops work; action is something a person should do. Word and tone, never colour alone. */
export function incidentSeverityMark(severity: InboxIncident['severity']): {
    tone: 'fault' | 'idle'
    word: string
} {
    return severity === 'blocking'
        ? { tone: 'fault', word: 'Blocking' }
        : { tone: 'idle', word: 'Needs action' }
}

export function incidentStateMark(state: InboxIncident['state']): {
    tone: 'fault' | 'live'
    word: string
} {
    return state === 'open'
        ? { tone: 'fault', word: 'Open' }
        : { tone: 'live', word: 'Resolved' }
}

/** A timeline entry's tone as a mark. `recovered` is the server's verdict from observed evidence. */
export function entryMark(tone: InboxIncidentTimelineEntry['tone']): {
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

const ENTRY_KIND_WORDS: Record<InboxIncidentTimelineEntry['kind'], string> = {
    alert: 'Alert',
    deploy: 'Deployment',
    rollback: 'Rollback',
    note: 'Note',
    recovery: 'Recovery',
    close: 'Closed',
}

export function entryKindWord(
    kind: InboxIncidentTimelineEntry['kind']
): string {
    return ENTRY_KIND_WORDS[kind]
}

/**
 * Search the fields the contract carries: the title and the resource the incident is about.
 * The list procedure has no free-text input, so this narrows the page the server returned.
 */
export function matchesIncident(
    incident: InboxIncident,
    query: string
): boolean {
    const needle = query.trim().toLowerCase()
    if (needle === '') return true
    return [
        incident.title,
        incident.key,
        incident.resourceType,
        incident.resourceId ?? '',
        incident.serviceId ?? '',
    ]
        .join('\n')
        .toLowerCase()
        .includes(needle)
}

const SEVERITY_RANK: Record<InboxIncident['severity'], number> = {
    blocking: 0,
    action: 1,
}

const STATE_RANK: Record<InboxIncident['state'], number> = {
    open: 0,
    resolved: 1,
}

/**
 * Sort the page the server returned. The list contract has no `sort` input, so the order is
 * applied to the loaded page; pagination still comes from `limit` / `offset`.
 */
export function sortIncidents(
    incidents: readonly InboxIncident[],
    sort: SortState | null
): InboxIncident[] {
    if (sort === null) return [...incidents]
    const sign = sort.direction === 'asc' ? 1 : -1
    return [...incidents].sort((a, b) => {
        switch (sort.id) {
            case 'state':
                return sign * (STATE_RANK[a.state] - STATE_RANK[b.state])
            case 'severity':
                return (
                    sign *
                    (SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
                )
            case 'resource':
                return sign * a.key.localeCompare(b.key)
            case 'title':
                return sign * a.title.localeCompare(b.title)
            default:
                return sign * a.openedAt.localeCompare(b.openedAt)
        }
    })
}
