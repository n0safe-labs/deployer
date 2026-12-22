import type {
    RuntimeAppAuditOutcome,
    RuntimeAppProcessRecord,
    RuntimeAppTaskRecord,
    RuntimeJobAttemptRecord,
    RuntimeJobRecord,
    RuntimePortLeaseRecord,
    RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'

export const RUNTIME_APP_GC_DEFAULT_INTERVAL_MS = 900_000
export const RUNTIME_APP_GC_DEFAULT_BATCH_LIMIT = 100
export const RUNTIME_APP_GC_MAX_BATCH_LIMIT = 1000
export const RUNTIME_APP_GC_DEFAULT_MAX_BATCHES = 10
export const RUNTIME_APP_GC_DEFAULT_LEASE_MS = 60_000
export const RUNTIME_APP_GC_DEFAULT_EVENT_RETENTION_HOURS = 168
export const RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT = 5_000

export const RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY = 'process-engine'
export const RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY = 'node-admin-transport'
export const RUNTIME_APP_GC_STORE_DEPENDENCY = 'platform-database'
export const RUNTIME_APP_GC_LEASE_DEPENDENCY = 'gc-lease'
export const RUNTIME_APP_GC_LEASE_LOST_REASON = 'gc_lease_lost'

export const RUNTIME_APP_GC_PROCESS_ENGINE_MANUAL_PATH =
    'Verify the runtime tier has the Docker ProcessEnginePort mounted and reachable, then re-run runtime-app GC; orphan containers and port leases were not reclaimed.'
export const RUNTIME_APP_GC_NODE_ADMIN_MANUAL_PATH =
    'Mount NODE_AGENT_ADMIN_SOCKETS (JSON map of nodeId to admin socket path) or NODE_AGENT_ADMIN_SOCKET into the runtime service and retry; otherwise run the node-agent admin CLI on the node host.'
export const RUNTIME_APP_GC_STORE_MANUAL_PATH =
    'Apply migration 0327_runtime_app_gc_health_probes and verify the platform Postgres connection, then re-run runtime-app GC.'
export const RUNTIME_APP_GC_LEASE_MANUAL_PATH =
    'Verify no other runtime-app GC runner holds the global GC lease (or wait for it to finish), then re-run runtime-app GC; actions completed before the lease was lost were recorded and audited.'

export type RuntimeAppGcConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly batchLimit: number
    readonly maxBatches: number
    readonly leaseMs: number
    readonly eventRetentionHours: number
}

const trimmed = (value: string | undefined): string | undefined => {
    if (typeof value !== 'string') return undefined
    const next = value.trim()
    return next.length > 0 ? next : undefined
}

const positiveInt = (value: string | undefined, fallback: number): number => {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function resolveRuntimeAppGcConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppGcConfig {
    const enabledRaw = trimmed(env.RUNTIME_APP_GC_ENABLED)
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            env.RUNTIME_APP_GC_INTERVAL_MS,
            RUNTIME_APP_GC_DEFAULT_INTERVAL_MS
        ),
        batchLimit: Math.min(
            RUNTIME_APP_GC_MAX_BATCH_LIMIT,
            positiveInt(
                env.RUNTIME_APP_GC_BATCH_LIMIT,
                RUNTIME_APP_GC_DEFAULT_BATCH_LIMIT
            )
        ),
        maxBatches: positiveInt(
            env.RUNTIME_APP_GC_MAX_BATCHES,
            RUNTIME_APP_GC_DEFAULT_MAX_BATCHES
        ),
        leaseMs: positiveInt(
            env.RUNTIME_APP_GC_LEASE_MS,
            RUNTIME_APP_GC_DEFAULT_LEASE_MS
        ),
        eventRetentionHours: positiveInt(
            env.RUNTIME_APP_GC_EVENT_RETENTION_HOURS,
            RUNTIME_APP_GC_DEFAULT_EVENT_RETENTION_HOURS
        ),
    }
}

export type RuntimeAppGcTrigger = 'manual' | 'scheduled' | 'dry_run'
export type RuntimeAppGcRunStatus =
    'running' | 'succeeded' | 'partial' | 'failed' | 'refused'

export type RuntimeAppGcCounts = {
    readonly processesExpired: number
    readonly orphanContainersRemoved: number
    readonly jobsExpired: number
    readonly scheduleRunsReconciled: number
    readonly portLeasesExpired: number
    readonly tasksExpired: number
    readonly storageLeasesExpired: number
    readonly secretLeasesExpired: number
    readonly eventsPruned: number
    readonly batches: number
    readonly truncated: boolean
}

export function emptyRuntimeAppGcCounts(): RuntimeAppGcCounts {
    return {
        processesExpired: 0,
        orphanContainersRemoved: 0,
        jobsExpired: 0,
        scheduleRunsReconciled: 0,
        portLeasesExpired: 0,
        tasksExpired: 0,
        storageLeasesExpired: 0,
        secretLeasesExpired: 0,
        eventsPruned: 0,
        batches: 0,
        truncated: false,
    }
}

export type RuntimeAppGcRunRecord = {
    readonly id: string
    readonly trigger: RuntimeAppGcTrigger
    readonly status: RuntimeAppGcRunStatus
    readonly dryRun: boolean
    readonly cutoff: Date | null
    readonly processesExpired: number
    readonly orphanContainersRemoved: number
    readonly jobsExpired: number
    readonly scheduleRunsReconciled: number
    readonly portLeasesExpired: number
    readonly tasksExpired: number
    readonly storageLeasesExpired: number
    readonly secretLeasesExpired: number
    readonly eventsPruned: number
    readonly batches: number
    readonly truncated: boolean
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
    readonly details: Record<string, unknown>
    readonly actorId: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

export type RuntimeAppGcRunInsert = {
    readonly id?: string
    readonly trigger: RuntimeAppGcTrigger
    readonly status?: RuntimeAppGcRunStatus
    readonly dryRun: boolean
    readonly cutoff: Date | null
    readonly actorId?: string | null
    readonly startedAt: Date
    readonly details?: Record<string, unknown>
}

export type RuntimeAppGcRunFinish = {
    readonly id: string
    readonly status: Exclude<RuntimeAppGcRunStatus, 'running'>
    readonly counts: RuntimeAppGcCounts
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly error?: string | null
    readonly details?: Record<string, unknown>
    readonly finishedAt: Date
}

export type RuntimeAppGcStateRecord = {
    readonly id: string
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly lastRunAt: Date | null
    readonly updatedAt: Date
}

export type RuntimeAppGcAuditEvent = {
    readonly organizationId: string
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly environment?: string | null
    readonly serviceId?: string | null
    readonly deploymentId?: string | null
    readonly workloadId?: string | null
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: RuntimeAppAuditOutcome
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeAppStorageLeaseGcRow = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly bucketId: string
    readonly bucketName: string
    readonly accessKeyId: string
    readonly status: string
    readonly expiresAt: Date
}

export type RuntimeAppSecretLeaseGcRow = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly secretRef: string
    readonly action: string
    readonly status: string
    readonly expiresAt: Date
}

export type RuntimeAppScheduleRunOrphan = {
    readonly run: RuntimeScheduleRunRecord
    readonly job: Pick<RuntimeJobRecord, 'id' | 'status' | 'error'> | null
}

export type RuntimeAppJobAttemptExpiryRow = Pick<
    RuntimeJobAttemptRecord,
    'id' | 'jobId' | 'status'
>

export type RuntimeAppGcCandidates = {
    readonly processes: readonly string[]
    readonly orphanContainers: readonly string[]
    readonly jobs: readonly string[]
    readonly scheduleRuns: readonly string[]
    readonly portLeases: readonly string[]
    readonly tasks: readonly string[]
    readonly storageLeases: readonly string[]
    readonly secretLeases: readonly string[]
}

export type RuntimeAppGcEstimate = {
    readonly run: RuntimeAppGcRunRecord
    readonly counts: RuntimeAppGcCounts
    readonly candidates: RuntimeAppGcCandidates
    readonly truncated: boolean
}

export type RuntimeAppGcDependencyFailure = {
    readonly reason: string
    readonly dependency: string
    readonly manualPath?: string
    readonly resourceId?: string | null
    readonly details?: Record<string, unknown>
}

export function isExpiredAt(expiresAt: Date | null, now: Date): boolean {
    return expiresAt !== null && expiresAt.getTime() <= now.getTime()
}

export function isActiveProcessStatus(status: string): boolean {
    return status === 'starting' || status === 'running'
}

export function isProcessOwnerAlive(
    row: Pick<RuntimeAppProcessRecord, 'status' | 'expiresAt'> | null,
    now: Date
): boolean {
    if (row === null) return false
    if (!isActiveProcessStatus(row.status)) return false
    return row.expiresAt === null || row.expiresAt.getTime() > now.getTime()
}

export function gcEventCutoff(now: Date, retentionHours: number): Date {
    const hours =
        Number.isFinite(retentionHours) && retentionHours > 0
            ? retentionHours
            : RUNTIME_APP_GC_DEFAULT_EVENT_RETENTION_HOURS
    return new Date(now.getTime() - hours * 60 * 60 * 1000)
}

export function isExternalScheduleRun(
    run: Pick<
        RuntimeScheduleRunRecord,
        'externalProvider' | 'externalName' | 'externalUid'
    >
): boolean {
    return (
        (run.externalProvider ?? null) !== null ||
        (run.externalName ?? null) !== null ||
        (run.externalUid ?? null) !== null
    )
}

export function scheduleRunReconciliation(entry: RuntimeAppScheduleRunOrphan): {
    readonly status: 'succeeded' | 'failed'
    readonly error: string | null
} {
    const job = entry.job
    if (job === null) {
        return { status: 'failed', error: 'job_missing' }
    }
    if (job.status === 'completed') {
        return { status: 'succeeded', error: null }
    }
    if (job.status === 'failed') {
        return { status: 'failed', error: job.error ?? 'job_terminal' }
    }
    if (job.status === 'cancelled') {
        return { status: 'failed', error: job.error ?? 'job_terminal' }
    }
    return { status: 'failed', error: 'job_missing' }
}

export function boundedBatchLimit(value: number | undefined): number {
    if (
        value === undefined ||
        !Number.isFinite(value) ||
        !Number.isSafeInteger(Math.trunc(value)) ||
        Math.trunc(value) < 1
    ) {
        return RUNTIME_APP_GC_DEFAULT_BATCH_LIMIT
    }
    return Math.min(RUNTIME_APP_GC_MAX_BATCH_LIMIT, Math.trunc(value))
}

export function boundedMaxBatches(value: number | undefined): number {
    if (
        value === undefined ||
        !Number.isFinite(value) ||
        !Number.isSafeInteger(Math.trunc(value)) ||
        Math.trunc(value) < 1
    ) {
        return RUNTIME_APP_GC_DEFAULT_MAX_BATCHES
    }
    return Math.min(100, Math.trunc(value))
}

export function firstSorted<T extends string>(values: readonly T[]): T[] {
    return [...values].sort()
}

export type RuntimeAppGcPortLeaseProbeDecision =
    | {
          readonly action: 'expire'
          readonly reason: string
          readonly conflict: boolean
      }
    | {
          readonly action: 'skip'
          readonly reason: string
          readonly dependency: string | null
      }

export function decidePortLeaseAfterProbes(input: {
    readonly ownerAlive: boolean
    readonly conflict: boolean | null
}): RuntimeAppGcPortLeaseProbeDecision {
    if (input.ownerAlive) {
        return { action: 'skip', reason: 'owner_alive', dependency: null }
    }
    if (input.conflict === null) {
        return {
            action: 'skip',
            reason: 'port_conflict_probe_unavailable',
            dependency: RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
        }
    }
    return {
        action: 'expire',
        reason: input.conflict ? 'owner_dead_conflict' : 'ttl_expired',
        conflict: input.conflict,
    }
}

export function activeLeaseOwnerRow(
    lease: Pick<RuntimePortLeaseRecord, 'processId'>,
    process: Pick<RuntimeAppProcessRecord, 'status' | 'expiresAt'> | null,
    now: Date
): boolean {
    if (lease.processId === null) return false
    return isProcessOwnerAlive(process, now)
}

export function taskTtlExpired(
    task: Pick<RuntimeAppTaskRecord, 'status' | 'expiresAt'>,
    now: Date
): boolean {
    return (
        (task.status === 'pending' || task.status === 'running') &&
        isExpiredAt(task.expiresAt, now)
    )
}

export function jobTtlExpired(
    job: Pick<RuntimeJobRecord, 'status' | 'expiresAt'>,
    now: Date
): boolean {
    return (
        (job.status === 'queued' || job.status === 'leased') &&
        job.expiresAt.getTime() <= now.getTime()
    )
}
