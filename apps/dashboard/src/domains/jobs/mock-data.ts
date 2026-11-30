/**
 * Sample data for Jobs and the deployment queue.
 *
 * The runtime has a queue (jobs, claim, heartbeat, dead letter, replay, retry policies) that the
 * bff does not expose yet, and the dashboard has no scheduled jobs. What lives here stands in for
 * those procedures; `hooks.ts` is the only file that reads it, so swapping to real is a change of
 * each hook's body.
 */

import { hexId, int, pick, rng } from '@/mocks/random'
import { createStore, nextId } from '@/mocks/store'

import { estimateWaitMs, nextRuns, queuePosition } from './model'
import type {
    DeadLetter,
    JobDraft,
    JobRun,
    QueueLimits,
    RetryPolicy,
    RunStatus,
    ScheduledJob,
    ScheduledJobRow,
} from './types'

import type { LogLine } from '@deployer/ui/dashboard'
import type { ReleaseRow } from '@deployer/bff-contracts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// ── Scheduled jobs ──────────────────────────────────────────────────────────

export const jobsStore = createStore<ScheduledJob[]>(() => [])
export const runsStore = createStore<JobRun[]>(() => [])
const seededProjects = new Set<string>()

interface JobSeed {
    name: string
    service: string
    command: string
    cron: string
    timezone: string
    timeoutSeconds: number
    retries: number
    concurrency: ScheduledJob['concurrency']
    enabled: boolean
}

const JOB_SEEDS: readonly JobSeed[] = [
    {
        name: 'Nightly database backup',
        service: 'api',
        command: 'pnpm run db:backup --upload s3://backups/nightly',
        cron: '0 3 * * *',
        timezone: 'UTC',
        timeoutSeconds: 1800,
        retries: 2,
        concurrency: 'forbid',
        enabled: true,
    },
    {
        name: 'Send invoice emails',
        service: 'worker',
        command: 'node dist/jobs/send-invoices.js',
        cron: '*/15 * * * *',
        timezone: 'UTC',
        timeoutSeconds: 600,
        retries: 1,
        concurrency: 'forbid',
        enabled: true,
    },
    {
        name: 'Weekly usage report',
        service: 'api',
        command: 'node dist/jobs/usage-report.js --range 7d',
        cron: '0 8 * * 1',
        timezone: 'Europe/Paris',
        timeoutSeconds: 900,
        retries: 0,
        concurrency: 'allow',
        enabled: true,
    },
    {
        name: 'Clear expired sessions',
        service: 'api',
        command: 'node dist/jobs/prune-sessions.js',
        cron: '0 * * * *',
        timezone: 'UTC',
        timeoutSeconds: 120,
        retries: 0,
        concurrency: 'replace',
        enabled: false,
    },
    {
        name: 'Rebuild search index',
        service: 'worker',
        command: 'node dist/jobs/reindex.js',
        cron: '30 2 * * 0',
        timezone: 'UTC',
        timeoutSeconds: 3600,
        retries: 1,
        concurrency: 'forbid',
        enabled: true,
    },
]

function seedRuns(job: ScheduledJob, now: number): JobRun[] {
    const random = rng(`${job.id}:runs`)
    const upcoming = nextRuns(job.cron, now, 2, job.timezone)
    const first = upcoming[0] ?? now + DAY
    const gap = upcoming.length === 2 ? (upcoming[1] ?? first + DAY) - first : DAY
    const runs: JobRun[] = []
    for (let index = 1; index <= 14; index += 1) {
        const startedAt = first - index * gap
        const roll = random()
        let status: RunStatus = 'success'
        let exitCode: number | null = 0
        let durationMs = int(random, 1_800, Math.max(2_500, Math.min(job.timeoutSeconds * 400, 600_000)))
        if (roll < 0.1) {
            status = 'failed'
            exitCode = pick(random, [1, 2, 137] as const)
            durationMs = Math.round(durationMs * 0.4)
        } else if (roll < 0.14) {
            status = 'timed_out'
            exitCode = null
            durationMs = job.timeoutSeconds * 1000
        }
        runs.push({
            id: `run-${hexId(`${job.id}:${String(index)}`, 8)}`,
            jobId: job.id,
            projectId: job.projectId,
            status,
            trigger: 'scheduled',
            startedAt: new Date(startedAt).toISOString(),
            durationMs,
            exitCode,
            attempt: 1,
        })
    }
    return runs
}

/** Fills the stores with a project's sample jobs the first time that project is read. */
export function ensureJobsSeed(projectId: string): void {
    if (seededProjects.has(projectId)) return
    seededProjects.add(projectId)
    const now = Date.now()
    const jobs: ScheduledJob[] = JOB_SEEDS.map((seed, index) => ({
        ...seed,
        id: `job-${hexId(`${projectId}:${String(index)}`, 8)}`,
        projectId,
        createdAt: new Date(now - (30 + index * 9) * DAY).toISOString(),
    }))
    jobsStore.update((all) => [...all, ...jobs])
    runsStore.update((all) => [...all, ...jobs.flatMap((job) => seedRuns(job, now))])
}

export function buildJobRows(projectId: string): ScheduledJobRow[] {
    ensureJobsSeed(projectId)
    const runs = runsStore.get().filter((run) => run.projectId === projectId)
    return jobsStore
        .get()
        .filter((job) => job.projectId === projectId)
        .map((job) => {
            const own = runs
                .filter((run) => run.jobId === job.id)
                .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
            const finished = own.filter((run) => run.durationMs !== null).slice(0, 14)
            return {
                ...job,
                lastRun: own[0] ?? null,
                durations: finished.map((run) => run.durationMs ?? 0).reverse(),
                running: own.some((run) => run.status === 'running'),
            }
        })
}

export function buildRuns(projectId: string, jobId: string | null): JobRun[] {
    ensureJobsSeed(projectId)
    return runsStore
        .get()
        .filter((run) => run.projectId === projectId && (jobId === null || run.jobId === jobId))
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
}

export function createJob(projectId: string, draft: JobDraft): ScheduledJob {
    ensureJobsSeed(projectId)
    const job: ScheduledJob = {
        ...draft,
        id: nextId('job'),
        projectId,
        enabled: true,
        createdAt: new Date().toISOString(),
    }
    jobsStore.update((all) => [...all, job])
    return job
}

export function updateJob(jobId: string, draft: JobDraft): void {
    jobsStore.update((all) => all.map((job) => (job.id === jobId ? { ...job, ...draft } : job)))
}

export function setJobEnabled(jobId: string, enabled: boolean): void {
    jobsStore.update((all) => all.map((job) => (job.id === jobId ? { ...job, enabled } : job)))
}

export function deleteJob(jobId: string): void {
    jobsStore.update((all) => all.filter((job) => job.id !== jobId))
    runsStore.update((all) => all.filter((run) => run.jobId !== jobId))
}

/** Starts a manual run. Throws when the job forbids overlap and one is going. */
export function startRun(jobId: string): JobRun {
    const job = jobsStore.get().find((item) => item.id === jobId)
    if (job === undefined) throw new Error('That job no longer exists. Reload the list and try again.')
    const going = runsStore.get().filter((run) => run.jobId === jobId && run.status === 'running')
    if (going.length > 0 && job.concurrency === 'forbid') {
        throw new Error('A run is still going and this job skips overlapping runs. Wait for it to finish, or change the concurrency policy.')
    }
    if (going.length > 0 && job.concurrency === 'replace') {
        runsStore.update((all) =>
            all.map((run): JobRun =>
                run.jobId === jobId && run.status === 'running'
                    ? { ...run, status: 'cancelled', durationMs: Date.now() - Date.parse(run.startedAt) }
                    : run
            )
        )
    }
    const run: JobRun = {
        id: nextId('run'),
        jobId,
        projectId: job.projectId,
        status: 'running',
        trigger: 'manual',
        startedAt: new Date().toISOString(),
        durationMs: null,
        exitCode: null,
        attempt: 1,
    }
    runsStore.update((all) => [run, ...all])
    return run
}

/** Settles a manual run a few seconds later, the way a real one would. */
export function finishRun(runId: string): void {
    runsStore.update((all) =>
        all.map((run): JobRun => {
            if (run.id !== runId || run.status !== 'running') return run
            const random = rng(`${runId}:end`)
            const failed = random() < 0.15
            return {
                ...run,
                status: failed ? 'failed' : 'success',
                durationMs: Date.now() - Date.parse(run.startedAt),
                exitCode: failed ? 1 : 0,
            }
        })
    )
}

/** Deterministic output for a run, shaped by what it did. */
export function runLogLines(run: JobRun, job: ScheduledJob | undefined): LogLine[] {
    const random = rng(`${run.id}:log`)
    const stamp = (offsetMs: number) => new Date(Date.parse(run.startedAt) + offsetMs).toISOString().slice(11, 23)
    const lines: LogLine[] = []
    let at = 0
    const push = (text: string, level?: LogLine['level']) => {
        at += int(random, 20, 900)
        lines.push({ id: lines.length, at: stamp(at), text, ...(level === undefined ? {} : { level }) })
    }
    push(`starting ${job?.command ?? 'job command'}`, 'info')
    push(`run ${run.id} (${run.trigger}), attempt ${String(run.attempt)}`, 'info')
    push('connecting to the service container', 'debug')
    push(`loaded configuration for ${job?.service ?? 'service'}`, 'info')
    const steps = int(random, 3, 6)
    for (let index = 1; index <= steps; index += 1) {
        push(`step ${String(index)} of ${String(steps)}: processed ${String(int(random, 40, 4000))} records`, 'info')
    }
    if (run.status === 'running') {
        push('still working, no exit yet', 'info')
    } else if (run.status === 'failed') {
        push('connection to the database was reset by peer', 'error')
        push(`exited with code ${String(run.exitCode ?? 1)}`, 'error')
    } else if (run.status === 'timed_out') {
        push(`no exit after ${String(job?.timeoutSeconds ?? 0)} s, stopping the run`, 'warn')
        push('killed by the scheduler (timeout)', 'error')
    } else if (run.status === 'cancelled') {
        push('stopped because a newer run replaced this one', 'warn')
    } else {
        push('done, exited with code 0', 'info')
    }
    return lines
}

// ── Background workers ──────────────────────────────────────────────────────

export const replicaOverrides = createStore<Record<string, number>>(() => ({}))

export const SAMPLE_WORKERS: readonly { id: string; name: string; replicas: number }[] = [
    { id: 'sample-queue-consumer', name: 'queue-consumer', replicas: 3 },
    { id: 'sample-email-sender', name: 'email-sender', replicas: 1 },
]

// ── Deployment queue ────────────────────────────────────────────────────────

export const limitsStore = createStore<QueueLimits>(() => ({ globalMax: 4, perProject: 2 }))

export const policiesStore = createStore<RetryPolicy[]>(() => [
    {
        id: 'default',
        label: 'Default',
        maxAttempts: 3,
        strategy: 'exponential_jitter',
        initialBackoffMs: 10_000,
        maxBackoffMs: 300_000,
        multiplier: 2,
        jitterRatio: 0.2,
        retryOn: ['BUILD_TIMEOUT', 'WORKER_LOST', 'REGISTRY_UNAVAILABLE'],
        enabled: true,
    },
    {
        id: 'production',
        label: 'Production deploys',
        maxAttempts: 5,
        strategy: 'exponential',
        initialBackoffMs: 30_000,
        maxBackoffMs: 900_000,
        multiplier: 2,
        jitterRatio: 0,
        retryOn: ['WORKER_LOST', 'NODE_UNREACHABLE'],
        enabled: true,
    },
    {
        id: 'preview',
        label: 'Preview builds',
        maxAttempts: 1,
        strategy: 'fixed',
        initialBackoffMs: 5_000,
        maxBackoffMs: 5_000,
        multiplier: 1,
        jitterRatio: 0,
        retryOn: [],
        enabled: true,
    },
    {
        id: 'migrations',
        label: 'Database migrations',
        maxAttempts: 2,
        strategy: 'linear',
        initialBackoffMs: 60_000,
        maxBackoffMs: 180_000,
        multiplier: 1,
        jitterRatio: 0,
        retryOn: ['LOCK_TIMEOUT'],
        enabled: false,
    },
])

export const deadLettersStore = createStore<DeadLetter[]>(() => {
    const now = Date.now()
    const row = (
        seed: string,
        service: string,
        project: string,
        environment: string,
        errorCode: string,
        reason: string,
        attempts: number,
        policyId: string,
        hoursAgo: number
    ): DeadLetter => ({
        id: `dlq-${hexId(seed, 8)}`,
        service,
        project,
        environment,
        errorCode,
        reason,
        attempts,
        maxAttempts: policyId === 'production' ? 5 : policyId === 'preview' ? 1 : 3,
        policyId,
        lastWorker: `builder-${String(int(rng(seed), 1, 4))}`,
        diedAt: new Date(now - hoursAgo * HOUR).toISOString(),
    })
    return [
        row('d1', 'api', 'storefront', 'production', 'REGISTRY_UNAVAILABLE', 'Pushing the image to registry.internal timed out on every attempt.', 5, 'production', 3),
        row('d2', 'web', 'storefront', 'staging', 'BUILD_TIMEOUT', 'The build ran past its 20 minute limit while installing dependencies.', 3, 'default', 9),
        row('d3', 'worker', 'billing', 'production', 'WORKER_LOST', 'The builder stopped sending heartbeats and was presumed lost.', 5, 'production', 26),
        row('d4', 'docs', 'handbook', 'preview', 'BUILD_FAILED', 'Build exited with code 1: type check failed in 4 files.', 1, 'preview', 31),
        row('d5', 'api', 'billing', 'staging', 'NODE_UNREACHABLE', 'The target node did not answer the rollout request.', 3, 'default', 52),
    ]
})

export const AVERAGE_BUILD_MS = 95_000

export interface QueueEntry {
    release: ReleaseRow
    state: 'queued' | 'running'
    /** 1-based place in line; null while running. */
    position: number | null
    worker: string | null
    heartbeatAgeMs: number | null
    attempt: number
    maxAttempts: number
    policy: RetryPolicy
    /** Estimated wait for a queued job; null when it cannot be told. */
    etaMs: number | null
    /** Why a queued job is not running yet. */
    blockedBy: 'global' | 'project' | null
}

export interface ProjectUsage {
    key: string
    name: string
    running: number
    queued: number
}

export interface QueueSnapshot {
    entries: QueueEntry[]
    running: number
    queued: number
    projects: ProjectUsage[]
}

export function policyIdFor(environment: string): string {
    if (environment === 'production') return 'production'
    if (environment === 'preview') return 'preview'
    return 'default'
}

/** Joins the real releases in flight with the queue internals the bff does not expose yet. */
export function buildQueueSnapshot(
    releases: readonly ReleaseRow[],
    policies: readonly RetryPolicy[],
    limits: QueueLimits,
    now: number
): QueueSnapshot {
    const runningRows = releases.filter((r) => r.status === 'building' || r.status === 'deploying')
    const waitingRows = releases.filter((r) => r.status === 'queued')
    const fallback = policies[0]
    const projectRunning = new Map<string, number>()
    for (const row of runningRows) {
        const key = row.projectId ?? 'unknown'
        projectRunning.set(key, (projectRunning.get(key) ?? 0) + 1)
    }

    const policyFor = (release: ReleaseRow): RetryPolicy => {
        const wanted = policyIdFor(release.environment)
        const found = policies.find((p) => p.id === wanted) ?? fallback
        return (
            found ?? {
                id: 'default', label: 'Default', maxAttempts: 1, strategy: 'fixed', initialBackoffMs: 0,
                maxBackoffMs: 0, multiplier: 1, jitterRatio: 0, retryOn: [], enabled: true,
            }
        )
    }
    const attemptFor = (release: ReleaseRow, policy: RetryPolicy): number =>
        rng(`${release.id}:attempt`)() < 0.2 ? Math.min(2, policy.maxAttempts) : 1

    const running: QueueEntry[] = runningRows
        .map((release) => {
            const policy = policyFor(release)
            const random = rng(`${release.id}:hb:${String(Math.floor(now / 5000))}`)
            const slow = rng(`${release.id}:slow`)() < 0.1
            return {
                release,
                state: 'running' as const,
                position: null,
                worker: `builder-${String(int(rng(`${release.id}:worker`), 1, Math.max(2, limits.globalMax)))}`,
                heartbeatAgeMs: slow ? int(random, 20_000, 40_000) : int(random, 1_000, 14_000),
                attempt: attemptFor(release, policy),
                maxAttempts: policy.maxAttempts,
                policy,
                etaMs: null,
                blockedBy: null,
            }
        })
        .sort((a, b) => Date.parse(a.release.createdAt) - Date.parse(b.release.createdAt))

    const waiting: QueueEntry[] = waitingRows
        .map((release) => {
            const policy = policyFor(release)
            const position = queuePosition(waitingRows, release.id)
            const key = release.projectId ?? 'unknown'
            const blockedBy: QueueEntry['blockedBy'] =
                runningRows.length >= limits.globalMax
                    ? 'global'
                    : (projectRunning.get(key) ?? 0) >= limits.perProject
                      ? 'project'
                      : null
            return {
                release,
                state: 'queued' as const,
                position,
                worker: null,
                heartbeatAgeMs: null,
                attempt: attemptFor(release, policy),
                maxAttempts: policy.maxAttempts,
                policy,
                etaMs:
                    position === null
                        ? null
                        : estimateWaitMs({
                              position,
                              running: runningRows.length,
                              limit: limits.globalMax,
                              averageMs: AVERAGE_BUILD_MS,
                          }),
                blockedBy,
            }
        })
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))

    const usage = new Map<string, ProjectUsage>()
    for (const entry of [...running, ...waiting]) {
        const key = entry.release.projectId ?? 'unknown'
        const current = usage.get(key) ?? {
            key,
            name: entry.release.projectName ?? 'Unknown project',
            running: 0,
            queued: 0,
        }
        if (entry.state === 'running') current.running += 1
        else current.queued += 1
        usage.set(key, current)
    }

    return {
        entries: [...running, ...waiting],
        running: running.length,
        queued: waiting.length,
        projects: [...usage.values()].sort((a, b) => b.running + b.queued - (a.running + a.queued)),
    }
}
