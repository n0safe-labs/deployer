import type { ScheduleSpec } from '@deployer/capabilities'
import type {
    JobQueueScheduleKind,
    JobQueueStatus,
} from '@deployer/jobs-contracts'

export const DEFAULT_LEASE_DURATION_SEC = 60
export const DEFAULT_RETRY_DELAY_MS = 1000
export const MAX_RETRY_DELAY_MS = 300_000
export const TERMINAL_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
export const PRUNE_BATCH_SIZE = 500
export const MAINTENANCE_INTERVAL_MS = 5000

const TERMINAL_STATUSES: ReadonlySet<JobQueueStatus> = new Set([
    'succeeded',
    'failed',
    'cancelled',
    'dead_lettered',
])

/** Exponential retry delay for the attempt that just failed (attempts already incremented at claim). */
export function exponentialBackoffMs(
    attempts: number,
    overrideMs?: number
): number {
    if (overrideMs !== undefined) return overrideMs
    const exponent = Math.max(0, attempts - 1)
    return Math.min(MAX_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS * 2 ** exponent)
}

/** Deterministic job idempotency key for one scheduled occurrence. */
export function scheduleIdempotencyKey(
    scheduleId: string,
    scheduledFor: Date
): string {
    return `schedule:${scheduleId}:${scheduledFor.toISOString()}`
}

/** Map a persisted schedule row onto the pure scheduler spec. */
export function toScheduleSpec(
    kind: JobQueueScheduleKind,
    expression: string,
    timezone?: string | null
): ScheduleSpec {
    if (kind === 'interval') return { kind, expression }
    return timezone === undefined || timezone === null
        ? { kind, expression }
        : { kind, expression, timezone }
}

/** Whether a job status is final and no longer claimable. */
export function isTerminalStatus(status: JobQueueStatus): boolean {
    return TERMINAL_STATUSES.has(status)
}
