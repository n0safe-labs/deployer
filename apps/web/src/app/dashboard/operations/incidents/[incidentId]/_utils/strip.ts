import type {
    Incident,
    IncidentDetailView,
    IncidentTimelineEntry,
    IncidentVerification,
} from '@deployer/bff-contracts'

import { exportFilename, exportRows } from '@/lib/export'
import { formatDateTime } from '@/lib/format/date'
import { formatDuration } from '@/lib/format/time'

export type IncidentDetail = IncidentDetailView
export type IncidentDelivery = IncidentDetailView['deliveries'][number]
export type IncidentTone = IncidentTimelineEntry['tone']
export type IncidentKind = IncidentTimelineEntry['kind']

/**
 * How often an open incident is re-read (`35 §4 #4`).
 *
 * A resolved incident is a record, not a live surface, so the poll stops there.
 * One constant: the strip prints it and the hook schedules it.
 */
export const INCIDENT_REFRESH_MS = 15_000

/**
 * The four tones the server assigns (`35 §1`), mapped to the one dot palette.
 * Tone is a verdict about the entry, not a status enum: a page must not derive
 * it from a deployment status on the client.
 */
export const TONE_DOT: Record<IncidentTone, string> = {
    blocking: 'bg-status-danger',
    action: 'bg-status-pending',
    recovered: 'bg-status-live',
    muted: 'bg-status-idle',
}

export const KIND_LABEL: Record<IncidentKind, string> = {
    alert: 'Alert',
    deploy: 'Deploy',
    rollback: 'Rollback',
    note: 'Note',
    recovery: 'Recovery',
}

export const SEVERITY_LABEL: Record<Incident['severity'], string> = {
    blocking: 'Blocking',
    action: 'Action',
}

export const DELIVERY_WORD: Record<IncidentDelivery['status'], string> = {
    delivered: 'Delivered',
    failed: 'Failed',
    suppressed: 'Suppressed',
}

export const DELIVERY_TONE: Record<
    IncidentDelivery['status'],
    'success' | 'destructive' | 'secondary'
> = {
    delivered: 'success',
    failed: 'destructive',
    suppressed: 'secondary',
}


/**
 * Next hands a dynamic segment over already decoded; a caller that encoded it
 * twice (or a copied URL) still lands on the same incident. An incident id is
 * `service:<id>@<epoch>` and never contains `%`, so a second decode is a no-op.
 */
export function decodeIncidentId(raw: string): string {
    try {
        return decodeURIComponent(raw)
    } catch {
        return raw
    }
}

/** `recovery` is only green when the server observed both replicas and a 2xx. */
export function verificationDetail(
    verification: IncidentVerification
): string {
    const { running, total } = verification.replicas
    const replicas = `${String(running)}/${String(total)} replicas running`
    if (verification.verified) {
        const code =
            verification.url?.statusCode === null ||
            verification.url?.statusCode === undefined
                ? '2xx'
                : String(verification.url.statusCode)
        return `${replicas} · URL answered ${code}`
    }
    return `${replicas} · ${verification.reason}`
}

/**
 * The run that opened the incident: the first blocking deploy entry.
 *
 * The server assigns the tone, so this is a lookup, not a judgement about a
 * status. A later blocking run is a second failure, never the cause.
 */
export function causalRunId(
    entries: readonly IncidentTimelineEntry[]
): string | null {
    for (const entry of entries) {
        if (
            entry.kind === 'deploy' &&
            entry.tone === 'blocking' &&
            entry.runId !== undefined
        ) {
            return entry.runId
        }
    }
    return null
}

/** Open→close in ms; null while the incident is still open or a time is unreadable. */
export function incidentDurationMs(incident: Incident): number | null {
    if (incident.closedAt === null) return null
    const opened = Date.parse(incident.openedAt)
    const closed = Date.parse(incident.closedAt)
    if (!Number.isFinite(opened) || !Number.isFinite(closed)) return null
    return Math.max(0, closed - opened)
}

/**
 * The audit ledger filtered to this incident's own actions.
 *
 * Built as a path so the same value can go into a `<Link>` and the postmortem
 * without one importing the other.
 */
export function auditTrailPath(incidentId: string): string {
    return `/dashboard/operations/audit?targetId=${encodeURIComponent(incidentId)}`
}

/**
 * Split ordered entries at the last hour, measured back from the newest entry
 * rather than the wall clock — the same rule the `Timeline` primitive uses, so
 * a record read tomorrow keeps its final hour expanded.
 */
export function splitAtWindow<T extends { at: string }>(
    entries: readonly T[],
    windowMs: number
): { recent: T[]; older: T[] } {
    const times = entries
        .map((entry) => Date.parse(entry.at))
        .filter((value) => Number.isFinite(value))
    if (times.length === 0) return { recent: [...entries], older: [] }
    const cutoff = Math.max(...times) - windowMs
    const recent: T[] = []
    const older: T[] = []
    for (const entry of entries) {
        const at = Date.parse(entry.at)
        if (!Number.isFinite(at) || at >= cutoff) recent.push(entry)
        else older.push(entry)
    }
    return { recent, older }
}

/** Older entries collapse to one group per clock hour. */
export function groupByHour<T extends { at: string }>(
    entries: readonly T[]
): { hour: string; entries: T[] }[] {
    const groups: { hour: string; entries: T[] }[] = []
    for (const entry of entries) {
        const at = Date.parse(entry.at)
        const hour = Number.isFinite(at)
            ? new Date(Math.floor(at / 3_600_000) * 3_600_000).toISOString()
            : entry.at
        const last = groups.at(-1)
        if (last?.hour === hour) {
            last.entries.push(entry)
        } else {
            groups.push({ hour, entries: [entry] })
        }
    }
    return groups
}

export interface PostmortemDocuments {
    markdown: string
    markdownFilename: string
    csv: string
    csvFilename: string
    /** Timeline entries written — the count the on-screen strip shows. */
    rows: number
}

/**
 * The shift handover (`35 §4 #7`): a projection of the same read the strip
 * renders, so the file and the page cannot disagree. `generated` is an input so
 * the document is deterministic in a test.
 */
export function postmortemDocuments(
    detail: IncidentDetail,
    generated: Date
): PostmortemDocuments {
    const { incident, timeline, deliveries, verification } = detail
    const rows = timeline.map((entry) => ({
        at: entry.at,
        kind: entry.kind,
        title: entry.title,
        detail: entry.detail ?? '',
        href: entry.href ?? '',
        runId: entry.runId ?? '',
        tone: entry.tone,
    }))
    const duration = incidentDurationMs(incident)

    const facts: [string, string][] = [
        ['Incident', incident.id],
        ['Resource', incident.key],
        ['Severity', incident.severity],
        ['State', incident.state],
        ['Opened', formatDateTime(incident.openedAt)],
        ['Closed', formatDateTime(incident.closedAt)],
        ['Duration', duration === null ? 'still open' : formatDuration(duration)],
        ['Owner', incident.ownerId ?? 'unacknowledged'],
        ['Acknowledged', formatDateTime(incident.acknowledgedAt)],
        [
            'Recovery',
            verification === null
                ? 'not verified — no health probe recorded'
                : verificationDetail(verification),
        ],
        [
            'Delivery',
            `${String(incident.channelCount)} channel(s), ${String(incident.notifyCount)} notification(s)`,
        ],
        ['Notes', String(incident.noteCount)],
        ['Read at', formatDateTime(detail.generatedAt)],
        ['Generated', generated.toISOString()],
    ]

    const lines = [
        `# ${incident.title}`,
        '',
        ...facts.map(([label, value]) => `- ${label}: ${value}`),
        '',
        '## Timeline',
        '',
    ]
    for (const entry of timeline) {
        lines.push(
            `### ${formatDateTime(entry.at)} — ${KIND_LABEL[entry.kind]} (${entry.tone})`,
            '',
            entry.title,
            ''
        )
        if (entry.detail !== null && entry.detail !== '') {
            lines.push(entry.detail, '')
        }
        if (entry.href !== null) lines.push(`Link: ${entry.href}`, '')
    }

    lines.push('## Delivery attempts', '')
    if (deliveries.length === 0) {
        lines.push('No delivery attempts were recorded for this incident.', '')
    }
    for (const delivery of deliveries) {
        lines.push(
            `- ${formatDateTime(delivery.createdAt)} · ${delivery.channelName ?? delivery.channelId} · ${DELIVERY_WORD[delivery.status]}${delivery.statusCode === null ? '' : ` · HTTP ${String(delivery.statusCode)}`}${delivery.error === null ? '' : ` · ${delivery.error}`}`
        )
    }

    lines.push(
        '',
        '## Record',
        '',
        `Audit trail for this incident (acknowledgements, notes, close): ${auditTrailPath(incident.id)}`,
        ''
    )

    const csv = exportRows(rows, {
        route: `operations/incidents/${incident.id}`,
        filename: 'incident-timeline',
        filters: { incident: incident.id },
        columns: ['at', 'kind', 'title', 'detail', 'href', 'runId', 'tone'],
        generated,
    })

    return {
        markdown: lines.join('\n'),
        markdownFilename: exportFilename('incident-postmortem', {
            filters: { incident: incident.id },
            generated,
            extension: 'md',
        }),
        csv: csv.csv,
        csvFilename: csv.filename,
        rows: csv.rows,
    }
}
