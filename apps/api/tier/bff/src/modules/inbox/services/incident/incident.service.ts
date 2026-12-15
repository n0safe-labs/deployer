import { Context, Effect } from 'effect'

import type {
    InboxIncident,
    InboxIncidentDetail,
    InboxIncidentDetailSource,
    InboxIncidentList,
    InboxIncidentVerification,
} from '@deployer/bff-contracts'
import type { Deployment } from '@deployer/contracts-entities'
import { deploymentContract } from '@deployer/runtime-contracts/modules/deployment'
import { dockerContract } from '@deployer/runtime-contracts/modules/docker'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    optional,
    type Section,
} from '../../../../shared/screen-read/services/screen-read.service'
import { AttentionClientsPort } from '../../../attention/attention.clients.port'
import { failedSources } from '../../inbox-items/inbox-items'
import { IncidentClosedError, IncidentNotFoundError } from '../../inbox.errors'
import { toPostmortemSummary } from '../../incident-postmortem/incident-postmortem.model'
import {
    buildTimeline,
    findGeneration,
    groupIncidents,
    incidentIdOf,
    incidentSeverityOf,
    judgeVerification,
    latestProbeOf,
    parseIncidentId,
    parseResourceKey,
    probeTargetOf,
    toIncident,
    type IncidentGeneration,
    type TimelineClose,
    type TimelineDeployment,
    type TimelineRollback,
} from '../../incident-read-model/incident-read-model'
import { IncidentPostmortemRepository } from '../../repositories/incident-postmortem.repository'
import {
    INCIDENT_ACK_ACTION,
    INCIDENT_CLOSE_ACTION,
    INCIDENT_NOTE_ACTION,
    IncidentRepository,
    type IncidentAuditEntryView,
} from '../../repositories/incident.repository'

/** How far back `list` looks when the caller names no window. */
const DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

/** One window of runs; 100 is more history than an incident needs. */
const WINDOW_DEPLOYMENT_LIMIT = 100

/** Rollback history is one call per run, so the read stops at the newest ones. */
const ROLLBACK_READ_LIMIT = 10

const LIST_SOURCES = ['deployments', 'audit'] as const

/** Urgency ranks, ascending: the most urgent value sorts first when the direction is `asc`. */
const SEVERITY_RANK: Record<'blocking' | 'action', number> = {
    blocking: 0,
    action: 1,
}

/** Work still waiting sorts before work that is done, when the direction is `asc`. */
const STATE_RANK: Record<'open' | 'resolved', number> = {
    open: 0,
    resolved: 1,
}

/**
 * The ledger's order for one page, applied BEFORE the slice so offsets are real.
 *
 * `direction` flips the primary key only. Every tie settles on `openedAt` descending
 * (or the severity rank, for an `openedAt` tie) and finally the resource key, so two
 * requests over the same rows cannot swap entries between pages.
 */
function sortGenerations(
    generations: readonly IncidentGeneration[],
    sortBy: NonNullable<IncidentFilter['sortBy']>,
    sortDirection: NonNullable<IncidentFilter['sortDirection']>
): IncidentGeneration[] {
    const sign = sortDirection === 'asc' ? 1 : -1
    const openedAtDesc = (a: IncidentGeneration, b: IncidentGeneration) =>
        b.openedAt.localeCompare(a.openedAt)
    const severityOf = (generation: IncidentGeneration) =>
        SEVERITY_RANK[incidentSeverityOf(generation.eventType)]
    return [...generations].sort((a, b) => {
        if (sortBy === 'severity') {
            return (
                sign * (severityOf(a) - severityOf(b)) ||
                openedAtDesc(a, b) ||
                a.resourceKey.localeCompare(b.resourceKey)
            )
        }
        if (sortBy === 'state') {
            return (
                sign * (STATE_RANK[a.state] - STATE_RANK[b.state]) ||
                openedAtDesc(a, b) ||
                a.resourceKey.localeCompare(b.resourceKey)
            )
        }
        return (
            sign * (Date.parse(a.openedAt) - Date.parse(b.openedAt)) ||
            severityOf(a) - severityOf(b) ||
            a.resourceKey.localeCompare(b.resourceKey)
        )
    })
}
const DETAIL_SOURCES = [
    'resource',
    'deployments',
    'audit',
    'rollbacks',
    'deliveries',
    'replicas',
    'postmortem',
] as const satisfies readonly InboxIncidentDetailSource[]

export type IncidentFilter = {
    readonly state?: 'open' | 'resolved'
    readonly severity?: 'blocking' | 'action'
    readonly serviceId?: string
    /**
     * The published page's scope: only incidents of these services. The inbox leaves it
     * undefined, so it reads the whole tenant; an empty list is a page with no service and
     * therefore no incident.
     */
    readonly serviceIds?: readonly string[]
    /**
     * `null` reads the whole ledger, which the incident report needs to see an outage
     * that opened before its period and is still open; the screens leave it undefined.
     */
    readonly since?: string | null
    /**
     * The order the server sorts the filtered set by before slicing the page. Omitted keeps
     * the ledger's own order (newest opened first), so existing callers are unchanged.
     */
    readonly sortBy?: 'openedAt' | 'severity' | 'state'
    readonly sortDirection?: 'asc' | 'desc'
    readonly limit: number
    readonly offset: number
}

type Reads = IncidentRepository | AttentionClientsPort | DatabasePort
type Writes = IncidentRepository | DatabasePort

export type IncidentServiceShape = {
    readonly list: (
        filter: IncidentFilter
    ) => Effect.Effect<InboxIncidentList, unknown, Reads>
    readonly head: (
        incidentId: string
    ) => Effect.Effect<
        { incidentId: string; resourceKey: string; title: string },
        unknown,
        IncidentRepository | DatabasePort
    >
    readonly get: (
        incidentId: string
    ) => Effect.Effect<
        InboxIncidentDetail,
        unknown,
        Reads | IncidentPostmortemRepository
    >
    readonly ack: (
        userId: string,
        incidentId: string
    ) => Effect.Effect<
        { acknowledgedAt: string; acknowledgedBy: string },
        unknown,
        Writes
    >
    readonly note: (
        userId: string,
        incidentId: string,
        body: string
    ) => Effect.Effect<
        { id: number; at: string; actorId: string },
        unknown,
        Writes
    >
    readonly close: (
        userId: string,
        incidentId: string,
        reason: string | undefined
    ) => Effect.Effect<{ state: 'resolved'; closedAt: string }, unknown, Writes>
    readonly verify: (
        incidentId: string
    ) => Effect.Effect<InboxIncidentVerification, unknown, Reads>
}

/** `service:<uuid>` and `deployment:<uuid>` both identify one service's outage. */
type ResolvedResource = {
    readonly serviceId: string | null
    readonly label: string
}

/** The note's body, or an empty string for a row that predates the schema. */
const asNoteBody = (entry: IncidentAuditEntryView): string => {
    const body = entry.detail.body
    return typeof body === 'string' ? body : ''
}

/** The close reason as stored, or null when it was omitted. */
const asCloseReason = (entry: IncidentAuditEntryView): string | null => {
    const reason = entry.detail.reason
    return typeof reason === 'string' && reason.trim() !== '' ? reason : null
}

/** The `metadata.healthProbe` the probe endpoint stored, or null when it never ran. */
const storedProbeOf = (
    metadata: Record<string, unknown>
): TimelineDeployment['healthProbe'] => {
    const raw: unknown = metadata.healthProbe
    if (raw === null || typeof raw !== 'object') return null
    const ok = 'ok' in raw ? raw.ok : undefined
    const checkedAt = 'checkedAt' in raw ? raw.checkedAt : undefined
    const statusCode = 'statusCode' in raw ? raw.statusCode : undefined
    if (typeof ok !== 'boolean' || typeof checkedAt !== 'string') return null
    return {
        ok,
        checkedAt,
        statusCode: typeof statusCode === 'number' ? statusCode : null,
    }
}

/** The runtime's deployment, as the timeline reads it, with the stored probe surfaced. */
const toTimelineDeployment = (deployment: Deployment): TimelineDeployment => ({
    id: deployment.id,
    status: deployment.status,
    environment: deployment.environment,
    createdAt: new Date(deployment.createdAt).toISOString(),
    errorMessage: deployment.errorMessage,
    healthCheckUrl: deployment.healthCheckUrl ?? null,
    healthProbe: storedProbeOf(deployment.metadata ?? {}),
})

/** The newest successful run in the window: the only recovery candidate. */
const closingDeployment = (
    deployments: readonly TimelineDeployment[]
): TimelineDeployment | null =>
    [...deployments]
        .filter((deployment) => deployment.status === 'success')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null

/**
 * The page shape the deployment router returns.
 *
 * The composed runtime router is at the compiler's serialization limit, so its
 * `.list` result is `any` at this call site. The cast at the boundary keeps the
 * unsafe value out of the rest of this service; the fields named here are the ones
 * the timeline reads.
 */
type DeploymentPage = { readonly data: readonly Deployment[] }

/**
 * Every run of a service, newest first.
 *
 * Module-level so both the incident window and the recovery check call the same
 * read without going through `this`: the deployment router's `.list` result is
 * `any` at the compiler's serialization limit, and the cast at this boundary is
 * the one place that unsafe value is handled.
 */
function listServiceDeployments(
    serviceId: string
): Effect.Effect<TimelineDeployment[], unknown, AttentionClientsPort> {
    return Effect.gen(function* () {
        const clients = yield* AttentionClientsPort
        const page = (yield* clients
            .effectFor('runtime', deploymentContract)
            .list({
                query: {
                    limit: WINDOW_DEPLOYMENT_LIMIT,
                    offset: 0,
                    filter: {
                        serviceId: { operator: 'eq', value: serviceId },
                    },
                },
            })) as DeploymentPage
        return page.data.map((deployment) => toTimelineDeployment(deployment))
    })
}

/**
 * The incident ledger and detail, composed on read.
 *
 * ── WHY THE JOIN IS HERE ────────────────────────────────────────────────────
 * The alert (notification campaign), the runs and rollbacks (runtime), the notes (audit) and
 * the recovery verdict (replicas plus a probe) live in four places and share one id only
 * conceptually. One ordered history assembled on the server is what keeps the screen and a
 * postmortem the same document.
 *
 * ── WHY READS DEGRADE PER SOURCE, AND NEVER DEFAULT ─────────────────────────
 * A dead runtime must not blank an incident that is about something already broken. Each leg
 * is folded under `optional`, and the payload NAMES the source that did not answer. A failed
 * leg is never turned into an empty list or a zero count: the old read did that for rollbacks
 * and replicas, which painted "0 of 0 replicas" for a runtime that simply was not asked.
 */
class IncidentServiceImpl implements IncidentServiceShape {
    /**
     * The incident's generation, or the 404 the caller deserves.
     *
     * Reads the WHOLE history of the key, not just the window: the fold needs the earlier rows
     * to know where this generation started.
     */
    private load(
        incidentId: string
    ): Effect.Effect<IncidentGeneration, unknown, Writes> {
        return Effect.gen({ self: this }, function* () {
            const parsed = parseIncidentId(incidentId)
            if (parsed === null) {
                return yield* new IncidentNotFoundError({ incidentId })
            }
            const repository = yield* IncidentRepository
            const rows = yield* repository.findRowsByResourceKey(
                parsed.resourceKey
            )
            const generation = findGeneration(rows, incidentId)
            if (generation === null) {
                return yield* new IncidentNotFoundError({ incidentId })
            }
            return generation
        })
    }

    /** The service behind the incident's key, when the key names one. */
    private resolveResource(
        generation: IncidentGeneration
    ): Effect.Effect<ResolvedResource, unknown, AttentionClientsPort> {
        return Effect.gen(function* () {
            const resource = parseResourceKey(generation.resourceKey)
            const short = resource.id?.slice(0, 8) ?? generation.resourceKey
            if (resource.type === 'service' && resource.id !== null) {
                return { serviceId: resource.id, label: short }
            }
            if (resource.type === 'deployment' && resource.id !== null) {
                const clients = yield* AttentionClientsPort
                const deployment = yield* clients
                    .effectFor('runtime', deploymentContract)
                    .findById({ params: { id: resource.id } })
                return {
                    serviceId: deployment?.serviceId ?? null,
                    label: short,
                }
            }
            return { serviceId: null, label: short }
        })
    }

    /** The runs of the incident window, newest first. */
    private listWindowDeployments(
        serviceId: string,
        since: string
    ): Effect.Effect<TimelineDeployment[], unknown, AttentionClientsPort> {
        return Effect.gen(function* () {
            const deployments = yield* listServiceDeployments(serviceId)
            return deployments.filter(
                (deployment) => deployment.createdAt >= since
            )
        })
    }

    /** Rollbacks touching the window's runs, deduped by id. One failed read fails the leg. */
    private listWindowRollbacks(
        deploymentIds: readonly string[]
    ): Effect.Effect<TimelineRollback[], unknown, AttentionClientsPort> {
        return Effect.gen(function* () {
            if (deploymentIds.length === 0) return []
            const clients = yield* AttentionClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const pages = yield* Effect.all(
                deploymentIds
                    .slice(0, ROLLBACK_READ_LIMIT)
                    .map((id) =>
                        deployments.getRollbackHistory({ params: { id } })
                    ),
                { concurrency: 4 }
            )
            const seen = new Set<string>()
            const rollbacks: TimelineRollback[] = []
            for (const page of pages) {
                for (const rollback of page.rollbacks) {
                    if (seen.has(rollback.id)) continue
                    seen.add(rollback.id)
                    rollbacks.push({
                        id: rollback.id,
                        fromDeploymentId: rollback.fromDeploymentId,
                        toDeploymentId: rollback.toDeploymentId,
                        status: rollback.status,
                        createdAt: rollback.createdAt,
                        startedAt: rollback.startedAt,
                        completedAt: rollback.completedAt,
                    })
                }
            }
            return rollbacks
        })
    }

    /** Running vs reported replicas of the service, from the container inventory. */
    private countReplicas(
        serviceId: string
    ): Effect.Effect<
        { running: number; total: number },
        unknown,
        AttentionClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* AttentionClientsPort
            const page = yield* clients
                // From the `/docker` root, not `dockerContainersContract` alone: a nested router carries only its own
                // `/containers` prefix, so the call would go to `GET /containers` instead of `/docker/containers`.
                .effectFor('runtime', dockerContract)
                .containers.list({
                    query: {
                        limit: 500,
                        offset: 0,
                        filter: {
                            managedServiceId: {
                                operator: 'eq' as const,
                                value: serviceId,
                            },
                        },
                    },
                })
            return {
                running: page.data.filter(
                    (container) => container.status === 'running'
                ).length,
                total: page.meta.total,
            }
        })
    }

    /** What the audit trail says about one incident id. */
    private auditFacts(
        audit: readonly IncidentAuditEntryView[] | null,
        incidentId: string
    ): {
        acknowledgedAt: string | null
        acknowledgedBy: string | null
        noteCount: number | null
    } {
        if (audit === null) {
            return {
                acknowledgedAt: null,
                acknowledgedBy: null,
                noteCount: null,
            }
        }
        const entries = audit.filter((entry) => entry.targetId === incidentId)
        const ack = entries.filter(
            (entry) => entry.action === INCIDENT_ACK_ACTION
        )
        return {
            acknowledgedAt: ack.at(-1)?.createdAt ?? null,
            acknowledgedBy: ack.at(-1)?.actorId ?? null,
            noteCount: entries.filter(
                (entry) => entry.action === INCIDENT_NOTE_ACTION
            ).length,
        }
    }

    list(filter: IncidentFilter): ReturnType<IncidentServiceShape['list']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* IncidentRepository
            const sections: Section[] = []
            const since =
                filter.since === undefined
                    ? new Date(Date.now() - DEFAULT_WINDOW_MS).toISOString()
                    : filter.since

            // The ledger itself: if this read fails the whole call fails (a read error, not a
            // partial one), because there is nothing honest to show without the rows.
            const ledger = yield* repository.listRows({
                since,
                ...(filter.serviceIds === undefined
                    ? {}
                    : { serviceIds: filter.serviceIds }),
            })
            let generations = groupIncidents(ledger.rows)

            if (filter.serviceId !== undefined) {
                // A `deployment:` key is this service's outage too: resolve the service's run
                // ids once and match both spellings, so the filter is honest.
                const serviceId = filter.serviceId
                const clients = yield* AttentionClientsPort
                const page = (yield* optional(
                    sections,
                    'deployments',
                    clients.effectFor('runtime', deploymentContract).list({
                        query: {
                            limit: WINDOW_DEPLOYMENT_LIMIT,
                            offset: 0,
                            filter: {
                                serviceId: {
                                    operator: 'eq' as const,
                                    value: serviceId,
                                },
                            },
                        },
                    })
                )) as DeploymentPage | null
                const keys = new Set<string>([`service:${serviceId}`])
                for (const deployment of page?.data ?? []) {
                    keys.add(`deployment:${deployment.id}`)
                }
                generations = generations.filter((generation) =>
                    keys.has(generation.resourceKey)
                )
            }

            const filtered = generations.filter((generation) => {
                if (
                    filter.state !== undefined &&
                    generation.state !== filter.state
                ) {
                    return false
                }
                if (filter.severity !== undefined) {
                    return (
                        incidentSeverityOf(generation.eventType) ===
                        filter.severity
                    )
                }
                return true
            })

            const sorted = sortGenerations(
                filtered,
                filter.sortBy ?? 'openedAt',
                filter.sortDirection ?? 'desc'
            )
            const page = sorted.slice(
                filter.offset,
                filter.offset + filter.limit
            )
            const ids = page.map((generation) =>
                incidentIdOf(generation.resourceKey, generation.openedAt)
            )
            const audit: IncidentAuditEntryView[] | null = yield* optional(
                sections,
                'audit',
                repository.listAuditEntries(ids)
            )

            const items: InboxIncident[] = page.map((generation, index) => {
                const resource = parseResourceKey(generation.resourceKey)
                return toIncident(generation, {
                    label: resource.id?.slice(0, 8) ?? generation.resourceKey,
                    serviceId: resource.type === 'service' ? resource.id : null,
                    ...this.auditFacts(audit, ids[index] ?? ''),
                })
            })

            return {
                items,
                meta: {
                    total: filtered.length,
                    limit: filter.limit,
                    offset: filter.offset,
                    hasMore: filter.offset + filter.limit < filtered.length,
                },
                truncated: ledger.truncated,
                notChecked: failedSources(sections, LIST_SOURCES),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    head(incidentId: string): ReturnType<IncidentServiceShape['head']> {
        return Effect.gen({ self: this }, function* () {
            const generation = yield* this.load(incidentId)
            const resource = parseResourceKey(generation.resourceKey)
            const incident = toIncident(generation, {
                label: resource.id?.slice(0, 8) ?? generation.resourceKey,
                serviceId: resource.type === 'service' ? resource.id : null,
                acknowledgedAt: null,
                acknowledgedBy: null,
                noteCount: null,
            })
            return {
                incidentId,
                resourceKey: generation.resourceKey,
                title: incident.title,
            }
        })
    }

    get(incidentId: string): ReturnType<IncidentServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const generation = yield* this.load(incidentId)
            const repository = yield* IncidentRepository
            const sections: Section[] = []

            const resource = yield* optional(
                sections,
                'resource',
                this.resolveResource(generation)
            )
            const serviceId = resource?.serviceId ?? null

            const [deployments, audit, deliveries] = yield* Effect.all([
                serviceId === null
                    ? Effect.succeed(null)
                    : optional(
                          sections,
                          'deployments',
                          this.listWindowDeployments(
                              serviceId,
                              generation.openedAt
                          )
                      ),
                optional(
                    sections,
                    'audit',
                    repository.listAuditEntries([incidentId])
                ),
                optional(
                    sections,
                    'deliveries',
                    repository.listDeliveries(
                        generation.rows.map((row) => row.id)
                    )
                ),
            ] as const)

            const postmortems = yield* IncidentPostmortemRepository
            const postmortem = yield* optional(
                sections,
                'postmortem',
                Effect.gen(function* () {
                    const row = yield* postmortems.findByIncidentId(incidentId)
                    if (row === null) return null
                    const actions = yield* postmortems.listActions(row.id)
                    return toPostmortemSummary(row, actions)
                })
            )

            const windowDeployments = deployments ?? []
            const [rollbacks, replicas] = yield* Effect.all([
                windowDeployments.length === 0
                    ? Effect.succeed(null)
                    : optional(
                          sections,
                          'rollbacks',
                          this.listWindowRollbacks(
                              windowDeployments.map(
                                  (deployment) => deployment.id
                              )
                          )
                      ),
                serviceId === null
                    ? Effect.succeed(null)
                    : optional(
                          sections,
                          'replicas',
                          this.countReplicas(serviceId)
                      ),
            ] as const)

            const notes = (audit ?? [])
                .filter(
                    (entry) =>
                        entry.targetId === incidentId &&
                        entry.action === INCIDENT_NOTE_ACTION
                )
                .map((entry) => ({
                    id: entry.id,
                    actorId: entry.actorId,
                    body: asNoteBody(entry),
                    createdAt: entry.createdAt,
                }))

            const closes: TimelineClose[] = (audit ?? [])
                .filter(
                    (entry) =>
                        entry.targetId === incidentId &&
                        entry.action === INCIDENT_CLOSE_ACTION
                )
                .map((entry) => ({
                    actorId: entry.actorId,
                    reason: asCloseReason(entry),
                    createdAt: entry.createdAt,
                }))

            const incident = toIncident(generation, {
                // The resource id is what the stores agree on; a service NAME would need a
                // project read, so the screen shows the id it can prove.
                label: resource?.label ?? generation.resourceKey,
                serviceId,
                ...this.auditFacts(audit, incidentId),
            })

            // The close block shows the LAST recorded probe, not a new one: a read must not
            // send traffic. Any run can carry one (the independent verify probes the newest
            // run that recorded a URL, which need not have succeeded).
            const probed = latestProbeOf(windowDeployments)
            const verification =
                probed?.healthProbe == null
                    ? null
                    : judgeVerification({
                          checkedAt: probed.healthProbe.checkedAt,
                          replicas,
                          url: {
                              url: null,
                              ok: probed.healthProbe.ok,
                              statusCode: probed.healthProbe.statusCode,
                              error: probed.healthProbe.ok
                                  ? null
                                  : 'The recorded probe did not answer 2xx.',
                              refused: false,
                          },
                      })

            return {
                incident,
                timeline: buildTimeline({
                    generation,
                    deployments: windowDeployments,
                    rollbacks: rollbacks ?? [],
                    notes,
                    closes,
                }),
                deliveries: deliveries ?? [],
                verification,
                postmortem: postmortem ?? null,
                notChecked: failedSources(sections, DETAIL_SOURCES),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    ack(
        userId: string,
        incidentId: string
    ): ReturnType<IncidentServiceShape['ack']> {
        return Effect.gen({ self: this }, function* () {
            const generation = yield* this.load(incidentId)
            if (generation.state === 'resolved') {
                return yield* new IncidentClosedError({ incidentId })
            }
            const repository = yield* IncidentRepository
            const acknowledgedAt = new Date().toISOString()
            yield* repository.recordAuditEntry({
                action: INCIDENT_ACK_ACTION,
                actorId: userId,
                targetId: incidentId,
                detail: { resourceKey: generation.resourceKey },
            })
            // The acknowledgement is the escalation stop signal. It is a second
            // write, not an inferred read: the worker may be in another process.
            yield* repository.acknowledgeEscalations(
                generation.resourceKey,
                userId,
                new Date(acknowledgedAt)
            )
            return { acknowledgedAt, acknowledgedBy: userId }
        })
    }

    note(
        userId: string,
        incidentId: string,
        body: string
    ): ReturnType<IncidentServiceShape['note']> {
        return Effect.gen({ self: this }, function* () {
            const generation = yield* this.load(incidentId)
            const repository = yield* IncidentRepository
            const at = new Date().toISOString()
            const id = yield* repository.recordAuditEntry({
                action: INCIDENT_NOTE_ACTION,
                actorId: userId,
                targetId: incidentId,
                detail: { body, resourceKey: generation.resourceKey },
            })
            return { id, at, actorId: userId }
        })
    }

    close(
        userId: string,
        incidentId: string,
        reason: string | undefined
    ): ReturnType<IncidentServiceShape['close']> {
        return Effect.gen({ self: this }, function* () {
            const generation = yield* this.load(incidentId)
            const repository = yield* IncidentRepository

            // Already closed: report the stored close time and write nothing. A second
            // "resolved" audit row would claim an action nobody took.
            if (generation.state === 'resolved') {
                return {
                    state: 'resolved' as const,
                    closedAt: generation.closedAt ?? new Date().toISOString(),
                }
            }

            yield* repository.resolveRows(generation.rows.map((row) => row.id))
            const closedAt = new Date().toISOString()
            // Closing is recovery: no escalation step may fire after this.
            yield* repository.resolveEscalations(
                generation.resourceKey,
                new Date(closedAt)
            )
            yield* repository.recordAuditEntry({
                action: INCIDENT_CLOSE_ACTION,
                actorId: userId,
                targetId: incidentId,
                detail: {
                    resourceKey: generation.resourceKey,
                    ...(reason === undefined ? {} : { reason }),
                },
            })
            return { state: 'resolved' as const, closedAt }
        })
    }

    verify(incidentId: string): ReturnType<IncidentServiceShape['verify']> {
        return Effect.gen({ self: this }, function* () {
            const generation = yield* this.load(incidentId)
            const sections: Section[] = []
            const nothing = (reason: string): InboxIncidentVerification => ({
                checkedAt: new Date().toISOString(),
                verified: false,
                replicas: null,
                url: null,
                reason,
            })

            const resource = yield* optional(
                sections,
                'resource',
                this.resolveResource(generation)
            )
            if (resource === null) {
                return nothing(
                    "The incident's service could not be read, so recovery is not verified."
                )
            }
            const serviceId = resource.serviceId
            if (serviceId === null) {
                return nothing(
                    'This incident is not tied to a service, so there is nothing to verify.'
                )
            }

            const deployments = yield* optional(
                sections,
                'deployments',
                listServiceDeployments(serviceId)
            )
            if (deployments === null) {
                return nothing(
                    'The service’s runs could not be read, so recovery is not verified.'
                )
            }
            // The fallback is the newest successful run after the incident opened (the
            // stored probe it may carry). The LIVE probe does not need one: any run that
            // recorded a health URL can be asked, even a failed one, so an incident with
            // no successful deploy is still verifiable.
            const closing = closingDeployment(
                deployments.filter(
                    (deployment) => deployment.createdAt >= generation.openedAt
                )
            )
            const target = probeTargetOf(deployments)
            const clients = yield* AttentionClientsPort

            const [replicas, probe] = yield* Effect.all([
                optional(sections, 'replicas', this.countReplicas(serviceId)),
                target === null
                    ? Effect.succeed(null)
                    : optional(
                          sections,
                          'probe',
                          clients
                              .effectFor('runtime', deploymentContract)
                              .probeHealth({ params: { id: target.id } })
                      ),
            ] as const)

            if (probe !== null) {
                return judgeVerification({
                    checkedAt: probe.checkedAt,
                    replicas,
                    url: {
                        url: probe.url,
                        ok: probe.ok,
                        statusCode: probe.statusCode,
                        error: probe.error,
                        refused: probe.refused,
                    },
                })
            }

            // The stored observation is older evidence, but it is still evidence; say it
            // is the stored one by using its own `checkedAt`.
            if (closing?.healthProbe != null) {
                return judgeVerification({
                    checkedAt: closing.healthProbe.checkedAt,
                    replicas,
                    url: {
                        url: null,
                        ok: closing.healthProbe.ok,
                        statusCode: closing.healthProbe.statusCode,
                        error: closing.healthProbe.ok
                            ? null
                            : 'The recorded probe did not answer 2xx.',
                        refused: false,
                    },
                })
            }

            return {
                checkedAt: new Date().toISOString(),
                verified: false,
                replicas,
                url: null,
                reason:
                    target === null
                        ? 'No deployment for this service recorded a health URL, so serving is not observed.'
                        : 'The health probe could not be run, so recovery is not verified.',
            }
        })
    }
}

export class IncidentService extends Context.Service<
    IncidentService,
    IncidentServiceShape
>()('bff/IncidentService') {
    static readonly live = IncidentServiceImpl
}
