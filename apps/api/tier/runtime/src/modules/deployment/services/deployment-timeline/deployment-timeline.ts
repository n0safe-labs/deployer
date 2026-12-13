import type { DeploymentStatus } from '@deployer/contracts-entities'
import type {
    DeploymentTimeline,
    DeploymentTimelineComparison,
    DeploymentTimelineStage,
} from '@deployer/runtime-contracts/modules/deployment/depth'

/**
 * E04 — the pure half of the deployment depth timeline.
 *
 * One deployment row is one attempt to put one service into one environment.
 * This module turns the rows that attempt left behind (the deployment row, its
 * queue claims, its build attempts, its structured logs and a possible promotion
 * ledger row) into seven ordered stages. A stage is `recorded` only when a row
 * proves both its stamp and its evidence; otherwise it is `not_recorded` with
 * the reason named. Nothing is interpolated: the checkout happens inside the
 * build and the scheduler persists no placement stamp, so those two stages say
 * so instead of borrowing a neighbour's timestamp.
 */

export type TimelineDate = Date | string | null | undefined

/** The deployment row fields the timeline reads. Structural so the repository DTO passes as-is. */
export type TimelineDeployment = {
    id: string
    serviceId: string
    environment: string
    environmentId?: string | null
    status: DeploymentStatus
    sourceType?: string | null
    sourceConfig?: unknown
    phaseMetadata?: unknown
    buildStartedAt?: TimelineDate
    buildCompletedAt?: TimelineDate
    deployStartedAt?: TimelineDate
    deployCompletedAt?: TimelineDate
    createdAt?: TimelineDate
    updatedAt?: TimelineDate
}

export type TimelineQueueJob = {
    createdAt?: TimelineDate
    startedAt?: TimelineDate
    completedAt?: TimelineDate
    status?: string | null
    leaseOwner?: string | null
}

export type TimelineBuildAttempt = {
    startedAt?: TimelineDate
    completedAt?: TimelineDate
    durationMs?: number | null
    state?: string | null
    sourceRef?: string | null
    builder?: string | null
}

export type TimelineLog = {
    step?: string | null
    timestamp: TimelineDate
    metadata?: unknown
}

export type TimelinePromotion = {
    startedAt?: TimelineDate
    completedAt?: TimelineDate
    status?: string | null
    sourceDeploymentId?: string | null
    targetDeploymentId?: string | null
}

const TERMINAL_STATUSES: readonly DeploymentStatus[] = [
    'success',
    'failed',
    'cancelled',
]

function toDate(value: TimelineDate): Date | null {
    if (value === null || value === undefined) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

function iso(date: Date | null): string | null {
    return date === null ? null : date.toISOString()
}

function durationBetween(start: Date | null, end: Date | null): number | null {
    if (start === null || end === null) return null
    // A skewed stamp must never surface as a negative duration the contract
    // forbids; the honest reading of end-before-start is zero elapsed proof.
    return Math.max(0, end.getTime() - start.getTime())
}

function finiteDurationMs(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.round(value)
        : null
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

function stage(input: {
    key: DeploymentTimelineStage['key']
    label: string
    state: DeploymentTimelineStage['state']
    startedAt: Date | null
    endedAt: Date | null
    durationMs?: number | null
    evidence: string[]
    detail: string | null
}): DeploymentTimelineStage {
    return {
        key: input.key,
        label: input.label,
        state: input.state,
        startedAt: iso(input.startedAt),
        endedAt: iso(input.endedAt),
        durationMs:
            input.durationMs ?? durationBetween(input.startedAt, input.endedAt),
        evidence: input.evidence,
        detail: input.detail,
    }
}

function notRecorded(input: {
    key: DeploymentTimelineStage['key']
    label: string
    detail: string
}): DeploymentTimelineStage {
    return stage({
        key: input.key,
        label: input.label,
        state: 'not_recorded',
        startedAt: null,
        endedAt: null,
        durationMs: null,
        evidence: [],
        detail: input.detail,
    })
}

/** The earliest non-null queue-claim start: when a worker first took the attempt. */
function firstQueueStartedAt(
    jobs: readonly TimelineQueueJob[]
): { at: Date; evidence: string } | null {
    let earliest: Date | null = null
    for (const job of jobs) {
        const startedAt = toDate(job.startedAt)
        if (
            startedAt !== null &&
            (earliest === null || startedAt.getTime() < earliest.getTime())
        ) {
            earliest = startedAt
        }
    }
    return earliest === null
        ? null
        : { at: earliest, evidence: 'deployment_jobs.started_at' }
}

/** The newest build attempt, by its own stamps; input order breaks ties. */
function newestBuildAttempt(
    attempts: readonly TimelineBuildAttempt[]
): TimelineBuildAttempt | null {
    let newest: TimelineBuildAttempt | null = null
    let newestAt = -Infinity
    for (const attempt of attempts) {
        const at = Math.max(
            toDate(attempt.startedAt)?.getTime() ?? -Infinity,
            toDate(attempt.completedAt)?.getTime() ?? -Infinity
        )
        if (at > newestAt) {
            newest = attempt
            newestAt = at
        }
    }
    return newest
}

function logsWithStep(
    logs: readonly TimelineLog[],
    step: string
): { at: Date; log: TimelineLog }[] {
    const rows: { at: Date; log: TimelineLog }[] = []
    for (const log of logs) {
        if (log.step !== step) continue
        const at = toDate(log.timestamp)
        if (at !== null) rows.push({ at, log })
    }
    return rows.sort((left, right) => left.at.getTime() - right.at.getTime())
}

function commitOf(deployment: TimelineDeployment): string | null {
    const source = recordOf(deployment.sourceConfig)
    const phase = recordOf(deployment.phaseMetadata)
    const direct = recordOf(deployment)
    return (
        textOf(source?.commitSha) ??
        textOf(phase?.sourceCommit) ??
        textOf(direct?.commitSha) ??
        textOf(direct?.commit)
    )
}

/**
 * Assemble the node-step timeline of one attempt from already-read rows.
 * Pure and deterministic: the same rows always produce the same stages.
 */
export function buildDeploymentTimeline(input: {
    deployment: TimelineDeployment
    queueJobs?: readonly TimelineQueueJob[]
    buildAttempts?: readonly TimelineBuildAttempt[]
    logs?: readonly TimelineLog[]
    promotion?: TimelinePromotion | null
    generatedAt?: TimelineDate
}): DeploymentTimeline {
    const { deployment } = input
    const queueJobs = input.queueJobs ?? []
    const buildAttempts = input.buildAttempts ?? []
    const logs = input.logs ?? []
    const terminal = TERMINAL_STATUSES.includes(deployment.status)

    const createdAt = toDate(deployment.createdAt)
    const buildStartedAt = toDate(deployment.buildStartedAt)
    const buildCompletedAt = toDate(deployment.buildCompletedAt)
    const deployStartedAt = toDate(deployment.deployStartedAt)
    const deployCompletedAt = toDate(deployment.deployCompletedAt)
    const updatedAt = toDate(deployment.updatedAt)

    const completedAt =
        deployCompletedAt ?? buildCompletedAt ?? (terminal ? updatedAt : null)

    // 1 · queued — created on the deployment row; the wait ends when a worker
    // first claimed it, else when the build began, else (terminal only) at creation.
    const claimed = firstQueueStartedAt(queueJobs)
    const queuedEnd =
        claimed?.at ?? buildStartedAt ?? (terminal ? createdAt : null)
    const queued: DeploymentTimelineStage =
        createdAt === null
            ? notRecorded({
                  key: 'queued',
                  label: 'Queued',
                  detail: 'No creation timestamp was recorded for this deployment.',
              })
            : stage({
                  key: 'queued',
                  label: 'Queued',
                  state: 'recorded',
                  startedAt: createdAt,
                  endedAt: queuedEnd,
                  evidence: [
                      'deployments.created_at',
                      ...(claimed !== null
                          ? [claimed.evidence]
                          : buildStartedAt !== null
                            ? ['deployments.build_started_at']
                            : []),
                  ],
                  detail: null,
              })

    // 2 · source_pulled — only a real checkout/clone log step proves a pull.
    // The runtime's `checkout_resolved` log records request resolution at queue
    // time, not the clone inside the build, so it does not count as this stage.
    const pullLogs = [
        ...logsWithStep(logs, 'checkout'),
        ...logsWithStep(logs, 'clone'),
    ].sort((left, right) => left.at.getTime() - right.at.getTime())
    const sourcePulled: DeploymentTimelineStage =
        pullLogs.length === 0
            ? notRecorded({
                  key: 'source_pulled',
                  label: 'Source pulled',
                  detail: 'The runtime records the build attempt, not the checkout; the pull happens inside the build.',
              })
            : stage({
                  key: 'source_pulled',
                  label: 'Source pulled',
                  state: 'recorded',
                  startedAt: null,
                  endedAt: pullLogs[0]?.at ?? null,
                  evidence: [
                      `deployment_logs.step=${pullLogs[0]?.log.step ?? ''}`,
                  ],
                  detail: null,
              })

    // 3 · built — the deployment row's build stamps first; the newest build
    // attempt ledger row fills the gaps the row never recorded.
    const attempt = newestBuildAttempt(buildAttempts)
    const attemptStartedAt = toDate(attempt?.startedAt)
    const attemptCompletedAt = toDate(attempt?.completedAt)
    const attemptDurationMs = finiteDurationMs(attempt?.durationMs)
    const builtStartedAt = buildStartedAt ?? attemptStartedAt
    const builtEndedAt = buildCompletedAt ?? attemptCompletedAt
    const built: DeploymentTimelineStage =
        builtStartedAt === null &&
        builtEndedAt === null &&
        attemptDurationMs === null
            ? notRecorded({
                  key: 'built',
                  label: 'Built',
                  detail: 'No build attempt was recorded for this deployment.',
              })
            : stage({
                  key: 'built',
                  label: 'Built',
                  state: 'recorded',
                  startedAt: builtStartedAt,
                  endedAt: builtEndedAt,
                  durationMs:
                      durationBetween(builtStartedAt, builtEndedAt) ??
                      attemptDurationMs,
                  evidence: [
                      ...(buildStartedAt !== null
                          ? ['deployments.build_started_at']
                          : attemptStartedAt !== null
                            ? ['build_attempts.started_at']
                            : []),
                      ...(buildCompletedAt !== null
                          ? ['deployments.build_completed_at']
                          : attemptCompletedAt !== null
                            ? ['build_attempts.completed_at']
                            : []),
                      ...(attemptDurationMs !== null &&
                      builtStartedAt === null &&
                      builtEndedAt === null
                          ? ['build_attempts.duration_ms']
                          : []),
                  ],
                  detail: null,
              })

    // 4 · scheduled — no placement stamp exists to record.
    const scheduled = notRecorded({
        key: 'scheduled',
        label: 'Scheduled',
        detail: 'The scheduler persists no placement stamp; `deploy_started_at` is when the deploy phase began.',
    })

    // 5 · started — the deploy phase began on the row; the container start log ends it.
    const startLogs = logsWithStep(logs, 'start')
    const firstStart = startLogs[0] ?? null
    const started: DeploymentTimelineStage =
        deployStartedAt === null || firstStart === null
            ? notRecorded({
                  key: 'started',
                  label: 'Started',
                  detail:
                      deployStartedAt === null
                          ? 'The deploy phase never began, so no container start was recorded.'
                          : 'No container start log (`deployment_logs.step=start`) was recorded.',
              })
            : stage({
                  key: 'started',
                  label: 'Started',
                  state: 'recorded',
                  startedAt: deployStartedAt,
                  endedAt: firstStart.at,
                  evidence: [
                      'deployments.deploy_started_at',
                      'deployment_logs.step=start',
                  ],
                  detail: null,
              })

    // 6 · health_checked — the last readiness-gate log is the verdict; its
    // recorded duration is the gate's own measure, not a computed span.
    const gateLogs = logsWithStep(logs, 'readiness_gate')
    const lastGate = gateLogs[gateLogs.length - 1] ?? null
    const gateMetadata = recordOf(lastGate?.log.metadata)
    const gateDurationMs =
        finiteDurationMs(gateMetadata?.durationMs) ??
        finiteDurationMs(gateMetadata?.duration)
    const healthChecked: DeploymentTimelineStage =
        lastGate === null
            ? notRecorded({
                  key: 'health_checked',
                  label: 'Health checked',
                  detail: 'No readiness gate log (`deployment_logs.step=readiness_gate`) was recorded.',
              })
            : stage({
                  key: 'health_checked',
                  label: 'Health checked',
                  state: 'recorded',
                  startedAt: null,
                  endedAt: lastGate.at,
                  durationMs: gateDurationMs,
                  evidence: ['deployment_logs.step=readiness_gate'],
                  detail: null,
              })

    // 7 · promoted — only a ledger row naming this deployment as its target counts.
    const promotion = input.promotion ?? null
    const promotionLinksHere =
        promotion !== null &&
        (promotion.targetDeploymentId === undefined ||
            promotion.targetDeploymentId === null ||
            promotion.targetDeploymentId === deployment.id)
    const promotedStartedAt = promotionLinksHere
        ? toDate(promotion?.startedAt)
        : null
    const promotedCompletedAt = promotionLinksHere
        ? toDate(promotion?.completedAt)
        : null
    const promoted: DeploymentTimelineStage = !promotionLinksHere
        ? notRecorded({
              key: 'promoted',
              label: 'Promoted',
              detail: 'No promotion ledger row links this deployment.',
          })
        : stage({
              key: 'promoted',
              label: 'Promoted',
              state: 'recorded',
              startedAt: promotedStartedAt,
              endedAt: promotedCompletedAt,
              evidence: [
                  'environment_promotions.target_deployment_id',
                  'environment_promotions.started_at',
                  ...(promotedCompletedAt !== null
                      ? ['environment_promotions.completed_at']
                      : []),
              ],
              // The stage schema has no status field; the ledger status rides in detail.
              detail: textOf(promotion?.status),
          })

    const stages: DeploymentTimelineStage[] = [
        queued,
        sourcePulled,
        built,
        scheduled,
        started,
        healthChecked,
        promoted,
    ]
    const recordedStages = stages.filter(
        (entry) => entry.state === 'recorded'
    ).length

    return {
        deploymentId: deployment.id,
        serviceId: deployment.serviceId,
        environment: deployment.environment,
        environmentId: deployment.environmentId ?? null,
        status: deployment.status,
        commit: commitOf(deployment),
        createdAt: iso(createdAt) ?? '',
        completedAt: iso(completedAt),
        wallClockMs: durationBetween(createdAt, completedAt),
        stages,
        recordedStages,
        unrecordedStages: stages.filter(
            (entry) => entry.state === 'not_recorded'
        ).length,
        generatedAt: iso(toDate(input.generatedAt)) ?? new Date().toISOString(),
    }
}

/**
 * Per-stage delta of two timelines (right − left). A delta exists only when
 * both sides recorded a duration: a stage one side never recorded is compared
 * as absent, not as zero.
 */
export function compareDeploymentTimelines(
    left: DeploymentTimeline,
    right: DeploymentTimeline,
    generatedAt?: TimelineDate
): DeploymentTimelineComparison {
    const stages = left.stages.map((leftStage) => {
        const rightStage = right.stages.find(
            (entry) => entry.key === leftStage.key
        )
        const leftDurationMs = leftStage.durationMs
        const rightDurationMs = rightStage?.durationMs ?? null
        const bothRecorded = leftDurationMs !== null && rightDurationMs !== null
        return {
            key: leftStage.key,
            label: leftStage.label,
            leftDurationMs,
            rightDurationMs,
            deltaMs: bothRecorded ? rightDurationMs - leftDurationMs : null,
            state: bothRecorded
                ? ('both_recorded' as const)
                : leftDurationMs !== null || rightDurationMs !== null
                  ? ('one_recorded' as const)
                  : ('not_recorded' as const),
        }
    })

    return {
        serviceId: left.serviceId,
        left,
        right,
        stages,
        wallClockDeltaMs:
            left.wallClockMs !== null && right.wallClockMs !== null
                ? right.wallClockMs - left.wallClockMs
                : null,
        generatedAt: iso(toDate(generatedAt)) ?? new Date().toISOString(),
    }
}
