import type {
    InboxIncident,
    InboxIncidentTimelineEntry,
    InboxIncidentVerification,
} from '@deployer/bff-contracts'
import { eventDefinition } from '@deployer/shared/core/modules/notifications/events.registry'

/**
 * The incident read model: rows → generations → header + timeline.
 *
 * Ported from the old BFF's incident module. Everything here is a PURE projection: the stores
 * (notification campaign, deployments, rollbacks, audit) are read by the service and handed in,
 * so the ordering rules, the tone assignment and the recovery verdict are testable without a
 * database and without a clock. Every timeline entry carries a SERVER timestamp that is an input
 * to this file, never `Date.now()` inside it.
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
 * A generation ends when an open row appears after the previous generation was fully resolved.
 * That is the only boundary the existing table can express (it has no generation id).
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

/** `service:<uuid>` becomes `{ type: 'service', id: '<uuid>' }`. */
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

/** `<resourceKey>@<openedAt epoch ms>`; '@' separates because keys use ':'. */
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
        // The opening event is the oldest open row's: a recovery row never opens one.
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

/**
 * Fold rows into generations, grouped by resource key, newest first.
 *
 * Rows for one channel are reused across outages (the partial unique index only stops a second
 * OPEN row), so the fold is what turns a flat history into incidents.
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

/** A critical or warning event is blocking; anything else waits for a person, not the platform. */
export function incidentSeverityOf(
    eventType: string
): InboxIncident['severity'] {
    const severity = eventDefinition(eventType)?.severity
    return severity === 'critical' || severity === 'warning'
        ? 'blocking'
        : 'action'
}

/** The registry owns the copy; an unregistered type still gets a usable title. */
export function incidentTitleOf(eventType: string, label: string): string {
    const definition = eventDefinition(eventType)
    return definition === null
        ? `${eventType} on ${label}`
        : definition.title(label)
}

export type IncidentExtras = {
    /** The resource id in short form (a service name would need a project read). */
    readonly label: string
    readonly serviceId: string | null
    /** Null when the audit trail could not be read. */
    readonly acknowledgedAt: string | null
    readonly acknowledgedBy: string | null
    readonly noteCount: number | null
}

export function toIncident(
    generation: IncidentGeneration,
    extras: IncidentExtras
): InboxIncident {
    const resource = parseResourceKey(generation.resourceKey)
    return {
        id: incidentIdOf(generation.resourceKey, generation.openedAt),
        key: generation.resourceKey,
        resourceType: resource.type,
        resourceId: resource.id,
        serviceId: extras.serviceId,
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
    /** The URL the deployment recorded; the probe target when it is non-empty. */
    readonly healthCheckUrl: string | null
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

/** One `incident-close` audit row: who closed the incident, when, and why. */
export type TimelineClose = {
    readonly actorId: string | null
    readonly reason: string | null
    readonly createdAt: string
}

export type TimelineInput = {
    readonly generation: IncidentGeneration
    readonly deployments: readonly TimelineDeployment[]
    readonly rollbacks: readonly TimelineRollback[]
    readonly notes: readonly TimelineNote[]
    readonly closes?: readonly TimelineClose[]
}

const KIND_ORDER: Record<InboxIncidentTimelineEntry['kind'], number> = {
    alert: 0,
    deploy: 1,
    rollback: 2,
    note: 3,
    recovery: 4,
    close: 5,
}

/** A run's dashboard route. The Releases screen opens a run from `?run=<id>`. */
export const runRoute = (deploymentId: string): string =>
    `/releases?run=${encodeURIComponent(deploymentId)}`

/**
 * The newest run that recorded a health URL, regardless of its status.
 *
 * Verification needs a URL to probe, not a successful run: a failed deploy still knows
 * the address the service is supposed to answer on, and a service with no run after the
 * incident opened must still be probeable.
 */
export function probeTargetOf(
    deployments: readonly TimelineDeployment[]
): TimelineDeployment | null {
    return (
        [...deployments]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .find((deployment) => {
                const url = deployment.healthCheckUrl
                return typeof url === 'string' && url.trim() !== ''
            }) ?? null
    )
}

/** The newest run that recorded a probe result, whatever its status. */
export function latestProbeOf(
    deployments: readonly TimelineDeployment[]
): TimelineDeployment | null {
    return (
        [...deployments]
            .filter((deployment) => deployment.healthProbe !== null)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
    )
}

const deployTone = (status: string): InboxIncidentTimelineEntry['tone'] => {
    if (status === 'failed') return 'blocking'
    if (status === 'success' || status === 'cancelled') return 'muted'
    return 'action'
}

const rollbackTone = (status: string): InboxIncidentTimelineEntry['tone'] => {
    if (status === 'failed') return 'blocking'
    if (status === 'completed') return 'muted'
    return 'action'
}

/**
 * The recovery entry, only for a closed generation.
 *
 * A successful run is NOT evidence of serving. The entry says "serving not verified" unless the
 * closing deployment recorded a passing probe, and only then is it `recovered`.
 */
function recoveryEntry(
    input: TimelineInput
): InboxIncidentTimelineEntry | null {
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
            detail: 'No successful deployment was recorded for this window, so recovery is not verified.',
            to: null,
            tone: 'action',
        }
    }

    const probe = closing.healthProbe
    if (probe?.ok === true) {
        return {
            at: generation.closedAt,
            kind: 'recovery',
            title: `URL answered ${probe.statusCode === null ? '2xx' : String(probe.statusCode)}, recovery observed`,
            detail: `Probed ${probe.checkedAt}.`,
            to: runRoute(closing.id),
            tone: 'recovered',
            runId: closing.id,
        }
    }

    return {
        at: generation.closedAt,
        kind: 'recovery',
        title: 'Run succeeded, serving not verified',
        detail: 'The deployment finished, but no passing health probe is recorded for it.',
        to: runRoute(closing.id),
        tone: 'action',
        runId: closing.id,
    }
}

/**
 * The correlated timeline: alert, deploys, rollbacks, notes, recovery, ordered by the server
 * clock. Ties keep a causal order (the alert before the run it reported), so the history reads
 * top-down as "what happened, then what we did".
 */
export function buildTimeline(
    input: TimelineInput
): InboxIncidentTimelineEntry[] {
    const { generation } = input
    const entries: InboxIncidentTimelineEntry[] = []

    entries.push({
        at: generation.openedAt,
        kind: 'alert',
        title: incidentTitleOf(
            generation.eventType,
            parseResourceKey(generation.resourceKey).id ??
                generation.resourceKey
        ),
        detail:
            generation.channelCount === 1
                ? '1 notification channel'
                : `${String(generation.channelCount)} notification channels`,
        to: null,
        tone: incidentSeverityOf(generation.eventType),
    })

    for (const deployment of input.deployments) {
        entries.push({
            at: deployment.createdAt,
            kind: 'deploy',
            title: `${deployment.environment} deploy ${deployment.status}`,
            detail: deployment.errorMessage,
            to: runRoute(deployment.id),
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
            detail: `From ${rollback.fromDeploymentId.slice(0, 8)} to ${rollback.toDeploymentId.slice(0, 8)}`,
            to: runRoute(rollback.toDeploymentId),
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
            to: null,
            tone: 'muted',
        })
    }

    for (const close of input.closes ?? []) {
        entries.push({
            at: close.createdAt,
            kind: 'close',
            title:
                close.actorId === null
                    ? 'Incident closed'
                    : `Closed by ${close.actorId}`,
            detail: close.reason,
            to: null,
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

export type VerificationInput = {
    readonly checkedAt: string
    /** Null when the replicas could not be counted. */
    readonly replicas: {
        readonly running: number
        readonly total: number
    } | null
    readonly url: InboxIncidentVerification['url']
}

/**
 * The verdict: green needs BOTH facts, and an unread fact is not a passing one.
 *
 * Kept pure so the rule is testable without docker or egress: a caller that skipped one half
 * cannot make `verified` true by passing a nice-looking other half.
 */
export function judgeVerification(
    input: VerificationInput
): InboxIncidentVerification {
    const { replicas, url } = input

    if (replicas === null) {
        return {
            ...input,
            verified: false,
            reason: 'The replicas could not be counted, so recovery is not verified.',
        }
    }
    if (replicas.total === 0) {
        return {
            ...input,
            verified: false,
            reason: 'No replicas are reported for this service.',
        }
    }
    if (replicas.running < replicas.total) {
        return {
            ...input,
            verified: false,
            reason: `${String(replicas.total - replicas.running)} of ${String(replicas.total)} replicas are not running.`,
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
