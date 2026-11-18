import type {
    Incident,
    IncidentTimelineEntry,
    IncidentVerification,
} from '@deployer/bff-contracts'
import { eventDefinition } from '@deployer/shared/core/modules/notifications/index'

/**
 * The incident read model: rows → generations → header + timeline.
 *
 * Everything here is a PURE projection. The stores (notification campaign, deployments,
 * rollbacks, audit) are read by the service and handed in, so the ordering rules, the
 * tone assignment and the recovery verdict are testable without a database and without
 * a clock — `35 §6.2` requires every entry to carry a server timestamp, which means the
 * timestamp is an input to this file, never `Date.now()` inside it.
 */

/** One `notification_incidents` row, as the repository hands it over. */
export type IncidentRowView = {
    readonly id: string
    readonly channelId: string
    readonly resourceKey: string
    readonly eventType: string
    readonly state: 'open' | 'resolved'
    readonly createdAt: string
    readonly updatedAt: string
    readonly notifyCount: number
}

/**
 * One outage: the rows a single campaign opened, per channel.
 *
 * A generation ends when an open row appears after the previous generation was fully
 * resolved. That is the only boundary the existing table can express — it has no
 * generation id — and it is enough for the two questions the strip asks ("what is open
 * now", "what closed when").
 */
export type IncidentGeneration = {
    readonly resourceKey: string
    readonly eventType: string
    readonly state: 'open' | 'resolved'
    readonly openedAt: string
    readonly closedAt: string | null
    readonly notifyCount: number
    readonly channelCount: number
    readonly rows: readonly IncidentRowView[]
}

export type ResourceRef = {
    readonly type: 'service' | 'deployment' | 'node' | 'other'
    readonly id: string | null
}

/** `service:<uuid>` → `{ type: 'service', id: '<uuid>' }`. */
export function parseResourceKey(key: string): ResourceRef {
    const separator = key.indexOf(':')
    if (separator <= 0) return { type: 'other', id: null }
    const type = key.slice(0, separator)
    const id = key.slice(separator + 1)
    if (id === '') return { type: 'other', id: null }
    return {
        type:
            type === 'service' || type === 'deployment' || type === 'node'
                ? type
                : 'other',
        id,
    }
}

/** `<resourceKey>@<openedAt epoch ms>`; the '@' is the separator because keys use ':'. */
export function incidentIdOf(resourceKey: string, openedAt: string): string {
    return `${resourceKey}@${String(Date.parse(openedAt))}`
}

export function parseIncidentId(
    incidentId: string
): { resourceKey: string; openedAtMs: number } | null {
    const separator = incidentId.lastIndexOf('@')
    if (separator <= 0) return null
    const openedAtMs = Number(incidentId.slice(separator + 1))
    if (!Number.isFinite(openedAtMs) || openedAtMs <= 0) return null
    return { resourceKey: incidentId.slice(0, separator), openedAtMs }
}

/**
 * Fold rows into generations, grouped by resource key.
 *
 * Rows for one channel are reused across outages (the partial unique index only stops a
 * second OPEN row), so the fold is what turns a flat history into incidents.
 */
export function groupIncidents(
    rows: readonly IncidentRowView[]
): IncidentGeneration[] {
    const byKey = new Map<string, IncidentRowView[]>()
    for (const row of rows) {
        const key = byKey.get(row.resourceKey) ?? []
        key.push(row)
        byKey.set(row.resourceKey, key)
    }

    const generations: IncidentGeneration[] = []
    for (const [resourceKey, keyRows] of byKey) {
        const ordered = [...keyRows].sort((a, b) =>
            a.createdAt.localeCompare(b.createdAt)
        )
        let current: IncidentRowView[] = []
        let currentResolved = false
        const flush = (): void => {
            if (current.length === 0) return
            generations.push(toGeneration(resourceKey, current))
        }

        for (const row of ordered) {
            if (row.state === 'open' && currentResolved) {
                flush()
                current = []
                currentResolved = false
            }
            current.push(row)
            if (row.state === 'resolved') currentResolved = true
        }
        flush()
    }

    return generations.sort((a, b) => b.openedAt.localeCompare(a.openedAt))
}

function toGeneration(
    resourceKey: string,
    rows: IncidentRowView[]
): IncidentGeneration {
    const openedAt = rows[0]?.createdAt ?? new Date(0).toISOString()
    const open = rows.some((row) => row.state === 'open')
    const closedAt = open
        ? null
        : (rows
              .filter((row) => row.state === 'resolved')
              .map((row) => row.updatedAt)
              .sort()
              .at(-1) ?? null)
    return {
        resourceKey,
        // The opening event is the oldest row's: a recovery row never opens one.
        eventType:
            rows.find((row) => row.state === 'open')?.eventType ??
            rows[0]?.eventType ??
            'unknown',
        state: open ? 'open' : 'resolved',
        openedAt,
        closedAt,
        notifyCount: rows.reduce((sum, row) => sum + row.notifyCount, 0),
        channelCount: new Set(rows.map((row) => row.channelId)).size,
        rows,
    }
}

/** The generation an incident id names, or null when its rows are gone. */
export function findGeneration(
    rows: readonly IncidentRowView[],
    incidentId: string
): IncidentGeneration | null {
    const parsed = parseIncidentId(incidentId)
    if (parsed === null) return null
    const generation = groupIncidents(
        rows.filter((row) => row.resourceKey === parsed.resourceKey)
    ).find((candidate) => Date.parse(candidate.openedAt) === parsed.openedAtMs)
    return generation ?? null
}

/** A critical/warning event is blocking; anything else waits for a human, not the platform. */
export function incidentSeverityOf(
    eventType: string
): Incident['severity'] {
    const severity = eventDefinition(eventType)?.severity
    return severity === 'critical' || severity === 'warning'
        ? 'blocking'
        : 'action'
}

/** The registry owns the copy; an unregistered type still gets a usable title. */
export function incidentTitleOf(eventType: string, label: string): string {
    const definition = eventDefinition(eventType)
    return definition === null
        ? `${eventType} — ${label}`
        : definition.title(label)
}

export type IncidentExtras = {
    /** The service name when the read resolved one, else the resource id short form. */
    readonly label: string
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly acknowledgedAt: string | null
    readonly acknowledgedBy: string | null
    readonly noteCount: number
}

export function toIncident(
    generation: IncidentGeneration,
    extras: IncidentExtras
): Incident {
    const resource = parseResourceKey(generation.resourceKey)
    return {
        id: incidentIdOf(generation.resourceKey, generation.openedAt),
        key: generation.resourceKey,
        resourceType: resource.type,
        resourceId: resource.id,
        serviceId: extras.serviceId,
        projectId: extras.projectId,
        severity: incidentSeverityOf(generation.eventType),
        state: generation.state,
        title: incidentTitleOf(generation.eventType, extras.label),
        openedAt: generation.openedAt,
        closedAt: generation.closedAt,
        ownerId: extras.acknowledgedBy,
        acknowledgedAt: extras.acknowledgedAt,
        noteCount: extras.noteCount,
        channelCount: generation.channelCount,
        notifyCount: generation.notifyCount,
    }
}

export type TimelineDeployment = {
    readonly id: string
    readonly status: string
    readonly environment: string
    readonly createdAt: string
    readonly errorMessage: string | null
    readonly healthProbe: {
        readonly ok: boolean
        readonly statusCode: number | null
        readonly checkedAt: string
    } | null
}

export type TimelineRollback = {
    readonly id: string
    readonly fromDeploymentId: string
    readonly toDeploymentId: string
    readonly status: string
    readonly createdAt: string
    readonly startedAt: string | null
    readonly completedAt: string | null
}

export type TimelineNote = {
    readonly id: number
    readonly actorId: string | null
    readonly body: string
    readonly createdAt: string
}

export type TimelineInput = {
    readonly generation: IncidentGeneration
    readonly serviceId: string | null
    readonly deployments: readonly TimelineDeployment[]
    readonly rollbacks: readonly TimelineRollback[]
    readonly notes: readonly TimelineNote[]
}

const KIND_ORDER: Record<IncidentTimelineEntry['kind'], number> = {
    alert: 0,
    deploy: 1,
    rollback: 2,
    note: 3,
    recovery: 4,
}

const runHref = (
    serviceId: string | null,
    deploymentId: string
): string =>
    serviceId === null
        ? `/dashboard/deployments?deploymentId=${encodeURIComponent(deploymentId)}`
        : `/dashboard/deployments?service=${encodeURIComponent(serviceId)}&deploymentId=${encodeURIComponent(deploymentId)}`

const deployTone = (
    status: string
): IncidentTimelineEntry['tone'] => {
    if (status === 'failed') return 'blocking'
    if (status === 'success' || status === 'cancelled') return 'muted'
    return 'action'
}

const rollbackTone = (
    status: string
): IncidentTimelineEntry['tone'] => {
    if (status === 'failed') return 'blocking'
    if (status === 'completed') return 'muted'
    return 'action'
}

/**
 * The correlated timeline: alert, deploys, rollbacks, notes, recovery, ordered by the
 * server clock. Ties keep a causal order (alert before the run it reported), so the
 * strip reads top-down as "what happened, then what we did".
 */
export function buildTimeline(
    input: TimelineInput
): IncidentTimelineEntry[] {
    const { generation, serviceId } = input
    const entries: IncidentTimelineEntry[] = []

    entries.push({
        at: generation.openedAt,
        kind: 'alert',
        title: incidentTitleOf(
            generation.eventType,
            parseResourceKey(generation.resourceKey).id ?? generation.resourceKey
        ),
        detail:
            generation.channelCount === 1
                ? '1 notification channel'
                : `${String(generation.channelCount)} notification channels`,
        href: `/dashboard/operations/incidents/${encodeURIComponent(incidentIdOf(generation.resourceKey, generation.openedAt))}`,
        tone: incidentSeverityOf(generation.eventType),
    })

    for (const deployment of input.deployments) {
        entries.push({
            at: deployment.createdAt,
            kind: 'deploy',
            title: `${deployment.environment} deploy ${deployment.status}`,
            detail: deployment.errorMessage,
            href: runHref(serviceId, deployment.id),
            tone: deployTone(deployment.status),
            runId: deployment.id,
        })
    }

    for (const rollback of input.rollbacks) {
        entries.push({
            at:
                rollback.startedAt ??
                rollback.completedAt ??
                rollback.createdAt,
            kind: 'rollback',
            title: `Rollback ${rollback.status}`,
            detail: `${rollback.fromDeploymentId.slice(0, 8)} → ${rollback.toDeploymentId.slice(0, 8)}`,
            href: runHref(serviceId, rollback.toDeploymentId),
            tone: rollbackTone(rollback.status),
            runId: rollback.toDeploymentId,
        })
    }

    for (const note of input.notes) {
        entries.push({
            at: note.createdAt,
            kind: 'note',
            title: 'Note',
            detail: note.body,
            href: null,
            tone: 'muted',
        })
    }

    const recovery = recoveryEntry(input)
    if (recovery !== null) entries.push(recovery)

    return entries.sort((a, b) => {
        const byTime = a.at.localeCompare(b.at)
        if (byTime !== 0) return byTime
        const byKind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
        if (byKind !== 0) return byKind
        return a.title.localeCompare(b.title)
    })
}

/**
 * The recovery entry, only for a closed generation.
 *
 * `35 §4` recovery honesty rule: a successful run is NOT evidence. The entry says
 * "serving not verified" unless the closing deployment recorded a passing probe, and
 * only then is it `recovered`.
 */
function recoveryEntry(
    input: TimelineInput
): IncidentTimelineEntry | null {
    const { generation } = input
    if (generation.state !== 'resolved' || generation.closedAt === null) {
        return null
    }

    const closing = [...input.deployments]
        .filter(
            (deployment) =>
                deployment.status === 'success' &&
                deployment.createdAt >= generation.openedAt
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]

    if (closing === undefined) {
        return {
            at: generation.closedAt,
            kind: 'recovery',
            title: 'Closed without a successful run',
            detail:
                'No successful deployment was recorded for this window; recovery is not verified.',
            href: null,
            tone: 'action',
        }
    }

    const probe = closing.healthProbe
    if (probe?.ok === true) {
        return {
            at: generation.closedAt,
            kind: 'recovery',
            title: `URL answered ${probe.statusCode === null ? '2xx' : String(probe.statusCode)} — recovery observed`,
            detail: `Probed ${probe.checkedAt}.`,
            href: runHref(input.serviceId, closing.id),
            tone: 'recovered',
            runId: closing.id,
        }
    }

    return {
        at: generation.closedAt,
        kind: 'recovery',
        title: 'Run succeeded — serving not verified',
        detail:
            'The deployment finished, but no passing health probe is recorded for it.',
        href: runHref(input.serviceId, closing.id),
        tone: 'action',
        runId: closing.id,
    }
}

export type VerificationInput = {
    readonly checkedAt: string
    readonly replicas: { readonly running: number; readonly total: number }
    readonly url: IncidentVerification['url']
}

/**
 * The verdict (`C4`): green needs BOTH facts.
 *
 * Kept pure so the rule is testable without docker or egress: a caller that skipped one
 * half cannot make `verified` true by passing a nice-looking other half.
 */
export function judgeVerification(
    input: VerificationInput
): IncidentVerification {
    const { running, total } = input.replicas
    const url = input.url

    if (total === 0) {
        return {
            ...input,
            verified: false,
            reason: 'No replicas are reported for this service.',
        }
    }
    if (running < total) {
        return {
            ...input,
            verified: false,
            reason: `${String(total - running)} of ${String(total)} replicas are not running.`,
        }
    }
    if (url === null) {
        return {
            ...input,
            verified: false,
            reason: 'The closing deployment recorded no health URL to probe.',
        }
    }
    if (!url.ok) {
        return {
            ...input,
            verified: false,
            reason: url.refused
                ? 'The recorded URL was refused by the network policy.'
                : (url.error ?? 'The recorded URL did not answer 2xx.'),
        }
    }
    return { ...input, verified: true, reason: '' }
}
