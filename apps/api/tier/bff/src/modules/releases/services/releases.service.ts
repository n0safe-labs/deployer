import { withEventMeta } from '@orpc/server'
import { Context, Effect, Result, Stream } from 'effect'

import type {
    ReleaseActionCentre,
    ReleaseApprovals,
    ReleaseCanary,
    ReleaseCanaryResult,
    ReleaseCommitMeta,
    ReleaseDecisionResult,
    ReleaseDetail,
    ReleaseDiagnosis,
    ReleaseList,
    ReleaseListQuery,
    ReleaseLogs,
    ReleaseLogsFile,
    ReleasePassport,
    ReleasePassportRefusal,
    ReleasePassportTimelineEntry,
    ReleaseRedeployPlan,
    ReleaseRedeployResult,
    ReleaseTimeline,
    ReleaseTimelineComparison,
    ReleaseQueueDeadLetterSource,
    ReleaseQueueDeadLetters,
    ReleaseQueueDeadLetterReason,
    ReleaseQueuePolicy,
    ReleaseQueuePolicyWriteInput,
    ReleaseQueueReplayResult,
    ReleasePolicyWriteInput,
    ReleaseQueueJobType,
    ReleaseQueueSnapshot,
    ReleaseQueueSource,
    ReleaseScaleApplyResult,
    ReleaseStarted,
    ReleaseCancelResult,
    ReleaseTriggerInput,
    ReleaseTriggerResult,
    ReleaseVerification,
} from '@deployer/bff-contracts'
import type {
    DeploymentDeadLetterJob,
    DeploymentQueueJob,
} from '@deployer/contracts-entities'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import { projectServiceContract } from '@deployer/project-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'
import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'
import {
    deploymentDepthRouter,
    type DeploymentRedeployCommit,
    type DeploymentTimeline,
} from '@deployer/runtime-contracts/modules/deployment/depth'
import { deploymentReleaseActionsRouter } from '@deployer/runtime-contracts/modules/deployment/passport'

import {
    optional,
    ScreenReadService,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { commitInfoOf } from '../commit-info'
import {
    buildReleaseActions,
    type ReleaseActionFacts,
} from '../release-action-centre'
import { compareReleases } from '../release-comparison/release-comparison'
import {
    diagnoseRelease,
    DIAGNOSIS_MAX_LOG_LINES,
} from '../release-diagnosis/release-diagnosis'
import {
    buildPhases,
    failedSources,
    isBlockedJob,
    readAutoRollback,
    readContainerLifecycle,
    readHealthGate,
    readSecurityScan,
    readVerification,
    toDetailFields,
    toQueueJob,
    toQueueProjects,
    toReleaseRow,
    type ReleaseNames,
} from '../release-mappers/release-mappers'
import { resolveEach } from '../release-names'
import {
    ReleasesClientsPort,
    runtimeScalePreviewRouter,
} from '../releases.clients.port'
import {
    ReleaseNotFoundError,
    ReleaseServiceNotFoundError,
} from '../releases.errors'

const iso = (value: string | Date): string => new Date(value).toISOString()

/** The runtime's canary window, shaped for the release page. */
function readCanary(run: {
    id: string
    status: string
    metadata: Record<string, unknown> | null
}): ReleaseCanary | null {
    const raw = run.metadata?.canary
    if (typeof raw !== 'object' || raw === null) return null
    const window = raw as Record<string, unknown>
    if (
        typeof window.oldContainerName !== 'string' ||
        typeof window.newContainerName !== 'string' ||
        typeof window.oldWeight !== 'number' ||
        typeof window.newWeight !== 'number' ||
        typeof window.until !== 'string'
    ) {
        return null
    }
    const active =
        run.status === 'deploying' &&
        window.state !== 'aborted' &&
        Date.parse(window.until) > Date.now()
    const state =
        window.state === 'promoted' || window.state === 'aborted'
            ? window.state
            : active
              ? ('ramping' as const)
              : ('promoted' as const)
    return {
        state,
        step: typeof window.step === 'number' ? window.step : 0,
        totalSteps:
            typeof window.totalSteps === 'number' ? window.totalSteps : 1,
        weight: window.newWeight,
        oldWeight: window.oldWeight,
        oldContainerName: window.oldContainerName,
        newContainerName: window.newContainerName,
        startedAt:
            typeof window.startedAt === 'string' ? window.startedAt : null,
        updatedAt:
            typeof window.updatedAt === 'string' ? window.updatedAt : null,
        until: window.until,
        canPromote: active && window.newWeight < 100,
        canAbort: active,
    }
}

/** How many earlier successes a rollback may restore: the recent ones, not the whole history. */
const ROLLBACK_TARGETS = 5

/** The recent successes of a service+environment we look through for rollback targets. */
const TARGET_WINDOW = 100

/**
 * How much of a deployment's history the runtime replays when a log stream opens.
 *
 * The runtime's contract bounds this at 500, which is the replay buffer as well as the
 * catch-up window: a reconnect resumes from the cursor inside it, not from the start.
 */
const LOG_STREAM_REPLAY_LIMIT = 500

/**
 * How many log ids this connection remembers for de-duplication.
 *
 * The replay and the live tail must never deliver one row twice; the bound keeps a
 * long-lived stream's memory flat even for a noisy deployment.
 */
const LOG_STREAM_SEEN_LIMIT = 5_000

const NO_NAMES: ReleaseNames = {
    serviceName: null,
    projectId: null,
    projectName: null,
}

const isForbidden = (error: unknown): boolean => {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as { code?: unknown; status?: unknown }
    return candidate.code === 'FORBIDDEN' || candidate.status === 403
}

/**
 * A runtime passport step's verdict as the timeline's tone.
 *
 * `null` and `info` both mean "recorded without a verdict"; only the runtime's own
 * `success`/`warning`/`error` become a tone. The screen never upgrades a missing
 * verdict to success.
 */
function passportTimelineTone(
    status: string | null
): ReleasePassportTimelineEntry['tone'] {
    return status === 'success'
        ? 'success'
        : status === 'warning'
          ? 'warning'
          : status === 'error'
            ? 'error'
            : 'info'
}

/**
 * The manifest's integrity word for the passport.
 *
 * A refusal code is the runtime's own reason and wins; a manifest that is present but
 * not verified fails closed as `tampered` rather than ever reading as verified.
 */
function passportIntegrity(
    verified: boolean,
    refusalCode: ReleasePassportRefusal['code'] | null
): 'verified' | 'missing' | 'tampered' | 'foreign' {
    if (refusalCode === 'manifest_missing') return 'missing'
    if (refusalCode === 'manifest_foreign') return 'foreign'
    if (refusalCode === 'manifest_tampered') return 'tampered'
    return verified ? 'verified' : 'tampered'
}

/** A one-line rendering of the seal's runner options; `null` when none were recorded. */
function runnerSummaryOf(options: unknown): string | null {
    if (options === null || options === undefined) return null
    if (typeof options === 'string') {
        return options.trim() === '' ? null : options
    }
    if (typeof options !== 'object' || Array.isArray(options)) {
        return JSON.stringify(options)
    }
    const entries = Object.entries(options as Record<string, unknown>)
    if (entries.length === 0) return null
    return entries
        .map(([key, value]) => {
            const serialized: string | undefined = JSON.stringify(value)
            const text =
                typeof value === 'string'
                    ? value
                    : typeof value === 'number' || typeof value === 'boolean'
                      ? String(value)
                      : serialized
            return `${key}=${text}`
        })
        .join(', ')
}

/** The timeline in order, with the seal's own event included when the steps omit it. */
function passportTimelineOf(
    manifest: {
        readonly sealedAt: string | null
        readonly integrityHash: string | null
        readonly verified: boolean
    } | null,
    steps: readonly {
        readonly at: string
        readonly kind: string
        readonly title: string
        readonly detail: string | null | undefined
        readonly status: string | null | undefined
    }[]
): ReleasePassportTimelineEntry[] {
    const entries: ReleasePassportTimelineEntry[] = steps.map((step) => ({
        at: step.at,
        kind: step.kind,
        title: step.title,
        detail: step.detail ?? null,
        tone: passportTimelineTone(step.status ?? null),
    }))
    if (
        manifest?.sealedAt != null &&
        !steps.some((step) => step.kind === 'manifest')
    ) {
        entries.unshift({
            at: manifest.sealedAt,
            kind: 'manifest',
            title: manifest.verified
                ? 'Manifest sealed and verified'
                : 'Manifest sealed, not verified',
            detail: manifest.integrityHash,
            tone: manifest.verified ? 'success' : 'error',
        })
    }
    return entries.sort((left, right) => {
        const leftAt = Date.parse(left.at)
        const rightAt = Date.parse(right.at)
        if (Number.isNaN(leftAt) || Number.isNaN(rightAt)) return 0
        return leftAt - rightAt
    })
}

/** The runtime's depth timeline, screen-shaped: `deploymentId` becomes `releaseId`. */
function toReleaseTimeline(timeline: DeploymentTimeline): ReleaseTimeline {
    return {
        releaseId: timeline.deploymentId,
        serviceId: timeline.serviceId,
        environment: timeline.environment,
        environmentId: timeline.environmentId,
        status: timeline.status,
        commit: timeline.commit,
        createdAt: timeline.createdAt,
        completedAt: timeline.completedAt,
        wallClockMs: timeline.wallClockMs,
        stages: timeline.stages,
        recordedStages: timeline.recordedStages,
        unrecordedStages: timeline.unrecordedStages,
        generatedAt: timeline.generatedAt,
    }
}

/** The runtime's redeploy commit, screen-shaped: its `authorReason` becomes `reason`. */
function toReleaseCommitMeta(
    commit: DeploymentRedeployCommit | null
): ReleaseCommitMeta | null {
    if (commit === null) return null
    return {
        sha: commit.sha,
        url: commit.url,
        authorName: commit.authorName,
        authorKnown: commit.authorKnown,
        reason: commit.authorReason,
    }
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

/** The runtime's log row as the screen reads it. */
type ReleaseLogLine = ReleaseLogs['lines'][number]

/**
 * The error a runtime log row carries in `metadata`.
 *
 * The queue-exhausted line is deliberately generic ("Deployment execution failed"); the
 * actual builder/runner error is in `metadata.errorMessage` (or `error`/`reason`). The
 * diagnosis reads it as part of the same bounded line, never the whole metadata object.
 */
function diagnosisLogDetail(
    metadata: Record<string, unknown> | null
): string | null {
    const value =
        metadata?.errorMessage ?? metadata?.error ?? metadata?.reason ?? null
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function toLogLine(log: {
    id: string
    timestamp: string | Date
    level: ReleaseLogLevel
    phase: string | null
    step: string | null
    message: string
}): ReleaseLogLine {
    return {
        id: log.id,
        at: iso(log.timestamp),
        level: log.level,
        phase: log.phase,
        step: log.step,
        text: log.message,
    }
}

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
                if (
                    nameMatches !== null &&
                    !nameMatches.includes(query.serviceId)
                ) {
                    return empty([])
                }
                serviceFilter = { operator: 'eq', value: query.serviceId }
            } else if (nameMatches !== null) {
                serviceFilter = { operator: 'in', value: nameMatches }
            }

            const statuses =
                query.statuses ??
                (query.status === undefined ? [] : [query.status])
            const onlyStatus = statuses.length === 1 ? statuses[0] : undefined

            const sharedFilter = {
                ...(serviceFilter === null ? {} : { serviceId: serviceFilter }),
                ...(query.projectId === undefined
                    ? {}
                    : {
                          projectId: {
                              operator: 'eq' as const,
                              value: query.projectId,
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
            }

            let runs: Parameters<typeof toReleaseRow>[0][]
            let total: number
            if (statuses.length > 1) {
                // The runtime's list filter is single-value; a multi-state window is
                // several reads joined here, then sorted and paged as one answer.
                const pages = yield* Effect.all(
                    statuses.map((status) =>
                        optional(
                            sections,
                            'releases',
                            reads.listDeployments({
                                // The runtime caps a page at 100; asking for more
                                // would be rejected before the join could slice it.
                                limit: Math.min(
                                    query.offset + query.limit,
                                    100
                                ),
                                offset: 0,
                                sortBy: query.sortBy,
                                sortDirection: query.sortDirection,
                                filter: {
                                    ...sharedFilter,
                                    status: {
                                        operator: 'eq' as const,
                                        value: status,
                                    },
                                },
                            })
                        )
                    ),
                    { concurrency: 'unbounded' }
                )
                if (pages.some((page) => page === null)) {
                    return empty(['releases'])
                }
                const answered = pages.filter(
                    (page): page is NonNullable<typeof page> => page !== null
                )
                const merged = answered
                    .flatMap((page) => page.data)
                    .sort((left, right) => {
                        const order =
                            query.sortBy === 'status'
                                ? left.status.localeCompare(right.status)
                                : new Date(left.createdAt).getTime() -
                                  new Date(right.createdAt).getTime()
                        const normalized = Math.sign(order)
                        return query.sortDirection === 'asc'
                            ? normalized
                            : -normalized
                    })
                runs = merged.slice(query.offset, query.offset + query.limit)
                total = answered.reduce((sum, page) => sum + page.meta.total, 0)
            } else {
                const page = yield* optional(
                    sections,
                    'releases',
                    reads.listDeployments({
                        limit: query.limit,
                        offset: query.offset,
                        sortBy: query.sortBy,
                        sortDirection: query.sortDirection,
                        filter: {
                            ...sharedFilter,
                            ...(onlyStatus === undefined
                                ? {}
                                : {
                                      status: {
                                          operator: 'eq' as const,
                                          value: onlyStatus,
                                      },
                                  }),
                        },
                    })
                )
                if (page === null) return empty(['releases'])
                runs = page.data
                total = page.meta.total
            }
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
                items: runs.map((run) =>
                    toReleaseRow(run, nameOf(run.serviceId))
                ),
                total,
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
                    optional(
                        sections,
                        'services',
                        reads.findService(run.serviceId)
                    ),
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
                service === null
                    ? null
                    : yield* optional(
                          sections,
                          'projects',
                          reads.findProject(service.projectId)
                      )

            // Approval people are named by their own reads; a failed one leaves the id unnamed.
            // Every vote names its decider too, so the panel can show who answered and how.
            const people = yield* resolveEach(
                [
                    approval?.requestedBy,
                    approval?.decidedBy,
                    ...(approval?.votes ?? []).map((vote) => vote.userId),
                ].filter(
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
            const previousSuccess =
                (successes?.data ?? []).find(
                    (candidate) =>
                        candidate.id !== run.id &&
                        Date.parse(candidate.createdAt) < runStart
                ) ?? null

            const detail: ReleaseDetail = {
                ...toReleaseRow(run, names),
                ...toDetailFields(run),
                commitMeta: commitInfoOf({
                    source: run.sourceType,
                    repositoryUrl: run.sourceConfig?.repositoryUrl ?? null,
                    commit: run.sourceConfig?.commitSha ?? null,
                }),
                approval:
                    approval === null
                        ? null
                        : {
                              id: approval.id,
                              status: approval.status,
                              requestedBy: approval.requestedBy,
                              requestedByName:
                                  personName(approval.requestedBy) ??
                                  approval.requestedBySystem,
                              requestedByYou: approval.requestedBy === userId,
                              canApprove: approval.canApprove === true,
                              requiredRole: approval.requiredRole,
                              requiredApprovals: approval.requiredApprovals,
                              approvals: approval.approvals,
                              rejected: approval.rejected,
                              // Caller-specific, so it is the runtime's answer, never re-derived.
                              canBreakGlass:
                                  approval.breakGlassAllowed === true,
                              votes: approval.votes.map((vote) => ({
                                  userId: vote.userId,
                                  name: personName(vote.userId),
                                  decision: vote.decision,
                                  comment: vote.comment,
                                  decidedAt: iso(vote.decidedAt),
                              })),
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
                canary: readCanary(run),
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
                comparison: compareReleases(run, previousSuccess),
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
                    ...(query.level === undefined
                        ? {}
                        : { level: query.level }),
                    ...(query.phase === undefined
                        ? {}
                        : { phase: query.phase }),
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

    /**
     * FEAT-097: explain a failed release from its own error, recent logs and metadata.
     *
     * Read-only and deterministic. It reads the release and its log the same way the
     * detail and log screens do, so the runtime's read rule decides who may see it,
     * and it never retries, rolls back or writes anything. The rules are in
     * `release-diagnosis.ts`; this method only gathers their bounded input.
     */
    diagnose(id: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)

            const run = yield* deployments.findById({ params: { id } })
            if (run === null) {
                return yield* new ReleaseNotFoundError({ releaseId: id })
            }

            // The newest window, not the first page: a failure is at the end of its log.
            const page = yield* deployments.getLogs({
                params: { id },
                query: {
                    limit: DIAGNOSIS_MAX_LOG_LINES,
                    offset: 0,
                    tail: true,
                    includeRetrySummary: false,
                },
            })

            const diagnosis = diagnoseRelease({
                releaseId: run.id,
                status: run.status,
                errorMessage: run.errorMessage,
                phases: buildPhases(run),
                metadata: {
                    healthGate: readHealthGate(run.metadata),
                    autoRollback: readAutoRollback(run.metadata),
                    containerLifecycle: readContainerLifecycle(run.metadata),
                    securityScan: readSecurityScan(run.metadata),
                    verification: readVerification(run.metadata),
                },
                logs: page.logs.map((log) => ({
                    text: log.message,
                    level: log.level,
                    phase: log.phase,
                    step: log.step,
                    stage: log.stage,
                    at: iso(log.timestamp),
                    detail: diagnosisLogDetail(log.metadata),
                })),
                logsTruncated: page.total > page.logs.length,
            })

            const result: ReleaseDiagnosis = {
                ...diagnosis,
                generatedAt: new Date().toISOString(),
            }
            return result
        })
    }

    /**
     * The live tail of one release's log, as the SSE stream the release page keeps open.
     *
     * The runtime serves the deployment's progress as an observable: the replay window
     * (status/phase plus the newest log rows) followed by the live bus. This forwarder
     * subscribes to that stream and emits the `logAppended` events as screen lines. There
     * is no interval read and no second source: the runtime's event bus is what makes a
     * line appear, so a build that writes nothing sends nothing.
     *
     * Each line carries its log row id as the SSE event id. `Last-Event-ID` (oRPC hands it
     * to the handler) and `afterId` both resume after that row; the replay is bounded by
     * the runtime contract, so a long disconnect resumes inside the newest window and a
     * row is never sent twice on one connection.
     */
    logStream(
        id: string,
        query: {
            level?: ReleaseLogLevel | undefined
            phase?: string | undefined
            afterId?: string | undefined
        },
        cursors: { lastEventId: string | null }
    ) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const events = yield* deployments.stream({
                params: { id },
                query: {
                    replay: true,
                    replayLimit: LOG_STREAM_REPLAY_LIMIT,
                },
            })

            const cursor = cursors.lastEventId ?? query.afterId ?? null
            // A cursor filters the replayed window only; the live tail is always fresh.
            let resumed = cursor === null
            const seen = new Set<string>()
            const order: string[] = []

            const remember = (lineId: string): boolean => {
                if (seen.has(lineId)) return false
                seen.add(lineId)
                order.push(lineId)
                if (order.length > LOG_STREAM_SEEN_LIMIT) {
                    const oldest = order.shift()
                    if (oldest !== undefined) seen.delete(oldest)
                }
                return true
            }

            return Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(events),
                (error) => error
            ).pipe(
                Stream.filterMap((event) => {
                    if (event.type !== 'logAppended') {
                        return Result.fail(undefined)
                    }

                    const line = toLogLine(event.log)

                    if (event.replayed === true) {
                        // Replay is a snapshot: wait for the row the client last saw,
                        // then emit everything after it. A row outside the window means
                        // the window moved on; the live tail continues from here.
                        if (!resumed) {
                            if (line.id === cursor) resumed = true
                            return Result.fail(undefined)
                        }
                    } else {
                        resumed = true
                    }

                    if (
                        query.level !== undefined &&
                        line.level !== query.level
                    ) {
                        return Result.fail(undefined)
                    }
                    if (
                        query.phase !== undefined &&
                        line.phase !== query.phase
                    ) {
                        return Result.fail(undefined)
                    }
                    if (!remember(line.id)) {
                        return Result.fail(undefined)
                    }

                    return Result.succeed(withEventMeta(line, { id: line.id }))
                })
            )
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
            if (service === null) {
                return yield* new ReleaseServiceNotFoundError({
                    serviceId: input.serviceId,
                })
            }

            const source = triggerSourceOf(
                service.providerId,
                service.providerConfig?.sourceUrl,
                input.tag ?? input.branch,
                input.commitSha
            )
            // The runtime's trigger is a BODY-ONLY contract, so its input IS the body (no `{ body }` wrapper).
            // The caller names the environment by id; the contract requires it, so nothing is assumed here.
            const started = yield* deployments.trigger({
                serviceId: input.serviceId,
                environmentId: input.environmentId,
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

    /**
     * Resolve a release without starting it. The runtime is the resolver; the
     * BFF only forwards the chosen service/environment/ref and shapes nothing.
     */
    dryRun(input: {
        serviceId: string
        environmentId?: string
        branch?: string
        commitSha?: string
        tag?: string
    }) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const resolved = yield* deployments.dryRun({
                serviceId: input.serviceId,
                ...(input.environmentId === undefined
                    ? {}
                    : { environmentId: input.environmentId }),
                ...(input.branch === undefined ? {} : { branch: input.branch }),
                ...(input.commitSha === undefined
                    ? {}
                    : { commitSha: input.commitSha }),
                ...(input.tag === undefined ? {} : { tag: input.tag }),
            })
            return resolved
        })
    }

    canary(
        id: string,
        action: 'promote' | 'abort',
        reason: string | undefined
    ) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const done =
                action === 'promote'
                    ? yield* deployments.canaryPromote({
                          params: { id },
                          body: reason === undefined ? {} : { reason },
                      })
                    : yield* deployments.canaryAbort({
                          params: { id },
                          body: reason === undefined ? {} : { reason },
                      })
            const result: ReleaseCanaryResult = {
                id,
                action,
                canary: {
                    state: done.state.state,
                    step: done.state.step,
                    totalSteps: done.state.totalSteps,
                    weight: done.state.weight,
                    oldWeight: done.state.oldWeight,
                    oldContainerName: done.state.oldContainerName,
                    newContainerName: done.state.newContainerName,
                    startedAt: done.state.startedAt,
                    updatedAt: done.state.updatedAt,
                    until: done.state.until,
                    canPromote: done.state.canPromote,
                    canAbort: done.state.canAbort,
                },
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

    /**
     * D01 Feature 3 — what cancel, retry and rollback would do on this
     * release, or why each is not offered.
     *
     * Read-only: the judgement (`release-action-centre.ts`) is computed from
     * the detail this service already reads — status, approval, rollback
     * targets, each named in `notChecked` when its block failed — plus the
     * passport's sealed-manifest integrity, read here from the same runtime
     * passport the passport screen uses. A passport read that fails leaves
     * the integrity `null` (unread), and the judgement refuses the actions
     * that depend on it rather than guess. The actions themselves stay on
     * `cancel`/`retry`/`rollback` above; the runtime still decides on the
     * write.
     */
    actionCentre(id: string, userId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor(
                'runtime',
                deploymentReleaseActionsRouter
            )

            const detail = yield* this.get(id, userId)
            const passport = yield* actions
                .getPassport({ params: { id } })
                .pipe(Effect.catch(() => Effect.succeed(null)))

            const refusal = passport?.manifestRefusal ?? null
            const facts: ReleaseActionFacts = {
                status: detail.status,
                approvalStatus: detail.approval?.status ?? null,
                approvalUnread: detail.notChecked.includes('approval'),
                rollbackTargets: detail.rollbackTargets,
                rollbackUnread: detail.notChecked.includes('rollbackTargets'),
                manifestIntegrity:
                    passport === null
                        ? null
                        : passport.manifest === null
                          ? passportIntegrity(false, refusal?.code ?? null)
                          : passportIntegrity(
                                passport.manifest.verified,
                                refusal?.code ?? null
                            ),
                manifestRefusalReason: refusal?.reason ?? null,
            }

            const centre: ReleaseActionCentre = {
                releaseId: detail.id,
                serviceId: detail.serviceId,
                status: detail.status,
                ...buildReleaseActions(facts),
                generatedAt: new Date().toISOString(),
            }
            return centre
        })
    }

    /**
     * D01 Feature 2 — what scaling this service to `replicas` would do.
     *
     * Forwarded to the runtime's scale preview, bound through its own
     * one-procedure router until the aggregate deployment contract carries
     * it (`releases.clients.port.ts`). The BFF computes no guardrail itself: the
     * runtime gathers the facts and judges them with the same evaluator the
     * apply path uses, proves read access, and writes nothing.
     */
    scalePreview(serviceId: string, replicas: number) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const preview = clients.effectFor(
                'runtime',
                runtimeScalePreviewRouter
            )
            return yield* preview.scalePreview({
                params: { serviceId },
                body: { replicas },
            })
        })
    }

    /**
     * D01 Feature 2 — scale this service to `replicas`.
     *
     * Forwarded to the runtime's existing scale procedure, which proves
     * write access, re-judges every guardrail and throws the same typed
     * refusal the preview returned. `auditRecorded` (whether the manual
     * scale was recorded on the deployment row after the engine write) is
     * the runtime's to report; until its contract carries the field, the
     * honest answer here is `null` — not reported, never a guessed `false`
     * or `true`.
     */
    scaleApply(serviceId: string, replicas: number) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const done = yield* deployments.scale({
                params: { serviceId },
                body: { replicas },
            })
            const auditRecorded =
                'auditRecorded' in done &&
                typeof done.auditRecorded === 'boolean'
                    ? done.auditRecorded
                    : null
            const result: ReleaseScaleApplyResult = {
                serviceId: done.serviceId,
                serviceName: done.serviceName,
                replicas: done.replicas,
                runningReplicas: done.runningReplicas,
                message: done.message,
                auditRecorded,
            }
            return result
        })
    }

    /**
     * Queue this release again from its sealed manifest. Nothing is rebuilt.
     *
     * The procedure lives on its own runtime router (the deployment aggregate is at the
     * compiler's declaration limit), so the client is bound to that router directly.
     */
    replay(id: string, reason: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor(
                'runtime',
                deploymentReleaseActionsRouter
            )
            const done = yield* actions.replay({
                params: { id },
                body: reason === undefined ? {} : { reason },
            })
            const result: ReleaseStarted = {
                id: done.deploymentId,
                message: done.message,
            }
            return result
        })
    }

    /** Restore one named sealed manifest. The runtime decides whether it may be restored. */
    rollbackFromManifest(
        id: string,
        manifestId: string,
        reason: string | undefined
    ) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor(
                'runtime',
                deploymentReleaseActionsRouter
            )
            const done = yield* actions.rollbackFromManifest({
                params: { id },
                body: {
                    manifestId,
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

    /**
     * The deployment passport: the sealed manifest the runtime holds, composed with the
     * detail blocks the release page already reads.
     *
     * Read-only. The runtime owns the seal and its refusal; comparison, approval and the
     * security scan are reused from `get` unchanged, so the passport can never disagree
     * with the release page. A refused manifest is `null` AND named in `degraded`, never
     * a fabricated success.
     */
    getPassport(id: string, userId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor(
                'runtime',
                deploymentReleaseActionsRouter
            )
            const [passport, detail] = yield* Effect.all(
                [
                    actions.getPassport({ params: { id } }),
                    this.get(id, userId),
                ] as const,
                { concurrency: 2 }
            )

            const manifest = passport.manifest
            const refusal: ReleasePassportRefusal | null =
                passport.manifestRefusal === null
                    ? null
                    : {
                          code: passport.manifestRefusal.code,
                          reason: passport.manifestRefusal.reason,
                      }

            const actorUserId = manifest?.actor.userId ?? null
            // A name that could not be read is unnamed, not a failed section: the seal
            // itself answered, and identity is only decoration on it. The read still gets
            // the screen's own budget so a slow identity service cannot hold the passport.
            const actorName =
                actorUserId === null
                    ? null
                    : ((yield* optional(
                          [],
                          actorUserId,
                          reads.findOperator(actorUserId)
                      ))?.name ?? null)

            const result: ReleasePassport = {
                releaseId: detail.id,
                serviceId: detail.serviceId,
                environment: detail.environment,
                status: detail.status,
                manifest:
                    manifest === null
                        ? null
                        : {
                              id: manifest.id,
                              integrity: passportIntegrity(
                                  manifest.verified,
                                  refusal?.code ?? null
                              ),
                              integrityHash: manifest.integrityHash,
                              sealedAt: manifest.sealedAt,
                              imageRef: manifest.imageRef,
                              imageDigest: manifest.imageDigest,
                              sourceType: manifest.sourceType,
                              sourceRef: manifest.sourceRef,
                              configHash: manifest.configHash,
                              planHash: manifest.planHash,
                              scanVerdict: manifest.scanVerdict,
                              actorName,
                              systemActor: manifest.actor.systemActor,
                              runnerSummary: runnerSummaryOf(
                                  manifest.runnerOptions
                              ),
                          },
                refusal,
                plan:
                    passport.plan === null
                        ? null
                        : {
                              planHash: passport.plan.planHash,
                              builder: passport.plan.builder,
                              runner: passport.plan.runner,
                          },
                approval: detail.approval,
                scan: detail.securityScan,
                attempts: passport.attempts.map((attempt) => ({
                    attempt: attempt.attempt,
                    status: attempt.status,
                    workerId: attempt.workerId,
                    startedAt: attempt.startedAt,
                    completedAt: attempt.completedAt,
                    error: attempt.error,
                })),
                timeline: passportTimelineOf(manifest, passport.steps),
                comparison: detail.comparison,
                replayOfReleaseId: passport.replayOfDeploymentId,
                degraded: [
                    ...new Set([
                        ...detail.notChecked,
                        ...(refusal === null ? [] : ['manifest']),
                    ]),
                ],
                generatedAt: iso(passport.generatedAt),
            }
            return result
        })
    }

    /**
     * E04 — the node-step timeline of one release.
     *
     * Forwarded to the runtime's depth router unchanged except for the id's name:
     * what the runtime rows prove is recorded, what they do not is `not_recorded`
     * with the reason named, never interpolated.
     */
    timeline(id: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor('runtime', deploymentDepthRouter)
            const timeline = yield* actions.timeline({ params: { id } })
            return toReleaseTimeline(timeline)
        })
    }

    /** E04 — two releases of one service, stage by stage (`deltaMs` = right − left). */
    compare(id: string, otherId: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor('runtime', deploymentDepthRouter)
            const comparison = yield* actions.compare({
                params: { id, otherId },
            })
            const result: ReleaseTimelineComparison = {
                serviceId: comparison.serviceId,
                left: toReleaseTimeline(comparison.left),
                right: toReleaseTimeline(comparison.right),
                stages: comparison.stages,
                wallClockDeltaMs: comparison.wallClockDeltaMs,
                generatedAt: comparison.generatedAt,
            }
            return result
        })
    }

    /**
     * E04 — what a redeploy from the recorded source would reuse and rebuild, or
     * why it refuses. The runtime owns the plan; the BFF only renames the id and
     * the commit's reason field.
     */
    redeployPlan(id: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor('runtime', deploymentDepthRouter)
            const plan = yield* actions.redeployPlan({ params: { id } })
            const result: ReleaseRedeployPlan = {
                releaseId: plan.deploymentId,
                serviceId: plan.serviceId,
                environment: plan.environment,
                environmentId: plan.environmentId,
                commit: toReleaseCommitMeta(plan.commit),
                blocked: plan.blocked,
                reused: plan.reused,
                rebuilt: plan.rebuilt,
                generatedAt: plan.generatedAt,
            }
            return result
        })
    }

    /**
     * E04 — queue a fresh release from the recorded source. The saved service
     * configuration is reused as it stands; the runtime decides whether the
     * recorded source can be replayed and its refusal reaches the caller unchanged.
     */
    redeploy(id: string, reason: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const actions = clients.effectFor('runtime', deploymentDepthRouter)
            const done = yield* actions.redeploy({
                params: { id },
                body: reason === undefined ? {} : { reason },
            })
            const result: ReleaseRedeployResult = {
                id: done.deploymentId,
                message: done.message,
                reused: done.reused,
                rebuilt: done.rebuilt,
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

    /**
     * Release without the approval gate, recording why.
     *
     * Whether this caller may break glass is the runtime's rule (a capability or the
     * project owner) and so is the reason's audit trail; the BFF forwards both and
     * shapes the answer exactly like approve/reject.
     */
    breakGlass(id: string, reason: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const decided = yield* deployments.breakGlass({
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
                    serviceName:
                        services.records.get(row.serviceId)?.name ?? null,
                    environment: row.environment,
                    requestedByName:
                        row.requestedBy === null
                            ? row.requestedBySystem
                            : (people.records.get(row.requestedBy)?.name ??
                              row.requestedBySystem),
                    requestedByYou: row.requestedBy === userId,
                    canApprove: row.canApprove === true,
                    requiredRole: row.requiredRole,
                    requiredApprovals: row.requiredApprovals,
                    approvals: row.approvals,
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

    /**
     * The deployment queue as one screen: the jobs, the counts, the slots, the retry-policy
     * catalogue and the per-project tally.
     *
     * The queue read is a PLATFORM-WIDE list, read once per in-flight status (the list takes one
     * status at a time). The runtime refuses an unscoped list to anyone who is not a platform
     * operator (the same rule as an unscoped release list), so that refusal is
     * `denied: ['queue']`, not an empty queue. Naming the jobs is done with the same per-id
     * reads as the ledger, so a dead project service leaves names null and says so.
     *
     * The slots come from the runtime's live concurrency read (`/deployments/queue/concurrency`);
     * a failed read leaves `globalMax`/`perProject` null and names `queue`, never a default.
     * `counts.running` and `slots.running` are null unless both the claimed and running pages
     * answered: an unread queue is not an idle one.
     */
    queueSnapshot(query: { limit: number }) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const notChecked: ReleaseQueueSource[] = []
            const denied: ReleaseQueueSource[] = []

            const read = <A, E, R>(
                name: ReleaseQueueSource,
                effect: Effect.Effect<A, E, R>
            ): Effect.Effect<A | null, never, R> =>
                Effect.matchEffect(effect, {
                    onFailure: (error) => {
                        if (isForbidden(error)) denied.push(name)
                        else notChecked.push(name)
                        const reason =
                            error instanceof Error
                                ? error.message
                                : String(error)
                        return Effect.as(
                            Effect.logWarning(
                                `Release queue source "${name}" not read: ${reason}`
                            ),
                            null
                        )
                    },
                    onSuccess: (value) => Effect.succeed(value),
                })

            const [queuedPage, claimedPage, runningPage, catalog, concurrency] =
                yield* Effect.all(
                    [
                        read(
                            'queue',
                            deployments.queueListJobs({
                                query: {
                                    status: 'queued',
                                    limit: query.limit,
                                },
                            })
                        ),
                        read(
                            'queue',
                            deployments.queueListJobs({
                                query: {
                                    status: 'claimed',
                                    limit: query.limit,
                                },
                            })
                        ),
                        read(
                            'queue',
                            deployments.queueListJobs({
                                query: {
                                    status: 'running',
                                    limit: query.limit,
                                },
                            })
                        ),
                        read(
                            'retryPolicies',
                            deployments.listRetryPolicies({ query: {} })
                        ),
                        read(
                            'queue',
                            deployments.queueConcurrency({ query: {} })
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

            const jobs = [
                ...(queuedPage?.items ?? []),
                ...(claimedPage?.items ?? []),
                ...(runningPage?.items ?? []),
            ]
            const services = yield* resolveEach(
                jobs.flatMap((job) =>
                    job.payload.serviceId === undefined
                        ? []
                        : [job.payload.serviceId]
                ),
                (serviceId) => reads.findService(serviceId)
            )
            const projects = yield* resolveEach(
                [
                    ...jobs.flatMap((job) =>
                        job.payload.projectId === undefined
                            ? []
                            : [job.payload.projectId]
                    ),
                    ...[...services.records.values()].map(
                        (service) => service.projectId
                    ),
                ],
                (projectId) => reads.findProject(projectId)
            )
            if (!services.complete) notChecked.push('services')
            if (!projects.complete) notChecked.push('projects')

            const projectIdOf = (job: DeploymentQueueJob): string | null =>
                job.payload.projectId ??
                (job.payload.serviceId === undefined
                    ? null
                    : (services.records.get(job.payload.serviceId)?.projectId ??
                      null))
            const projectNameOf = (projectId: string | null): string | null =>
                projectId === null
                    ? null
                    : (projects.records.get(projectId)?.name ?? null)

            const now = Date.now()
            const queuedTotal = queuedPage?.total ?? 0
            const runningTotal =
                (claimedPage?.total ?? 0) + (runningPage?.total ?? 0)
            // A count is only a platform fact when BOTH status pages answered. One failed read
            // leaves running unknown, never 0.
            const queueRead = claimedPage !== null && runningPage !== null
            // Availability has no server-side count: only a COMPLETE queued page can tell how
            // many wait out a backoff. A cut-short page leaves both figures unknown, never a
            // window count presented as a platform fact.
            const queuedComplete = queuedPage !== null && !queuedPage.hasMore
            const blocked = queuedComplete
                ? jobs.filter((job) => isBlockedJob(job, now)).length
                : null
            const waiting =
                blocked === null ? null : Math.max(0, queuedTotal - blocked)
            const queueComplete =
                queuedComplete &&
                claimedPage !== null &&
                !claimedPage.hasMore &&
                runningPage !== null &&
                !runningPage.hasMore

            const snapshot: ReleaseQueueSnapshot = {
                jobs: jobs
                    .map((job) => {
                        const service =
                            job.payload.serviceId === undefined
                                ? undefined
                                : services.records.get(job.payload.serviceId)
                        const projectId = projectIdOf(job)
                        return toQueueJob(job, {
                            serviceName: service?.name ?? null,
                            projectId,
                            projectName: projectNameOf(projectId),
                        })
                    })
                    .sort(
                        (a, b) =>
                            Date.parse(a.createdAt) - Date.parse(b.createdAt)
                    ),
                counts: {
                    waiting,
                    running: queueRead ? runningTotal : null,
                    blocked,
                },
                slots: {
                    // The runtime's live limits; a failed concurrency read leaves both null
                    // and names `queue` in `notChecked`/`denied`, never a default.
                    globalMax: concurrency?.globalMax ?? null,
                    perProject: concurrency?.perProject ?? null,
                    running: queueRead ? runningTotal : null,
                    waiting: queuedPage === null ? null : queuedTotal,
                },
                policies: (catalog?.policies ?? []).map((policy) => ({
                    id: policy.id,
                    label: policy.label,
                    jobType: policy.jobType ?? null,
                    nodeType: policy.nodeType ?? null,
                    taskType: policy.taskType ?? null,
                    maxAttempts: policy.maxAttempts,
                    strategy: policy.strategy,
                    initialBackoffMs: policy.initialBackoffMs,
                    maxBackoffMs: policy.maxBackoffMs,
                    multiplier: policy.multiplier,
                    jitterRatio: policy.jitterRatio,
                    retryableErrorCodes: [...policy.retryableErrorCodes],
                    nonRetryableErrorCodes: [...policy.nonRetryableErrorCodes],
                    enabled: policy.enabled,
                    metadata: policy.metadata ?? null,
                    revision: policy.revision ?? null,
                })),
                projects: queueComplete
                    ? toQueueProjects(
                          jobs,
                          projectIdOf,
                          projectNameOf,
                          now,
                          (projectId) =>
                              concurrency?.projects.find(
                                  (project) => project.projectId === projectId
                              )?.limit ?? null
                      )
                    : [],
                notChecked: [...new Set(notChecked)],
                denied: [...new Set(denied)],
                generatedAt: new Date().toISOString(),
            }
            return snapshot
        })
    }

    /** Version-guarded replacement of one persisted queue retry policy. */
    queueUpdateRetryPolicy(
        policyId: string,
        body: ReleaseQueuePolicyWriteInput
    ) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const updated = yield* deployments.updateRetryPolicy({
                params: { policyId },
                body,
            })
            const policy: ReleaseQueuePolicy = {
                id: updated.id,
                label: updated.label,
                jobType: updated.jobType ?? null,
                nodeType: updated.nodeType ?? null,
                taskType: updated.taskType ?? null,
                maxAttempts: updated.maxAttempts,
                strategy: updated.strategy,
                initialBackoffMs: updated.initialBackoffMs,
                maxBackoffMs: updated.maxBackoffMs,
                multiplier: updated.multiplier,
                jitterRatio: updated.jitterRatio,
                retryableErrorCodes: [...updated.retryableErrorCodes],
                nonRetryableErrorCodes: [...updated.nonRetryableErrorCodes],
                enabled: updated.enabled,
                metadata: updated.metadata ?? null,
                revision: updated.revision ?? null,
            }
            return policy
        })
    }

    /** The dead-letter list: jobs whose retries were exhausted or that were moved by hand. */
    queueDeadLetters(query: {
        limit: number
        offset: number
        reason?: ReleaseQueueDeadLetterReason | undefined
        type?: ReleaseQueueJobType | undefined
    }) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const notChecked: ReleaseQueueDeadLetterSource[] = []
            const denied: ReleaseQueueDeadLetterSource[] = []

            const read = <A, E, R>(
                name: ReleaseQueueDeadLetterSource,
                effect: Effect.Effect<A, E, R>
            ): Effect.Effect<A | null, never, R> =>
                Effect.matchEffect(effect, {
                    onFailure: (error) => {
                        if (isForbidden(error)) denied.push(name)
                        else notChecked.push(name)
                        return Effect.as(
                            Effect.logWarning(
                                `Dead-letter source "${name}" not read`
                            ),
                            null
                        )
                    },
                    onSuccess: (value) => Effect.succeed(value),
                })

            const page = yield* read(
                'deadLetters',
                deployments.queueListDeadLetterJobs({
                    query: {
                        limit: query.limit,
                        offset: query.offset,
                        ...(query.reason === undefined
                            ? {}
                            : { reason: query.reason }),
                        ...(query.type === undefined
                            ? {}
                            : { type: query.type }),
                    },
                })
            )
            const rows = page?.items ?? []
            const services = yield* resolveEach(
                rows.flatMap((row) =>
                    row.payload.serviceId === undefined
                        ? []
                        : [row.payload.serviceId]
                ),
                (serviceId) => reads.findService(serviceId)
            )
            const projects = yield* resolveEach(
                [
                    ...rows.flatMap((row) =>
                        row.payload.projectId === undefined
                            ? []
                            : [row.payload.projectId]
                    ),
                    ...[...services.records.values()].map(
                        (service) => service.projectId
                    ),
                ],
                (projectId) => reads.findProject(projectId)
            )
            if (!services.complete) notChecked.push('services')
            if (!projects.complete) notChecked.push('projects')

            const projectIdOf = (row: DeploymentDeadLetterJob): string | null =>
                row.payload.projectId ??
                (row.payload.serviceId === undefined
                    ? null
                    : (services.records.get(row.payload.serviceId)?.projectId ??
                      null))
            const projectNameOf = (projectId: string | null): string | null =>
                projectId === null
                    ? null
                    : (projects.records.get(projectId)?.name ?? null)

            const result: ReleaseQueueDeadLetters = {
                items: rows.map((row) => {
                    const service =
                        row.payload.serviceId === undefined
                            ? undefined
                            : services.records.get(row.payload.serviceId)
                    const projectId = projectIdOf(row)
                    return {
                        id: row.id,
                        originalJobId: row.originalJobId,
                        type: row.type,
                        reason: row.reason,
                        releaseId: row.payload.deploymentId ?? null,
                        serviceId: row.payload.serviceId ?? null,
                        serviceName: service?.name ?? null,
                        projectId,
                        projectName: projectNameOf(projectId),
                        environment: row.payload.environment ?? null,
                        attempts: row.attempts,
                        maxAttempts: row.maxAttempts,
                        lastError: row.lastError,
                        movedAt: iso(row.movedAt),
                        movedBy: row.movedBy,
                        replayCount: row.replayCount,
                        lastReplayAt:
                            row.lastReplayAt === null
                                ? null
                                : iso(row.lastReplayAt),
                    }
                }),
                total: page?.total ?? 0,
                notChecked: [...new Set(notChecked)],
                denied: [...new Set(denied)],
                generatedAt: new Date().toISOString(),
            }
            return result
        })
    }

    /** Put a dead-lettered job back on the queue. The runtime owns what a replay may do. */
    queueReplayDeadLetter(deadLetterJobId: string, reason: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const done = yield* deployments.queueReplayDeadLetterJob({
                deadLetterJobId,
                ...(reason === undefined ? {} : { reason }),
            })
            const result: ReleaseQueueReplayResult = {
                replayed: done.replayed,
                deadLetterJobId: done.deadLetterJobId,
                replayJobId: done.replayJobId,
                replayCount: done.replayCount,
                message: done.message,
            }
            return result
        })
    }

    /** The stored release policy, as the wizard's read. */
    readReleasePolicy(projectId: string, serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const projects = clients.effectFor(
                'project',
                projectServiceContract
            )
            return yield* projects.manifest.releasePolicy.read({
                params: { id: projectId, projectId, serviceId },
            })
        })
    }

    /** Replace the stored release policy; the project service owns the version guard. */
    writeReleasePolicy(
        projectId: string,
        serviceId: string,
        body: ReleasePolicyWriteInput
    ) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const projects = clients.effectFor(
                'project',
                projectServiceContract
            )
            return yield* projects.manifest.releasePolicy.write({
                params: { projectId, serviceId },
                body,
            })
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
    branchOrTag: string | undefined,
    commitSha: string | undefined
): DeploymentTriggerSource | null {
    const branch = branchOrTag
    if (branch === undefined && commitSha === undefined) return null
    if (repositoryUrl === undefined || repositoryUrl.trim() === '') return null
    if (
        providerId !== 'github' &&
        providerId !== 'gitlab' &&
        providerId !== 'gitea' &&
        providerId !== 'bitbucket' &&
        providerId !== 'manual'
    ) {
        return null
    }
    return {
        sourceType:
            providerId === 'gitlab'
                ? 'gitlab'
                : providerId === 'gitea'
                  ? 'gitea'
                  : providerId === 'bitbucket'
                    ? 'bitbucket'
                    : 'github',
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
