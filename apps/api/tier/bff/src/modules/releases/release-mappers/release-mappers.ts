import type {
    ReleaseAutoRollback,
    ReleaseDetail,
    ReleaseInsightTotals,
    ReleasePhase,
    ReleaseQueueJob,
    ReleaseQueueProject,
    ReleaseRow,
    ReleaseSecurityScan,
    ReleaseVerification,
} from '@deployer/bff-contracts'
import { releaseSecurityScanSchema } from '@deployer/bff-contracts'
import type {
    Deployment,
    DeploymentQueueJob,
} from '@deployer/contracts-entities'

type Status = Deployment['status']

/** Runs that have not settled: they can still be cancelled, and they have no duration yet. */
const IN_FLIGHT: ReadonlySet<Status> = new Set<Status>([
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
])

export const isInFlight = (status: Status): boolean => IN_FLIGHT.has(status)

/** Cancel is offered while the release is in flight; the runtime still decides (409 when it already ended). */
export const canCancel = (status: Status): boolean => IN_FLIGHT.has(status)

/** Retry re-runs a release that ended without succeeding. */
export const canRetry = (status: Status): boolean =>
    status === 'failed' || status === 'cancelled'

const iso = (value: string | Date): string => new Date(value).toISOString()

const isoOrNull = (value: string | Date | null): string | null =>
    value === null ? null : iso(value)

const time = (value: string | Date | null): number | null => {
    if (value === null) return null
    const ms = new Date(value).getTime()
    return Number.isNaN(ms) ? null : ms
}

/** The span between two timestamps, or `null` when either is missing or the order is wrong. */
export function spanMs(
    from: string | Date | null,
    to: string | Date | null
): number | null {
    const start = time(from)
    const end = time(to)
    if (start === null || end === null || end < start) return null
    return end - start
}

/** When a settled release ended: its last recorded phase end, else the last update. */
export function finishedAtOf(run: Deployment): string | null {
    if (isInFlight(run.status)) return null
    return iso(run.deployCompletedAt ?? run.buildCompletedAt ?? run.updatedAt)
}

/** The names a row can carry; each is `null` when its source could not be read. */
export type ReleaseNames = {
    serviceName: string | null
    projectId: string | null
    projectName: string | null
}

/**
 * The domain the console itself is served under, without its first label
 * (`web.deployer.localhost` → `deployer.localhost`). The internal deployment
 * host is a sibling of the console on the same lane.
 */
function consoleLaneDomain(): string {
    const raw = process.env.DASHBOARD_URL ?? 'http://web.deployer.localhost'
    try {
        const host = new URL(raw).hostname
        const dot = host.indexOf('.')
        return dot === -1 ? host : host.slice(dot + 1)
    } catch {
        return 'deployer.localhost'
    }
}

/** The internal host Traefik publishes for one successful deployment. */
function deploymentAccessUrl(run: Deployment): string | null {
    if (run.status !== 'success' || !run.containerName?.trim()) return null
    return `http://d-${run.id}.${consoleLaneDomain()}`
}

export function toReleaseRow(run: Deployment, names: ReleaseNames): ReleaseRow {
    const finishedAt = finishedAtOf(run)
    return {
        id: run.id,
        name: run.containerName ?? `run ${run.id.slice(0, 8)}`,
        serviceId: run.serviceId,
        serviceName: names.serviceName,
        projectId: names.projectId,
        projectName: names.projectName,
        environment: run.environment,
        status: run.status,
        source: run.sourceType,
        branch: run.sourceConfig?.branch ?? null,
        commit: run.sourceConfig?.commitSha ?? null,
        pullRequestNumber: run.sourceConfig?.pullRequestNumber ?? null,
        fileName: run.sourceConfig?.fileName ?? null,
        image: run.containerImage,
        imageDigest: run.imageDigest,
        domainUrl: run.domainUrl,
        accessUrl: deploymentAccessUrl(run),
        triggeredBy: run.triggeredBy,
        createdAt: iso(run.createdAt),
        finishedAt,
        durationMs: spanMs(run.createdAt, finishedAt),
        progressPercent: run.progress?.overallPercent ?? null,
        summary: run.errorMessage,
        inFlight: isInFlight(run.status),
        canCancel: canCancel(run.status),
        canRetry: canRetry(run.status),
    }
}

/**
 * The lifecycle the run actually recorded: queued, a build and a deploy phase for each start
 * timestamp it has, then the outcome. A phase that never recorded a start gets no entry, so
 * nothing is invented; a phase that started and never ended is `failed` only once the run ended.
 */
export function buildPhases(run: Deployment): ReleasePhase[] {
    const running = isInFlight(run.status)
    const waitingForApproval = run.status === 'awaiting_approval'
    const phases: ReleasePhase[] = [
        {
            id: 'queued',
            label: waitingForApproval ? 'Waiting for approval' : 'Queued',
            state:
                running && run.buildStartedAt === null
                    ? waitingForApproval
                        ? 'waiting'
                        : 'running'
                    : 'done',
            startedAt: iso(run.createdAt),
            finishedAt: isoOrNull(run.buildStartedAt),
            durationMs: spanMs(run.createdAt, run.buildStartedAt),
            detail: null,
        },
    ]

    const recorded: {
        id: 'build' | 'deploy'
        label: string
        start: string | null
        end: string | null
    }[] = [
        {
            id: 'build',
            label: 'Build',
            start: run.buildStartedAt,
            end: run.buildCompletedAt,
        },
        {
            id: 'deploy',
            label: 'Deploy',
            start: run.deployStartedAt,
            end: run.deployCompletedAt,
        },
    ]
    for (const phase of recorded) {
        if (phase.start === null) continue
        phases.push({
            id: phase.id,
            label: phase.label,
            state: phase.end !== null ? 'done' : running ? 'running' : 'failed',
            startedAt: iso(phase.start),
            finishedAt: isoOrNull(phase.end),
            durationMs: spanMs(phase.start, phase.end),
            detail: null,
        })
    }

    const settled = !running
    phases.push({
        id: 'outcome',
        label:
            run.status === 'success'
                ? 'Live'
                : run.status === 'failed'
                  ? 'Failed'
                  : run.status === 'cancelled'
                    ? 'Cancelled'
                    : 'Outcome',
        state: !settled
            ? 'waiting'
            : run.status === 'failed'
              ? 'failed'
              : run.status === 'cancelled'
                ? 'cancelled'
                : 'done',
        startedAt: null,
        finishedAt: finishedAtOf(run),
        durationMs: null,
        detail: settled
            ? run.status === 'cancelled'
                ? 'The release was stopped before it finished.'
                : run.errorMessage
            : null,
    })
    return phases
}

/**
 * The last health probe the runtime stored on the release (`metadata.healthProbe`), or `null`
 * when there is none or it does not have the shape we can state as fact.
 */
export function readVerification(
    metadata: Deployment['metadata']
): ReleaseVerification | null {
    const probe = metadata?.healthProbe
    if (typeof probe !== 'object' || probe === null) return null
    const record = probe as Record<string, unknown>
    const ok = record.ok
    const checkedAt = record.checkedAt
    if (typeof ok !== 'boolean' || typeof checkedAt !== 'string') return null
    const url = record.url
    const statusCode = record.statusCode
    const error = record.error
    return {
        url: typeof url === 'string' ? url : null,
        ok,
        statusCode: typeof statusCode === 'number' ? statusCode : null,
        checkedAt,
        error: typeof error === 'string' ? error : null,
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** The readiness gate the runtime recorded (`metadata.healthGate`), or `null` when absent/malformed. */
export type ReleaseHealthGate = {
    passed: boolean
    mode: string
    healthCheckUrl: string | null
    healthCheckPath: string | null
    verifiedAt: string | null
}

export function readHealthGate(
    metadata: Deployment['metadata']
): ReleaseHealthGate | null {
    const raw = metadata?.healthGate
    if (!isRecord(raw)) return null
    const passed = raw.passed
    const mode = raw.mode
    if (typeof passed !== 'boolean' || typeof mode !== 'string') return null
    return {
        passed,
        mode,
        healthCheckUrl:
            typeof raw.healthCheckUrl === 'string' ? raw.healthCheckUrl : null,
        healthCheckPath:
            typeof raw.healthCheckPath === 'string'
                ? raw.healthCheckPath
                : null,
        verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : null,
    }
}

/** The container start/failure record (`metadata.containerLifecycle`), or `null`. */
export type ReleaseContainerLifecycle = {
    status: string | null
    error: string | null
    containerId: string | null
    containerName: string | null
    containerImage: string | null
    startedAt: string | null
    failedAt: string | null
}

export function readContainerLifecycle(
    metadata: Deployment['metadata']
): ReleaseContainerLifecycle | null {
    const raw = metadata?.containerLifecycle
    if (!isRecord(raw)) return null
    const stringOrNull = (value: unknown): string | null =>
        typeof value === 'string' ? value : null
    return {
        status: stringOrNull(raw.status),
        error: stringOrNull(raw.error),
        containerId: stringOrNull(raw.containerId),
        containerName: stringOrNull(raw.containerName),
        containerImage: stringOrNull(raw.containerImage),
        startedAt: stringOrNull(raw.startedAt),
        failedAt: stringOrNull(raw.failedAt),
    }
}

/**
 * FEAT-067: the image-scan verdict the runtime recorded (`metadata.securityScan`).
 * A missing or malformed block is `null`, never a guessed "passed".
 */
export function readSecurityScan(
    metadata: Deployment['metadata']
): ReleaseSecurityScan | null {
    const parsed = releaseSecurityScanSchema.safeParse(metadata?.securityScan)
    return parsed.success ? parsed.data : null
}

/** The automatic restore a failed release attempted, from `metadata.autoRollback`. */
export function readAutoRollback(
    metadata: Deployment['metadata']
): ReleaseAutoRollback | null {
    const raw = metadata?.autoRollback
    if (!isRecord(raw)) return null
    const status = raw.status
    if (status !== 'completed' && status !== 'failed' && status !== 'skipped') {
        return null
    }
    const recordedAt = raw.recordedAt
    if (typeof recordedAt !== 'string') return null
    const attempts = raw.attempts
    const reason = raw.reason
    const targetDeploymentId = raw.targetDeploymentId
    const containerImage = raw.containerImage
    const containerName = raw.containerName
    return {
        status,
        attempts:
            typeof attempts === 'number' && Number.isFinite(attempts)
                ? Math.max(0, Math.trunc(attempts))
                : 0,
        recordedAt,
        reason: typeof reason === 'string' ? reason : null,
        targetDeploymentId:
            typeof targetDeploymentId === 'string' ? targetDeploymentId : null,
        containerImage:
            typeof containerImage === 'string' ? containerImage : null,
        containerName: typeof containerName === 'string' ? containerName : null,
    }
}

/** Fold the runtime's detail fields onto a row. Names and the composed blocks are added by the service. */
export function toDetailFields(
    run: Deployment
): Pick<
    ReleaseDetail,
    | 'image'
    | 'imageDigest'
    | 'repositoryUrl'
    | 'pullRequestNumber'
    | 'domainUrl'
    | 'healthCheckUrl'
    | 'errorMessage'
    | 'etaSeconds'
    | 'containerId'
    | 'phases'
    | 'verification'
    | 'securityScan'
    | 'autoRollback'
> {
    return {
        image: run.containerImage,
        imageDigest: run.imageDigest,
        repositoryUrl: run.sourceConfig?.repositoryUrl ?? null,
        pullRequestNumber: run.sourceConfig?.pullRequestNumber ?? null,
        domainUrl: run.domainUrl,
        healthCheckUrl: run.healthCheckUrl,
        errorMessage: run.errorMessage,
        etaSeconds: run.progress?.etaSeconds ?? null,
        containerId: containerIdOf(run),
        phases: buildPhases(run),
        verification: readVerification(run.metadata),
        securityScan: readSecurityScan(run.metadata),
        autoRollback: readAutoRollback(run.metadata),
    }
}

/** The container the rollout created, when the run recorded one (a live panel reads its usage). */
export function containerIdOf(run: Deployment): string | null {
    const lifecycle = run.metadata?.containerLifecycle
    if (typeof lifecycle !== 'object' || lifecycle === null) return null
    const id = (lifecycle as Record<string, unknown>).containerId
    return typeof id === 'string' && id.length > 0 ? id : null
}

/** The names of the sources that failed, in the order the contract lists them. */
export function failedSources<T extends string>(
    sections: readonly { name: string; ok: boolean }[],
    known: readonly T[]
): T[] {
    return known.filter((name) =>
        sections.some((section) => section.name === name && !section.ok)
    )
}

// ── Insights ────────────────────────────────────────────────────────────────

export type InsightBucket = {
    timestamp: string | Date
    deploymentsCount: number
    successRate: number
    averageDeployTime: number
    failureReasons: readonly { reason: string; count: number }[]
    rollbackCount: number
}

/** Totals over the window. A rate or an average is `null`, never 0, when nothing backs it. */
export function summarizeBuckets(
    buckets: readonly InsightBucket[]
): ReleaseInsightTotals {
    let releases = 0
    let rollbacks = 0
    let rateWeight = 0
    let rateSum = 0
    let durationWeight = 0
    let durationSum = 0
    for (const bucket of buckets) {
        releases += bucket.deploymentsCount
        rollbacks += bucket.rollbackCount
        if (bucket.deploymentsCount > 0) {
            rateWeight += bucket.deploymentsCount
            rateSum += bucket.successRate * bucket.deploymentsCount
        }
        if (bucket.averageDeployTime > 0 && bucket.deploymentsCount > 0) {
            durationWeight += bucket.deploymentsCount
            durationSum += bucket.averageDeployTime * bucket.deploymentsCount
        }
    }
    return {
        releases,
        rollbacks,
        successRate: rateWeight === 0 ? null : rateSum / rateWeight,
        averageDurationMs:
            durationWeight === 0 ? null : durationSum / durationWeight,
    }
}

/** The five commonest failure reasons across all buckets. */
export function topFailureReasons(
    buckets: readonly InsightBucket[],
    limit = 8
): { reason: string; count: number }[] {
    const counts = new Map<string, number>()
    for (const bucket of buckets) {
        for (const entry of bucket.failureReasons) {
            counts.set(
                entry.reason,
                (counts.get(entry.reason) ?? 0) + entry.count
            )
        }
    }
    return [...counts.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
        .slice(0, limit)
}

/** Hourly for a day or three, daily beyond: the same buckets the old Analytics asked for. */
export function granularityFor(range: '1d' | '3d' | '7d' | '30d' | '90d') {
    return range === '1d' || range === '3d'
        ? ('hour' as const)
        : ('day' as const)
}

const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const looksLikeId = (value: string): boolean => UUID.test(value)

// ── Queue ───────────────────────────────────────────────────────────────────

export const isRunningJob = (status: DeploymentQueueJob['status']): boolean =>
    status === 'claimed' || status === 'running'

/** A queued job whose `availableAt` has not arrived (a retry backoff), not a slot limit. */
export const isBlockedJob = (job: DeploymentQueueJob, now: number): boolean =>
    job.status === 'queued' && Date.parse(job.availableAt) > now

/** One queue row, with the names the screen can state (`null` where a source is missing). */
export function toQueueJob(
    job: DeploymentQueueJob,
    names: ReleaseNames
): ReleaseQueueJob {
    return {
        id: job.id,
        type: job.type,
        status: job.status,
        releaseId: job.payload.deploymentId ?? null,
        serviceId: job.payload.serviceId ?? null,
        serviceName: names.serviceName,
        projectId: names.projectId,
        projectName: names.projectName,
        environment: job.payload.environment ?? null,
        workerId: job.workerId,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        availableAt: iso(job.availableAt),
        lastHeartbeatAt:
            job.lastHeartbeatAt === null ? null : iso(job.lastHeartbeatAt),
        leaseExpiresAt:
            job.leaseExpiresAt === null ? null : iso(job.leaseExpiresAt),
        startedAt: job.startedAt === null ? null : iso(job.startedAt),
        completedAt: job.completedAt === null ? null : iso(job.completedAt),
        lastError: job.lastError,
        createdAt: iso(job.createdAt),
    }
}

/**
 * The per-project tally, busiest first. `waiting`, `running` and `blocked` partition the
 * in-flight jobs: a queued job is `blocked` until its `availableAt` arrives, then `waiting`.
 */
export function toQueueProjects(
    jobs: readonly DeploymentQueueJob[],
    projectIdOf: (job: DeploymentQueueJob) => string | null,
    nameOf: (projectId: string | null) => string | null,
    now: number,
    limitOf: (projectId: string) => number | null = () => null
): ReleaseQueueProject[] {
    const usage = new Map<string, ReleaseQueueProject>()
    for (const job of jobs) {
        const projectId = projectIdOf(job)
        const key = projectId ?? ''
        const limit = projectId === null ? null : limitOf(projectId)
        const entry = usage.get(key) ?? {
            projectId,
            name: nameOf(projectId),
            running: 0,
            waiting: 0,
            blocked: 0,
            ...(limit === null ? {} : { limit }),
        }
        if (isRunningJob(job.status)) entry.running += 1
        else if (job.status === 'queued') {
            if (isBlockedJob(job, now)) entry.blocked += 1
            else entry.waiting += 1
        }
        usage.set(key, entry)
    }
    return [...usage.values()].sort(
        (a, b) => b.running + b.waiting - (a.running + a.waiting)
    )
}
