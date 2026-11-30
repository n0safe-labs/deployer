import type { BackoffStrategy } from './model'

// ── Scheduled jobs (project) ────────────────────────────────────────────────

export type ConcurrencyPolicy = 'allow' | 'forbid' | 'replace'

export const CONCURRENCY_LABEL: Readonly<Record<ConcurrencyPolicy, string>> = {
    allow: 'Allow overlapping runs',
    forbid: 'Skip the run if one is still going',
    replace: 'Stop the old run and start the new one',
}

export type RunStatus = 'running' | 'success' | 'failed' | 'timed_out' | 'cancelled'
export type RunTrigger = 'scheduled' | 'manual'

export interface ScheduledJob {
    id: string
    projectId: string
    name: string
    /** The service the command runs in (its name; a real procedure would carry the id). */
    service: string
    command: string
    cron: string
    timezone: string
    timeoutSeconds: number
    retries: number
    concurrency: ConcurrencyPolicy
    enabled: boolean
    createdAt: string
}

export interface JobRun {
    id: string
    jobId: string
    projectId: string
    status: RunStatus
    trigger: RunTrigger
    /** ISO timestamp. */
    startedAt: string
    /** `null` while the run is going. */
    durationMs: number | null
    /** `null` while the run is going, or when it was stopped before it could exit. */
    exitCode: number | null
    attempt: number
}

/** A job with what the table needs from its history. */
export interface ScheduledJobRow extends ScheduledJob {
    lastRun: JobRun | null
    /** Durations of the latest finished runs, oldest first, for the sparkline. */
    durations: number[]
    running: boolean
}

export interface JobDraft {
    name: string
    service: string
    command: string
    cron: string
    timezone: string
    timeoutSeconds: number
    retries: number
    concurrency: ConcurrencyPolicy
}

// ── Background workers (project) ────────────────────────────────────────────

export interface WorkerRow {
    id: string
    name: string
    replicas: number
    /** Jobs waiting for this worker. Sample data until the runtime reports queue depth. */
    queueDepth: number
    /** Seconds the oldest waiting job has been there. */
    oldestJobSeconds: number
    processedPerMinute: number
    /** `real` when the service comes from the project; `sample` when the project has none. */
    source: 'real' | 'sample'
    depthTrend: number[]
}

// ── Deployment queue (releases) ─────────────────────────────────────────────

export interface QueueLimits {
    /** Builds running at once across the whole platform. */
    globalMax: number
    /** Builds running at once in one project. */
    perProject: number
}

export interface RetryPolicy {
    id: string
    label: string
    maxAttempts: number
    strategy: BackoffStrategy
    initialBackoffMs: number
    maxBackoffMs: number
    multiplier: number
    jitterRatio: number
    /** Error codes that are retried; empty means any error. */
    retryOn: string[]
    enabled: boolean
}

export interface DeadLetter {
    id: string
    service: string
    project: string
    environment: string
    /** What the runtime recorded when it gave up. */
    reason: string
    errorCode: string
    attempts: number
    maxAttempts: number
    policyId: string
    lastWorker: string
    /** ISO timestamp. */
    diedAt: string
}
