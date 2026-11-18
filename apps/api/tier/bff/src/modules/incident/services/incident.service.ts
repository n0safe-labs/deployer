import { Context, Effect } from 'effect'

import type {
    Incident,
    IncidentAckOutput,
    IncidentCloseOutput,
    IncidentDetailView,
    IncidentListView,
    IncidentNoteOutput,
    IncidentVerification,
} from '@deployer/bff-contracts'
import type { Deployment } from '@deployer/contracts-entities'
import {
    deploymentContract,
    dockerContainersContract,
} from '@deployer/runtime-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { optional, type Section } from '../../shared/services/screen-read.service'
import { IncidentNotFoundError } from '../incident.errors'
import { IncidentClientsPort } from '../incident.ports'
import {
    buildTimeline,
    findGeneration,
    groupIncidents,
    incidentIdOf,
    incidentSeverityOf,
    judgeVerification,
    parseIncidentId,
    parseResourceKey,
    toIncident,
    type IncidentGeneration,
    type TimelineDeployment,
    type TimelineRollback,
} from '../incidents.read-model'
import {
    INCIDENT_ACK_ACTION,
    INCIDENT_CLOSE_ACTION,
    INCIDENT_NOTE_ACTION,
    IncidentRepository,
    type IncidentAuditEntryView,
} from '../repositories/incident.repository'

/** How far back `list` looks when the caller names no window. */
const DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

/** A strip reads one window; 100 runs is more history than a postmortem needs. */
const WINDOW_DEPLOYMENT_LIMIT = 100

/** Rollback history is one call per deployment, so the read stops at the interesting ones. */
const ROLLBACK_READ_LIMIT = 10

export type IncidentFilter = {
    readonly state?: 'open' | 'resolved'
    readonly severity?: 'blocking' | 'action'
    readonly serviceId?: string
    readonly since?: string
    readonly limit: number
    readonly offset: number
}

export type IncidentServiceShape = {
    readonly list: (
        filter: IncidentFilter
    ) => Effect.Effect<
        IncidentListView,
        unknown,
        IncidentRepository | IncidentClientsPort | DatabasePort
    >
    readonly get: (
        incidentId: string
    ) => Effect.Effect<
        IncidentDetailView,
        unknown,
        IncidentRepository | IncidentClientsPort | DatabasePort
    >
    readonly ack: (
        userId: string,
        incidentId: string
    ) => Effect.Effect<
        IncidentAckOutput,
        unknown,
        IncidentRepository | DatabasePort
    >
    readonly note: (
        userId: string,
        incidentId: string,
        body: string
    ) => Effect.Effect<
        IncidentNoteOutput,
        unknown,
        IncidentRepository | DatabasePort
    >
    readonly close: (
        userId: string,
        incidentId: string,
        reason: string | undefined
    ) => Effect.Effect<
        IncidentCloseOutput,
        unknown,
        IncidentRepository | DatabasePort
    >
    readonly verify: (
        incidentId: string
    ) => Effect.Effect<
        IncidentVerification,
        unknown,
        IncidentRepository | IncidentClientsPort | DatabasePort
    >
}

/** `service:<uuid>` and `deployment:<uuid>` both identify one service's outage. */
type ResolvedResource = {
    readonly serviceId: string | null
    readonly label: string
}

/**
 * The incident strip, composed on read.
 *
 * ── WHY THE JOIN IS HERE ────────────────────────────────────────────────────
 * The alert (notification campaign), the runs (runtime), the rollbacks (runtime), the
 * notes (audit) and the recovery verdict (replicas + egress probe) live in four places
 * and share one id only conceptually. `35 §1` asks for ONE ordered history; assembling
 * it in the browser is what produced half-timelines that disagree.
 *
 * ── WHY READS DEGRADE PER SOURCE ────────────────────────────────────────────
 * A dead runtime must not blank an incident that is, by definition, about something
 * already broken. Each leg is folded under `optional`, and the payload names the source
 * that did not answer instead of failing the whole strip.
 */
class IncidentServiceImpl implements IncidentServiceShape {
    /**
     * The incident's rows, or the 404 the caller deserves.
     *
     * Reads the WHOLE history of the key, not just the window: the generation fold needs
     * the earlier rows to know where this generation started.
     */
    private load(
        incidentId: string
    ): Effect.Effect<
        IncidentGeneration,
        unknown,
        IncidentRepository | DatabasePort
    > {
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
    ): Effect.Effect<ResolvedResource, unknown, IncidentClientsPort> {
        return Effect.gen(function* () {
            const resource = parseResourceKey(generation.resourceKey)
            const short = resource.id?.slice(0, 8) ?? generation.resourceKey
            if (resource.type === 'service' && resource.id !== null) {
                return { serviceId: resource.id, label: short }
            }
            if (resource.type === 'deployment' && resource.id !== null) {
                const clients = yield* IncidentClientsPort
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
        serviceId: string | null,
        since: string
    ): Effect.Effect<TimelineDeployment[], never, IncidentClientsPort> {
        return Effect.gen(function* () {
            if (serviceId === null) return []
            const clients = yield* IncidentClientsPort
            const page = yield* clients
                .effectFor('runtime', deploymentContract)
                .list({
                    query: {
                        limit: WINDOW_DEPLOYMENT_LIMIT,
                        offset: 0,
                        filter: {
                            serviceId: { operator: 'eq', value: serviceId },
                        },
                    },
                })
            return page.data
                .filter((deployment) => deployment.createdAt >= since)
                .map((deployment) => toTimelineDeployment(deployment))
        }).pipe(Effect.catch(() => Effect.succeed([])))
    }

    /** Rollbacks touching the window's runs, deduped by id. */
    private listWindowRollbacks(
        deploymentIds: readonly string[]
    ): Effect.Effect<TimelineRollback[], never, IncidentClientsPort> {
        return Effect.gen(function* () {
            if (deploymentIds.length === 0) return []
            const clients = yield* IncidentClientsPort
            const deployments = clients.effectFor(
                'runtime',
                deploymentContract
            )
            const pages = yield* Effect.all(
                deploymentIds.slice(0, ROLLBACK_READ_LIMIT).map((id) =>
                    deployments
                        .getRollbackHistory({ params: { id } })
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                ),
                { concurrency: 4 }
            )
            const seen = new Set<string>()
            const rollbacks: TimelineRollback[] = []
            for (const page of pages) {
                for (const rollback of page?.rollbacks ?? []) {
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
    ): Effect.Effect<{ running: number; total: number }, never, IncidentClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* IncidentClientsPort
            const page = yield* clients
                .effectFor('runtime', dockerContainersContract)
                .list({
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
        }).pipe(Effect.catch(() => Effect.succeed({ running: 0, total: 0 })))
    }

    /** The newest successful run recorded in the window — the only recovery candidate. */
    private closingDeployment(
        deployments: readonly TimelineDeployment[]
    ): TimelineDeployment | null {
        return (
            [...deployments]
                .filter((deployment) => deployment.status === 'success')
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ??
            null
        )
    }

    list(filter: IncidentFilter): ReturnType<IncidentServiceShape['list']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* IncidentRepository
            const sections: Section[] = []
            const since =
                filter.since ??
                new Date(Date.now() - DEFAULT_WINDOW_MS).toISOString()

            const rows = yield* repository.listRows({ since })
            let generations = groupIncidents(rows)

            if (filter.serviceId !== undefined) {
                // A `deployment:` key is this service's outage too: resolve the service's
                // run ids once and match both spellings, so the filter is honest.
                const serviceId = filter.serviceId
                const clients = yield* IncidentClientsPort
                const page = yield* optional(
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
                )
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

            const page = filtered.slice(
                filter.offset,
                filter.offset + filter.limit
            )
            const ids = page.map((generation) =>
                incidentIdOf(generation.resourceKey, generation.openedAt)
            )
            const audit = yield* optional(
                sections,
                'audit',
                repository.listAuditEntries(ids)
            )

            const items = page.map((generation, index) =>
                toIncident(
                    generation,
                    this.extras(generation, ids[index] ?? '', audit ?? [])
                )
            )

            return {
                items,
                meta: {
                    total: filtered.length,
                    limit: filter.limit,
                    offset: filter.offset,
                    hasMore: filter.offset + filter.limit < filtered.length,
                },
                sections,
                generatedAt: new Date().toISOString(),
            }
        })
    }

    /** The per-incident facts the audit trail carries. */
    private extras(
        generation: IncidentGeneration,
        incidentId: string,
        audit: readonly IncidentAuditEntryView[]
    ): {
        label: string
        serviceId: string | null
        projectId: string | null
        acknowledgedAt: string | null
        acknowledgedBy: string | null
        noteCount: number
    } {
        const entries = audit.filter((entry) => entry.targetId === incidentId)
        const ack = entries.filter(
            (entry) => entry.action === INCIDENT_ACK_ACTION
        )
        const resource = parseResourceKey(generation.resourceKey)
        return {
            label: resource.id?.slice(0, 8) ?? generation.resourceKey,
            serviceId:
                resource.type === 'service' ? resource.id : null,
            projectId: null,
            acknowledgedAt: ack.at(-1)?.createdAt ?? null,
            acknowledgedBy: ack.at(-1)?.actorId ?? null,
            noteCount: entries.filter(
                (entry) => entry.action === INCIDENT_NOTE_ACTION
            ).length,
        }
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

            const [deployments, audit] = yield* Effect.all(
                [
                    optional(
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
                ] as const
            )

            const windowDeployments = deployments ?? []
            const [rollbacks, deliveries] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'rollbacks',
                        this.listWindowRollbacks(
                            windowDeployments.map(
                                (deployment) => deployment.id
                            )
                        )
                    ),
                    optional(
                        sections,
                        'deliveries',
                        repository.listDeliveries(
                            generation.rows.map((row) => row.id)
                        )
                    ),
                ] as const
            )

            const entries = (audit ?? []).filter(
                (entry) => entry.targetId === incidentId
            )
            const ack = entries.filter(
                (entry) => entry.action === INCIDENT_ACK_ACTION
            )
            const notes = entries.filter(
                (entry) => entry.action === INCIDENT_NOTE_ACTION
            )
            const notesView = notes.map((entry) => ({
                id: entry.id,
                actorId: entry.actorId,
                body: asNoteBody(entry),
                createdAt: entry.createdAt,
            }))

            const incident: Incident = toIncident(generation, {
                // The resource id is what the stores agree on; a service NAME would need a
                // project read whose DTO does not type its own fields (`findById` answers an
                // untyped body), so the strip shows the id it can prove.
                label: resource?.label ?? generation.resourceKey,
                serviceId,
                projectId: null,
                acknowledgedAt: ack.at(-1)?.createdAt ?? null,
                acknowledgedBy: ack.at(-1)?.actorId ?? null,
                noteCount: notes.length,
            })

            // The strip's close block shows the LAST recorded probe, not a new one: a
            // read must not send traffic. A run with no probe yet is `null` (unknown),
            // never a verdict.
            const closing = this.closingDeployment(windowDeployments)
            const replicas = yield* this.countReplicasAsOptional(
                sections,
                serviceId
            )
            const verification =
                closing?.healthProbe == null
                    ? null
                    : judgeVerification({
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

            return {
                incident,
                timeline: buildTimeline({
                    generation,
                    serviceId,
                    deployments: windowDeployments,
                    rollbacks: rollbacks ?? [],
                    notes: notesView,
                }),
                deliveries: deliveries ?? [],
                verification,
                sections,
                generatedAt: new Date().toISOString(),
            }
        })
    }

    private countReplicasAsOptional(
        sections: Section[],
        serviceId: string | null
    ): Effect.Effect<
        { running: number; total: number },
        never,
        IncidentClientsPort
    > {
        return serviceId === null
            ? Effect.succeed({ running: 0, total: 0 })
            : optional(sections, 'replicas', this.countReplicas(serviceId)).pipe(
                  Effect.map(
                      (value) => value ?? { running: 0, total: 0 }
                  )
              )
    }

    ack(
        userId: string,
        incidentId: string
    ): ReturnType<IncidentServiceShape['ack']> {
        return Effect.gen({ self: this }, function* () {
            const generation = yield* this.load(incidentId)
            const repository = yield* IncidentRepository
            const acknowledgedAt = new Date().toISOString()
            yield* repository.recordAuditEntry({
                action: INCIDENT_ACK_ACTION,
                actorId: userId,
                targetId: incidentId,
                detail: { resourceKey: generation.resourceKey },
            })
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
                    closedAt:
                        generation.closedAt ?? new Date().toISOString(),
                }
            }

            yield* repository.resolveRows(
                generation.rows.map((row) => row.id)
            )
            const closedAt = new Date().toISOString()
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

            const resource = yield* optional(
                sections,
                'resource',
                this.resolveResource(generation)
            )
            const serviceId = resource?.serviceId ?? null
            if (serviceId === null) {
                return judgeVerification({
                    checkedAt: new Date().toISOString(),
                    replicas: { running: 0, total: 0 },
                    url: null,
                })
            }

            const deployments = yield* optional(
                sections,
                'deployments',
                this.listWindowDeployments(serviceId, generation.openedAt)
            )
            const closing = this.closingDeployment(deployments ?? [])
            const clients = yield* IncidentClientsPort

            const [replicas, probe] = yield* Effect.all(
                [
                    this.countReplicas(serviceId),
                    closing === null
                        ? Effect.succeed(null)
                        : optional(
                              sections,
                              'probe',
                              clients
                                  .effectFor('runtime', deploymentContract)
                                  .probeHealth({ params: { id: closing.id } })
                          ),
                ] as const
            )

            const checkedAt = new Date().toISOString()
            if (closing === null) {
                return {
                    checkedAt,
                    verified: false,
                    replicas,
                    url: null,
                    reason: 'No successful run is recorded in this window, so there is nothing serving to verify.',
                }
            }
            // `probeHealth` answers a missing URL as a result, so `null` here means the
            // probe CALL failed — never "there was nothing to probe".
            if (probe === null) {
                return {
                    checkedAt,
                    verified: false,
                    replicas,
                    url: null,
                    reason: 'The health probe could not be run; recovery is not verified.',
                }
            }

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
        })
    }
}

/** A note's body, or an empty string for a row that predates the schema. */
const asNoteBody = (entry: IncidentAuditEntryView): string => {
    const body = entry.detail.body
    return typeof body === 'string' ? body : ''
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

/** The DTO → the read model's view, with the stored probe surfaced. */
const toTimelineDeployment = (deployment: Deployment): TimelineDeployment => ({
    id: deployment.id,
    status: deployment.status,
    environment: deployment.environment,
    createdAt: deployment.createdAt,
    errorMessage: deployment.errorMessage,
    healthProbe: storedProbeOf(deployment.metadata ?? {}),
})

export class IncidentService extends Context.Service<
    IncidentService,
    IncidentServiceShape
>()('bff/IncidentService') {
    static readonly live = IncidentServiceImpl
}
