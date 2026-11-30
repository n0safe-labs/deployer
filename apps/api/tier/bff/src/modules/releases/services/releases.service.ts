import { Context, Effect } from 'effect'

import type {
    ReleaseApprovals,
    ReleaseDecisionResult,
    ReleaseDetail,
    ReleaseList,
    ReleaseListQuery,
    ReleaseLogs,
    ReleaseLogsFile,
    ReleaseStarted,
    ReleaseCancelResult,
    ReleaseTriggerInput,
    ReleaseTriggerResult,
    ReleaseVerification,
} from '@deployer/bff-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'
import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'

import {
    optional,
    ScreenReadService,
    type Section,
} from '../../shared/services/screen-read.service'
import { resolveEach } from '../release-names'
import {
    failedSources,
    toDetailFields,
    toReleaseRow,
    type ReleaseNames,
} from '../release-mappers'
import {
    ReleaseNotFoundError,
    ReleaseServiceNotFoundError,
} from '../releases.errors'
import { ReleasesClientsPort } from '../releases.ports'

const iso = (value: string | Date): string => new Date(value).toISOString()

/** How many earlier successes a rollback may restore: the recent ones, not the whole history. */
const ROLLBACK_TARGETS = 5

/** The recent successes of a service+environment we look through for rollback targets. */
const TARGET_WINDOW = 100

const NO_NAMES: ReleaseNames = {
    serviceName: null,
    projectId: null,
    projectName: null,
}

/**
 * The Releases screens' reads and writes against the runtime.
 *
 * ── WHY THIS ONLY FORWARDS ──────────────────────────────────────────────────
 * Whether a release can be cancelled, retried, rolled back or approved is the runtime's rule
 * (state machine, project role, no self-approval). The BFF decides which controls to OFFER from
 * the status, which is only a courtesy; the runtime's refusal (409, 403) reaches the person
 * unchanged because nothing here catches it.
 *
 * ── WHY EVERY COMPOSED BLOCK IS OPTIONAL ────────────────────────────────────
 * A release page must still open when the approval read or the rollback history is down. The
 * block that failed is empty and named in `notChecked`; the release itself is the one read that
 * is allowed to fail the call, because without it there is nothing to show.
 */
class ReleasesServiceImpl {
    /** The ledger: one filtered, sorted page of releases with names resolved. */
    list(query: ReleaseListQuery) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const sections: Section[] = []
            const empty = (
                notChecked: ReleaseList['notChecked'],
                service: ReleaseList['service'] = null
            ): ReleaseList => ({
                items: [],
                total: 0,
                service,
                notChecked,
                generatedAt: new Date().toISOString(),
            })

            const text = query.q?.trim() ?? ''
            let nameMatches: string[] | null = null
            if (text !== '') {
                const matches = yield* optional(
                    sections,
                    'services',
                    reads.listServices({
                        limit: 100,
                        offset: 0,
                        filter: {
                            name: { operator: 'ilike' as const, value: text },
                        },
                    })
                )
                // A search that could not run is not "no results".
                if (matches === null) return empty(['services'])
                nameMatches = matches.data.map((service) => service.id)
                if (nameMatches.length === 0) return empty([])
            }

            let serviceFilter:
                | { operator: 'eq'; value: string }
                | { operator: 'in'; value: string[] }
                | null = null
            if (query.serviceId !== undefined) {
                if (nameMatches !== null && !nameMatches.includes(query.serviceId)) {
                    return empty([])
                }
                serviceFilter = { operator: 'eq', value: query.serviceId }
            } else if (nameMatches !== null) {
                serviceFilter = { operator: 'in', value: nameMatches }
            }

            const page = yield* optional(
                sections,
                'releases',
                reads.listDeployments({
                    limit: query.limit,
                    offset: query.offset,
                    sortBy: query.sortBy,
                    sortDirection: query.sortDirection,
                    filter: {
                        ...(serviceFilter === null
                            ? {}
                            : { serviceId: serviceFilter }),
                        ...(query.status === undefined
                            ? {}
                            : {
                                  status: {
                                      operator: 'eq' as const,
                                      value: query.status,
                                  },
                              }),
                        ...(query.environment === undefined
                            ? {}
                            : {
                                  environment: {
                                      operator: 'eq' as const,
                                      value: query.environment,
                                  },
                              }),
                    },
                })
            )
            if (page === null) return empty(['releases'])

            const runs = page.data
            const serviceIds = runs.map((run) => run.serviceId)
            if (query.serviceId !== undefined) serviceIds.push(query.serviceId)
            const services = yield* resolveEach(serviceIds, (id) =>
                reads.findService(id)
            )
            const projects = yield* resolveEach(
                [...services.records.values()].map(
                    (service) => service.projectId
                ),
                (id) => reads.findProject(id)
            )

            const nameOf = (serviceId: string): ReleaseNames => {
                const service = services.records.get(serviceId)
                if (service === undefined) return NO_NAMES
                return {
                    serviceName: service.name,
                    projectId: service.projectId,
                    projectName:
                        projects.records.get(service.projectId)?.name ?? null,
                }
            }

            const list: ReleaseList = {
                items: runs.map((run) => toReleaseRow(run, nameOf(run.serviceId))),
                total: page.meta.total,
                service:
                    query.serviceId === undefined
                        ? null
                        : {
                              id: query.serviceId,
                              name:
                                  services.records.get(query.serviceId)?.name ??
                                  null,
                          },
                notChecked: [
                    ...(services.complete ? [] : (['services'] as const)),
                    ...(projects.complete ? [] : (['projects'] as const)),
                ],
                generatedAt: new Date().toISOString(),
            }
            return list
        })
    }

    /** One release with its phases, approval, rollback options and history. */
    get(id: string, userId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)

            const run = yield* deployments.findById({ params: { id } })
            if (run === null) {
                return yield* new ReleaseNotFoundError({ releaseId: id })
            }

            const sections: Section[] = []
            const [service, approval, successes, history] = yield* Effect.all(
                [
                    optional(sections, 'services', reads.findService(run.serviceId)),
                    optional(
                        sections,
                        'approval',
                        deployments.getApproval({ params: { id } })
                    ),
                    optional(
                        sections,
                        'rollbackTargets',
                        deployments.list({
                            query: {
                                limit: TARGET_WINDOW,
                                offset: 0,
                                sortBy: 'createdAt',
                                sortDirection: 'desc',
                                filter: {
                                    serviceId: {
                                        operator: 'eq' as const,
                                        value: run.serviceId,
                                    },
                                    environment: {
                                        operator: 'eq' as const,
                                        value: run.environment,
                                    },
                                    status: {
                                        operator: 'eq' as const,
                                        value: 'success' as const,
                                    },
                                },
                            },
                        })
                    ),
                    optional(
                        sections,
                        'rollbacks',
                        deployments.getRollbackHistory({ params: { id } })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const project =
                service === null || service === undefined
                    ? null
                    : yield* optional(
                          sections,
                          'projects',
                          reads.findProject(service.projectId)
                      )

            // Approval people are named by their own reads; a failed one leaves the id unnamed.
            const people = yield* resolveEach(
                [approval?.requestedBy, approval?.decidedBy].filter(
                    (value): value is string =>
                        typeof value === 'string' && value !== ''
                ),
                (personId) => reads.findOperator(personId)
            )
            const personName = (personId: string | null): string | null =>
                personId === null
                    ? null
                    : (people.records.get(personId)?.name ?? null)

            const names: ReleaseNames = {
                serviceName: service?.name ?? null,
                projectId: service?.projectId ?? null,
                projectName: project?.name ?? null,
            }
            const runStart = Date.parse(run.createdAt)

            const detail: ReleaseDetail = {
                ...toReleaseRow(run, names),
                ...toDetailFields(run),
                approval:
                    approval === null || approval === undefined
                        ? null
                        : {
                              id: approval.id,
                              status: approval.status,
                              requestedBy: approval.requestedBy,
                              requestedByName:
                                  personName(approval.requestedBy) ??
                                  approval.requestedBySystem,
                              requestedByYou: approval.requestedBy === userId,
                              requiredRole: approval.requiredRole,
                              decidedBy: approval.decidedBy,
                              decidedByName: personName(approval.decidedBy),
                              decidedAt:
                                  approval.decidedAt === null
                                      ? null
                                      : iso(approval.decidedAt),
                              comment: approval.comment,
                              expiresAt: iso(approval.expiresAt),
                              createdAt: iso(approval.createdAt),
                          },
                rollbackTargets: (successes?.data ?? [])
                    .filter(
                        (candidate) =>
                            candidate.id !== run.id &&
                            Date.parse(candidate.createdAt) < runStart
                    )
                    .slice(0, ROLLBACK_TARGETS)
                    .map((candidate) => ({
                        id: candidate.id,
                        name:
                            candidate.containerName ??
                            `run ${candidate.id.slice(0, 8)}`,
                        commit: candidate.sourceConfig?.commitSha ?? null,
                        createdAt: iso(candidate.createdAt),
                    })),
                rollbacks: (history?.rollbacks ?? []).map((entry) => ({
                    id: entry.id,
                    fromReleaseId: entry.fromDeploymentId,
                    toReleaseId: entry.toDeploymentId,
                    status: entry.status,
                    reason: entry.reason,
                    errorMessage: entry.errorMessage,
                    createdAt: iso(entry.createdAt),
                    completedAt:
                        entry.completedAt === null
                            ? null
                            : iso(entry.completedAt),
                })),
                notChecked: failedSources(sections, [
                    'services',
                    'projects',
                    'approval',
                    'rollbackTargets',
                    'rollbacks',
                ] as const),
                generatedAt: new Date().toISOString(),
            }
            return detail
        })
    }

    /** The newest lines of a release's log, oldest first, optionally narrowed by level or phase. */
    logs(
        id: string,
        query: {
            level?: ReleaseLogLevel | undefined
            phase?: string | undefined
            limit: number
        }
    ) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const page = yield* deployments.getLogs({
                params: { id },
                query: {
                    limit: query.limit,
                    offset: 0,
                    tail: true,
                    includeRetrySummary: false,
                    ...(query.level === undefined ? {} : { level: query.level }),
                    ...(query.phase === undefined ? {} : { phase: query.phase }),
                },
            })
            const lines = page.logs
                .map((log) => ({
                    id: log.id,
                    at: iso(log.timestamp),
                    level: log.level,
                    phase: log.phase,
                    step: log.step,
                    text: log.message,
                }))
                .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
            const phases: string[] = []
            for (const line of lines) {
                if (line.phase !== null && !phases.includes(line.phase)) {
                    phases.push(line.phase)
                }
            }
            const result: ReleaseLogs = {
                lines,
                total: page.total,
                hasOlder: page.total > lines.length,
                phases,
                generatedAt: new Date().toISOString(),
            }
            return result
        })
    }

    /** The whole log as a file (the runtime bounds it and says when it cut it). */
    downloadLogs(id: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const file = yield* deployments.downloadLogs({
                params: { id },
                query: {},
            })
            const result: ReleaseLogsFile = {
                filename: file.filename,
                content: file.content,
                truncated: file.truncated,
            }
            return result
        })
    }

    /**
     * Start a release of one service from the source the service is saved with.
     *
     * The runtime resolves the repository, builder, runner and image from the saved service, so
     * `source` here only names a dynamic ref (a branch or a commit) and is sent only when the
     * person asked for one. Image services have no ref: the runtime uses the saved image. The
     * runtime's own gates (project role, production approval, environment not found, a service
     * with no deployable source) answer with a sentence written for the person and reach the
     * screen unchanged.
     */
    trigger(input: ReleaseTriggerInput) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)

            const service = yield* reads.findService(input.serviceId)
            if (service === null || service === undefined) {
                return yield* new ReleaseServiceNotFoundError({
                    serviceId: input.serviceId,
                })
            }

            const source = triggerSourceOf(
                service.providerId,
                service.providerConfig?.sourceUrl,
                input.branch,
                input.commitSha
            )
            // The runtime's trigger is a BODY-ONLY contract, so its input IS the body (no `{ body }` wrapper).
            const started = yield* deployments.trigger({
                serviceId: input.serviceId,
                // The runtime reads `environmentId` first; the name only matters when no id came.
                environment: 'production',
                ...(input.environmentId === undefined
                    ? {}
                    : { environmentId: input.environmentId }),
                ...(source === null ? {} : { source }),
            })
            const result: ReleaseTriggerResult = {
                releaseId: started.deploymentId,
                status: started.status,
                message: started.message,
            }
            return result
        })
    }

    cancel(id: string, reason: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const done = yield* deployments.cancel({
                params: { id },
                body: reason === undefined ? {} : { reason },
            })
            const result: ReleaseCancelResult = { id, message: done.message }
            return result
        })
    }

    retry(id: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const done = yield* deployments.retry({ params: { id } })
            const result: ReleaseStarted = {
                id: done.retryDeploymentId,
                message: done.message,
            }
            return result
        })
    }

    rollback(id: string, targetId: string, reason: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const done = yield* deployments.rollback({
                params: { id },
                body: {
                    targetDeploymentId: targetId,
                    ...(reason === undefined ? {} : { reason }),
                },
            })
            const result: ReleaseStarted = {
                id: done.rollbackDeploymentId,
                message: done.message,
            }
            return result
        })
    }

    promote(id: string, environmentId: string, note: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const done = yield* deployments.promote({
                params: { id },
                body: {
                    environmentId,
                    ...(note === undefined ? {} : { reason: note }),
                },
            })
            const result: ReleaseStarted = {
                id: done.deploymentId,
                message: done.message,
            }
            return result
        })
    }

    approve(id: string, comment: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const decided = yield* deployments.approve({
                params: { id },
                body: comment === undefined ? {} : { comment },
            })
            const result: ReleaseDecisionResult = {
                id,
                approvalStatus: decided.approval.status,
                releaseStatus: decided.deployment.status,
            }
            return result
        })
    }

    reject(id: string, reason: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const decided = yield* deployments.reject({
                params: { id },
                body: { reason },
            })
            const result: ReleaseDecisionResult = {
                id,
                approvalStatus: decided.approval.status,
                releaseStatus: decided.deployment.status,
            }
            return result
        })
    }

    probe(id: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const probe = yield* deployments.probeHealth({
                params: { id },
            })
            const result: ReleaseVerification = {
                url: probe.url,
                ok: probe.ok,
                statusCode: probe.statusCode,
                checkedAt: probe.checkedAt,
                error: probe.refused
                    ? 'The server would not probe this address.'
                    : probe.error,
            }
            return result
        })
    }

    /** Production releases parked until someone approves them. */
    approvals(userId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const sections: Section[] = []

            // The runtime tier refuses an UNSCOPED approvals query ("scoped to a project or a service"),
            // so the node-wide list is the union of one query per project. A project list that cannot be
            // read, or any one project's query failing, names `approvals` as not checked.
            const projectPage = yield* optional(
                sections,
                'approvals',
                reads.listProjects({ limit: 100, offset: 0 })
            )
            const projectIds = (projectPage?.data ?? []).map(
                (project) => project.id
            )
            const perProject = yield* Effect.forEach(
                projectIds,
                (projectId) =>
                    optional(
                        sections,
                        'approvals',
                        deployments.listPendingApprovals({
                            query: { projectId },
                        })
                    ),
                { concurrency: 4 }
            )
            const rows = perProject.flatMap((page) => page?.items ?? [])
            const services = yield* resolveEach(
                rows.map((row) => row.serviceId),
                (serviceId) => reads.findService(serviceId)
            )
            const people = yield* resolveEach(
                rows.flatMap((row) =>
                    row.requestedBy === null ? [] : [row.requestedBy]
                ),
                (personId) => reads.findOperator(personId)
            )

            const approvals: ReleaseApprovals = {
                items: rows.map((row) => ({
                    id: row.id,
                    releaseId: row.deploymentId,
                    serviceName: services.records.get(row.serviceId)?.name ?? null,
                    environment: row.environment,
                    requestedByName:
                        row.requestedBy === null
                            ? row.requestedBySystem
                            : (people.records.get(row.requestedBy)?.name ??
                              row.requestedBySystem),
                    requestedByYou: row.requestedBy === userId,
                    requiredRole: row.requiredRole,
                    createdAt: iso(row.createdAt),
                    expiresAt: iso(row.expiresAt),
                })),
                notChecked: [
                    ...failedSources(sections, ['approvals'] as const),
                    ...(services.complete ? [] : (['services'] as const)),
                    ...(people.complete ? [] : (['users'] as const)),
                ],
                generatedAt: new Date().toISOString(),
            }
            return approvals
        })
    }
}

/**
 * The dynamic ref a trigger names, or `null` when the person named none (or the service has no
 * repository to name one on). The runtime keeps only the ref from this object and overwrites
 * the repository with the saved one, but it honours a ref only when the source kind matches the
 * saved provider: `gitlab` for a GitLab service, `github` for GitHub and manual ones.
 */
function triggerSourceOf(
    providerId: string,
    repositoryUrl: string | undefined,
    branch: string | undefined,
    commitSha: string | undefined
): DeploymentTriggerSource | null {
    if (branch === undefined && commitSha === undefined) return null
    if (repositoryUrl === undefined || repositoryUrl.trim() === '') return null
    if (
        providerId !== 'github' &&
        providerId !== 'gitlab' &&
        providerId !== 'manual'
    ) {
        return null
    }
    return {
        sourceType: providerId === 'gitlab' ? 'gitlab' : 'github',
        repositoryUrl,
        ...(branch === undefined ? {} : { branch }),
        ...(commitSha === undefined ? {} : { commitSha }),
    }
}

type ReleaseLogLevel = 'debug' | 'info' | 'warn' | 'error'

export type ReleasesServiceShape = ReleasesServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class ReleasesService extends Context.Service<
    ReleasesService,
    ReleasesServiceShape
>()('bff/ReleasesService') {
    static readonly live = ReleasesServiceImpl
}
