import { randomUUID } from 'node:crypto'

import {
    RUNTIME_EVENT_LIFECYCLE_TAIL_DEFAULT,
    RUNTIME_PROCESS_EXEC_DEFAULT_MAX_OUTPUT_BYTES,
    RUNTIME_PROCESS_TASK_OUTPUT_DEFAULT_BYTES,
    RUNTIME_PROCESS_TTL_DEFAULT_SECONDS,
    RUNTIME_SCHEDULE_RUNS_LIMIT_DEFAULT,
    type RuntimeProcessLogLine,
    runtimeProcessStatusSchema,
    runtimeEventCategorySchema,
    runtimeEventSourceSchema,
    type RuntimeJob,
    runtimeScheduleKindSchema,
    runtimeScheduleOverlapSchema,
    runtimeSchedulePlacementSchema,
    type RuntimeScheduleRun,
    runtimeScheduleRunStatusSchema,
    runtimeScheduleTriggerSchema,
    runtimeScheduleActorTypeSchema,
    runtimeProcessTaskStatusSchema,
    type RuntimeProcessTask,
    type RuntimeProcess,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { z } from 'zod/v4'
import { parseCron, parseInterval, nextRunAt } from '@deployer/capabilities'

import { canonicalJson, sha256Hex } from './runtime-app.model'

export { canonicalJson, sha256Hex } from './runtime-app.model'
import { redactLogText } from './runtime-app.observability'

export type RuntimeProcessStatus = z.infer<typeof runtimeProcessStatusSchema>
export type RuntimeEventCategory = z.infer<typeof runtimeEventCategorySchema>
export type RuntimeEventSource = z.infer<typeof runtimeEventSourceSchema>
export type RuntimeScheduleKind = z.infer<typeof runtimeScheduleKindSchema>
export type RuntimeScheduleOverlap = z.infer<
    typeof runtimeScheduleOverlapSchema
>
export type RuntimeSchedulePlacement = z.infer<
    typeof runtimeSchedulePlacementSchema
>
export type RuntimeScheduleRunStatus = z.infer<
    typeof runtimeScheduleRunStatusSchema
>
export type RuntimeScheduleTrigger = z.infer<
    typeof runtimeScheduleTriggerSchema
>
export type RuntimeScheduleActorType = z.infer<
    typeof runtimeScheduleActorTypeSchema
>
export type RuntimeProcessTaskStatus = z.infer<
    typeof runtimeProcessTaskStatusSchema
>

// ─── constants ──────────────────────────────────────────────────────────────

export const RUNTIME_APP_PROCESS_DEFAULT_POLICY = {
    maxChildren: 8,
    createRateLimitPerMinute: 10,
    killSwitch: false,
    execEnabled: true,
    execRequiresApproval: false,
    taskCommandAllowlist: null as string[] | null,
    maxCpuNano: 1_000_000_000,
    maxMemoryBytes: 536_870_912,
} as const

export const RUNTIME_PROCESS_DEFAULT_PIDS_LIMIT = 256
export const RUNTIME_PROCESS_DEFAULT_DISK_BYTES = 1_073_741_824
export type RuntimeProcessLogConfig = {
    readonly driver: 'json-file'
    readonly maxSize: string
    readonly maxFile: number
}

export const RUNTIME_PROCESS_DEFAULT_LOG_CONFIG: RuntimeProcessLogConfig = {
    driver: 'json-file',
    maxSize: '10m',
    maxFile: 3,
}
export const RUNTIME_PROCESS_TMPFS_SIZE_BYTES = 67_108_864
export const RUNTIME_PROCESS_USER = '1000:1000'
export const RUNTIME_PROCESS_EXEC_USER = '1000:1000'
export const RUNTIME_PROCESS_CREATE_RATE_WINDOW_MS = 60_000
export const RUNTIME_PROCESS_CONTAINER_PREFIX = 'deployer-app-'
export const RUNTIME_APP_EVENT_RETENTION_HOURS = 24 * 7
export const RUNTIME_APP_TASK_DEFAULT_ALLOWLIST = [
    'sh',
    'bash',
    'echo',
    'node',
    'bun',
    'python',
    'python3',
] as const
export const RUNTIME_JOB_LEASE_DEFAULT_MS = 30_000
export const RUNTIME_SCHEDULE_DEFAULT_WORKLOAD_TTL_SECONDS = 3600
export const RUNTIME_SCHEDULE_JOB_TIMEOUT_MS = 30_000
export const RUNTIME_SCHEDULE_DISPATCH_LEASE_DEFAULT_MS = 30_000
export const RUNTIME_SCHEDULE_DISPATCH_BATCH_DEFAULT = 100
export const RUNTIME_SCHEDULE_DISPATCH_BATCH_MAX = 1000
export const RUNTIME_SCHEDULE_EXTERNAL_TTL_MAX_SECONDS = 86_400
export const RUNTIME_SCHEDULE_MISSED_WINDOW_REASON = 'missed_window'
export const RUNTIME_SCHEDULE_OVERLAP_SKIP_REASON = 'overlap_skip'

export const PROCESS_DIGEST_IMAGE_PATTERN = /^[^\s@]+@sha256:[0-9a-f]{64}$/
export const PROCESS_OWNERSHIP_LABEL_KEYS = [
    'deployer.managed',
    'deployer.managed_reason',
    'deployer.child',
    'deployer.workload_id',
    'deployer.project_id',
    'deployer.service_id',
    'deployer.environment',
    'deployer.deployment_id',
    'deployer.organization_id',
] as const

export const RUNTIME_G04_EVENT_CHANNEL = 'deployer_runtime_app_events_changes'
export const RUNTIME_G04_JOBS_CHANNEL = 'deployer_runtime_jobs_changes'

// ─── records (mirrors of persisted rows, Dates kept) ─────────────────────────

export type RuntimeAppProcessPolicy = {
    readonly maxChildren: number
    readonly createRateLimitPerMinute: number
    readonly killSwitch: boolean
    readonly execEnabled: boolean
    readonly execRequiresApproval: boolean
    readonly taskCommandAllowlist: string[] | null
    readonly maxCpuNano: number
    readonly maxMemoryBytes: number
}

export type RuntimeAppProcessRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string
    readonly name: string
    readonly image: string
    readonly imageDigest: string
    readonly command: string[]
    readonly spec: HardenedProcessSpec
    readonly ownershipLabels: Record<string, string>
    readonly status: RuntimeProcessStatus
    readonly containerId: string | null
    readonly exitCode: number | null
    readonly restartCount: number
    readonly pidsLimit: number
    readonly memoryBytes: number
    readonly nanoCpus: number
    readonly diskBytes: number
    readonly logConfig: RuntimeProcessLogConfig
    readonly lastError: string | null
    readonly stoppedAt: Date | null
    readonly expiresAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppProcessInsert = RuntimeAppProcessRecord

export type RuntimeAppTaskRecord = {
    readonly taskId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string | null
    readonly image: string
    readonly imageDigest: string
    readonly command: string[]
    readonly commandDigest: string
    readonly status: RuntimeProcessTaskStatus
    readonly exitCode: number | null
    readonly output: string
    readonly outputTruncated: boolean
    readonly timedOut: boolean
    readonly timeoutMs: number
    readonly ttlSeconds: number
    readonly maxOutputBytes: number
    readonly containerId: string | null
    readonly error: string | null
    readonly startedAt: Date | null
    readonly finishedAt: Date | null
    readonly expiresAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimePortLeaseRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string
    readonly processId: string | null
    readonly port: number
    readonly protocol: 'tcp' | 'udp'
    readonly status: 'active' | 'released' | 'expired'
    readonly reason: string | null
    readonly releasedAt: Date | null
    readonly expiresAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeJobRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string | null
    readonly name: string
    readonly payload: Record<string, unknown>
    readonly idempotencyKey: string | null
    readonly status: RuntimeJob['status']
    readonly attempts: number
    readonly maxAttempts: number
    readonly timeoutMs: number
    readonly ttlSeconds: number
    readonly runAt: Date
    readonly expiresAt: Date
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly heartbeatAt: Date | null
    readonly result: unknown | null
    readonly error: string | null
    readonly cancelledAt: Date | null
    readonly completedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeJobAttemptRecord = {
    readonly id: string
    readonly jobId: string
    readonly organizationId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly attemptNumber: number
    readonly workerId: string
    readonly status: 'leased' | 'completed' | 'failed' | 'expired' | 'stale'
    readonly leasedAt: Date
    readonly heartbeatAt: Date | null
    readonly leaseExpiresAt: Date
    readonly finishedAt: Date | null
    readonly result: unknown | null
    readonly error: string | null
    readonly createdAt: Date
}

export type RuntimeScheduleRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly name: string
    readonly description: string | null
    readonly kind: RuntimeScheduleKind
    readonly expression: string
    readonly timezone: string | null
    readonly overlap: RuntimeScheduleOverlap
    readonly command: string[]
    readonly placement: RuntimeSchedulePlacement
    readonly enabled: boolean
    readonly rowVersion: number
    readonly pausedAt: Date | null
    readonly pausedBy: string | null
    readonly lastRunAt: Date | null
    readonly nextRunAt: Date | null
    readonly runCount: number
    readonly dispatchLeaseOwner: string | null
    readonly dispatchLeaseExpiresAt: Date | null
    readonly externalClusterId: string
    readonly externalNamespace: string
    readonly externalDatacenter: string
    readonly externalJobName: string
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeScheduleExternalProvider = 'kubernetes' | 'nomad'
export type RuntimeScheduleExternalStatus =
    | 'pending'
    | 'provisioned'
    | 'active'
    | 'suspended'
    | 'failed'
    | 'deleted'
    | 'unknown'

export type RuntimeScheduleRunRecord = {
    readonly id: string
    readonly scheduleId: string
    readonly organizationId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly trigger: RuntimeScheduleTrigger
    readonly actorType: RuntimeScheduleActorType
    readonly actorId: string | null
    readonly status: RuntimeScheduleRunStatus
    readonly jobId: string | null
    readonly scheduledFor: Date | null
    readonly startedAt: Date | null
    readonly finishedAt: Date | null
    readonly error: string | null
    readonly externalProvider?: RuntimeScheduleExternalProvider | null
    readonly externalClusterId?: string
    readonly externalNamespace?: string
    readonly externalName?: string | null
    readonly externalUid?: string | null
    readonly externalStatus?: RuntimeScheduleExternalStatus | null
    readonly specHash?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppEventRecord = {
    readonly sequence: number
    readonly eventId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string | null
    readonly nodeId: string | null
    readonly type: string
    readonly category: RuntimeEventCategory
    readonly source: RuntimeEventSource
    readonly payload: Record<string, unknown>
    readonly publishedAt: Date
    readonly createdAt: Date
}

export type RuntimeEventScope = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string | null
    readonly nodeId?: string | null
}

export type RuntimeAppAuditOutcome = 'allowed' | 'denied' | 'failed'

export type RuntimeAppG04AuditEvent = {
    readonly claims: Pick<
        WorkloadAssertionClaims,
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'environment'
        | 'serviceId'
        | 'deploymentId'
        | 'sub'
        | 'requestId'
        | 'traceparent'
    >
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: RuntimeAppAuditOutcome
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeAppG04ConfigShape = {
    /**
     * @deprecated Legacy env toggle kept for sidecar hardening compatibility.
     * Runtime-app process gates use the real capability ports instead.
     */
    readonly cosignEnforceAvailable: boolean
    /** @deprecated Legacy env toggle kept for sidecar hardening compatibility. */
    readonly egressDefaultDenyAvailable: boolean
    readonly imagePolicyAvailable: boolean
    /** @deprecated Dead toggle; approval workflow availability is enforced by the real approval port. */
    readonly approvalWorkflowAvailable?: boolean
    readonly workloadNetworkPrefix: string
    readonly eventRetentionHours: number
    readonly now?: () => Date
}

export const DEFAULT_G04_CONFIG: RuntimeAppG04ConfigShape = {
    cosignEnforceAvailable: false,
    egressDefaultDenyAvailable: false,
    imagePolicyAvailable: true,
    workloadNetworkPrefix: 'deployer-svc-',
    eventRetentionHours: RUNTIME_APP_EVENT_RETENTION_HOURS,
}

export function resolveG04Config(
    env: Record<string, string | undefined> = process.env
): RuntimeAppG04ConfigShape {
    return {
        cosignEnforceAvailable:
            env.RUNTIME_APP_COSIGN_ENFORCE_AVAILABLE === 'true',
        egressDefaultDenyAvailable:
            env.RUNTIME_APP_EGRESS_DEFAULT_DENY_AVAILABLE === 'true',
        imagePolicyAvailable:
            env.RUNTIME_APP_IMAGE_POLICY_AVAILABLE !== 'false',
        workloadNetworkPrefix:
            env.RUNTIME_APP_WORKLOAD_NETWORK_PREFIX ?? 'deployer-svc-',
        eventRetentionHours:
            Number(env.RUNTIME_APP_EVENT_RETENTION_HOURS) > 0
                ? Number(env.RUNTIME_APP_EVENT_RETENTION_HOURS)
                : RUNTIME_APP_EVENT_RETENTION_HOURS,
    }
}

// ─── identities, labels, digests ────────────────────────────────────────────

export type ProcessIdentity = {
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly workloadId: string
}

export function processIdentityFromClaims(
    claims: WorkloadAssertionClaims
): ProcessIdentity {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        environment: claims.environment,
        workloadId: claims.sub,
    }
}

export function workloadNetworkFor(
    serviceId: string,
    prefix = 'deployer-svc-'
): string {
    const safe = serviceId.replace(/[^A-Za-z0-9_.-]/g, '-')
    return `${prefix}${safe}`.slice(0, 63)
}

export function ownershipLabelsFor(
    identity: ProcessIdentity
): Record<string, string> {
    return {
        'deployer.managed': 'true',
        'deployer.managed_reason': 'runtime_app_child',
        'deployer.child': 'true',
        'deployer.workload_id': identity.workloadId,
        'deployer.project_id': identity.projectId,
        'deployer.service_id': identity.serviceId,
        'deployer.environment': identity.environment,
        'deployer.deployment_id': identity.deploymentId,
        'deployer.organization_id': identity.organizationId,
    }
}

export function splitDigestImage(value: string): {
    readonly image: string
    readonly imageDigest: string
} | null {
    const match = /^([^\s@]+)@(sha256:[0-9a-f]{64})$/.exec(value.trim())
    if (match === null) return null
    return { image: match[1] ?? '', imageDigest: match[2] ?? '' }
}

export function assertDigestImage(value: string): {
    readonly image: string
    readonly imageDigest: string
} {
    const parsed = splitDigestImage(value)
    if (parsed === null) {
        throw new Error('Process image must be pinned by sha256 digest')
    }
    return parsed
}

export function canonicalCommandDigest(command: readonly string[]): string {
    return sha256Hex(canonicalJson([...command]))
}

export function truncateUtf8Bytes(
    text: string,
    maxBytes: number
): { readonly text: string; readonly truncated: boolean } {
    const buffer = Buffer.from(text, 'utf8')
    if (buffer.length <= maxBytes) return { text, truncated: false }
    return {
        text: buffer.subarray(0, Math.max(0, maxBytes)).toString('utf8'),
        truncated: true,
    }
}

export function redactProcessOutput(text: string): string {
    return redactLogText(text)
}

export type HardenedProcessSpec = {
    readonly name: string
    readonly Image: string
    readonly Cmd: string[]
    readonly Env: string[]
    readonly Labels: Record<string, string>
    readonly User: string
    readonly WorkingDir: string
    readonly HostConfig: {
        readonly NetworkMode: string
        readonly CapDrop: string[]
        readonly CapAdd: string[]
        readonly SecurityOpt: string[]
        readonly ReadonlyRootfs: true
        readonly Tmpfs: Record<string, string>
        readonly PidsLimit: number
        readonly Memory: number
        readonly MemorySwap: number
        readonly NanoCpus: number
        readonly Privileged: false
        readonly PublishAllPorts: false
        readonly PortBindings: Record<string, never>
        readonly LogConfig: {
            readonly Type: 'json-file'
            readonly Config: {
                readonly 'max-size': string
                readonly 'max-file': string
            }
        }
    }
}

export type HardenedProcessSpecInput = {
    readonly claims: WorkloadAssertionClaims | ProcessIdentity
    readonly workloadId?: string
    readonly name: string
    readonly image: string
    readonly command: readonly string[]
    readonly env?: Record<string, string>
    readonly policy?: {
        readonly maxCpuNano?: number
        readonly maxMemoryBytes?: number
    }
    readonly pidsLimit?: number
    readonly memoryBytes?: number
    readonly nanoCpus?: number
    readonly diskBytes?: number
    readonly workloadNetwork?: string
    readonly workloadNetworkPrefix?: string
    readonly logConfig?: RuntimeProcessLogConfig
}

function identityOf(
    claims: WorkloadAssertionClaims | ProcessIdentity,
    workloadId?: string
): ProcessIdentity {
    if ('sub' in claims) {
        return {
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            environment: claims.environment,
            workloadId: workloadId ?? claims.sub,
        }
    }
    return { ...claims, workloadId: workloadId ?? claims.workloadId }
}

/**
 * Pure hardened child-containers spec builder. Digest-only image, server-derived
 * ownership labels, workload network only, no host mounts/ports/socket, dropped
 * capabilities, no-new-privileges, fixed non-root user, read-only rootfs with a
 * bounded tmpfs, and bounded pids/memory/cpu/logs.
 */
export function buildHardenedProcessSpec(
    input: HardenedProcessSpecInput
): HardenedProcessSpec {
    const parsed = assertDigestImage(input.image)
    const identity = identityOf(input.claims, input.workloadId)
    const labels = ownershipLabelsFor(identity)
    const network =
        input.workloadNetwork ??
        workloadNetworkFor(
            identity.serviceId,
            input.workloadNetworkPrefix ?? 'deployer-svc-'
        )
    const memoryBytes =
        input.memoryBytes ??
        input.policy?.maxMemoryBytes ??
        RUNTIME_APP_PROCESS_DEFAULT_POLICY.maxMemoryBytes
    const nanoCpus =
        input.nanoCpus ??
        input.policy?.maxCpuNano ??
        RUNTIME_APP_PROCESS_DEFAULT_POLICY.maxCpuNano
    const pidsLimit = input.pidsLimit ?? RUNTIME_PROCESS_DEFAULT_PIDS_LIMIT
    const logConfig = input.logConfig ?? RUNTIME_PROCESS_DEFAULT_LOG_CONFIG
    const env = Object.entries(input.env ?? {}).map(
        ([key, value]) => `${key}=${value}`
    )
    return {
        name: input.name,
        Image: `${parsed.image}@${parsed.imageDigest}`,
        Cmd: [...input.command],
        Env: env,
        Labels: labels,
        User: RUNTIME_PROCESS_USER,
        WorkingDir: '/app',
        HostConfig: {
            NetworkMode: network,
            CapDrop: ['ALL'],
            CapAdd: [],
            SecurityOpt: ['no-new-privileges=true'],
            ReadonlyRootfs: true,
            Tmpfs: {
                '/tmp': `rw,noexec,nosuid,nodev,size=${String(
                    Math.floor(RUNTIME_PROCESS_TMPFS_SIZE_BYTES / 1024 / 1024)
                )}m`,
            },
            PidsLimit: pidsLimit,
            Memory: memoryBytes,
            MemorySwap: memoryBytes,
            NanoCpus: nanoCpus,
            Privileged: false,
            PublishAllPorts: false,
            PortBindings: {},
            LogConfig: {
                Type: 'json-file',
                Config: {
                    'max-size': logConfig.maxSize,
                    'max-file': String(logConfig.maxFile),
                },
            },
        },
    }
}

// ─── process records ↔ contract ──────────────────────────────────────────────

export function toRuntimeProcess(row: RuntimeAppProcessRecord): RuntimeProcess {
    return {
        id: row.id!,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        name: row.name,
        image: row.image,
        imageDigest: row.imageDigest,
        command: row.command,
        status: row.status,
        containerId: row.containerId,
        exitCode: row.exitCode,
        restartCount: row.restartCount,
        pidsLimit: row.pidsLimit,
        memoryBytes: row.memoryBytes,
        nanoCpus: row.nanoCpus,
        diskBytes: row.diskBytes,
        logConfig: row.logConfig,
        ownershipLabels: row.ownershipLabels,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        stoppedAt: row.stoppedAt?.toISOString() ?? null,
        lastError: row.lastError,
    }
}

export function toRuntimeTask(row: RuntimeAppTaskRecord): RuntimeProcessTask {
    return {
        taskId: row.taskId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        image: row.image,
        imageDigest: row.imageDigest,
        commandDigest: row.commandDigest,
        status: row.status,
        exitCode: row.exitCode,
        output: row.output,
        outputTruncated: row.outputTruncated,
        timedOut: row.timedOut,
        timeoutMs: row.timeoutMs,
        ttlSeconds: row.ttlSeconds,
        maxOutputBytes: row.maxOutputBytes,
        startedAt: row.startedAt?.toISOString() ?? null,
        finishedAt: row.finishedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        error: row.error,
    }
}

export function toRuntimeJob(row: RuntimeJobRecord): RuntimeJob {
    return {
        id: row.id,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        workloadId: row.workloadId,
        name: row.name,
        status: row.status,
        payload: row.payload,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        timeoutMs: row.timeoutMs,
        ttlSeconds: row.ttlSeconds,
        runAt: row.runAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt?.toISOString() ?? null,
        result: row.result,
        error: row.error,
        completedAt: row.completedAt?.toISOString() ?? null,
        cancelledAt: row.cancelledAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function toRuntimeSchedule(row: RuntimeScheduleRecord) {
    return {
        id: row.id,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        workloadId: row.workloadId,
        name: row.name,
        description: row.description,
        kind: row.kind,
        expression: row.expression,
        timezone: row.timezone,
        overlap: row.overlap,
        command: row.command,
        placement: row.placement,
        enabled: row.enabled,
        rowVersion: row.rowVersion,
        pausedAt: row.pausedAt?.toISOString() ?? null,
        lastRunAt: row.lastRunAt?.toISOString() ?? null,
        nextRunAt: row.nextRunAt?.toISOString() ?? null,
        runCount: row.runCount,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function toRuntimeScheduleRun(
    row: RuntimeScheduleRunRecord
): RuntimeScheduleRun {
    return {
        id: row.id,
        scheduleId: row.scheduleId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        trigger: row.trigger,
        actorType: row.actorType,
        actorId: row.actorId,
        status: row.status,
        jobId: row.jobId,
        scheduledFor: row.scheduledFor?.toISOString() ?? null,
        startedAt: row.startedAt?.toISOString() ?? null,
        finishedAt: row.finishedAt?.toISOString() ?? null,
        error: row.error,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

// ─── orphan GC ───────────────────────────────────────────────────────────────

export type ProcessContainerSummary = {
    readonly id: string
    readonly name: string
    readonly labels: Record<string, string>
    readonly status: string
}

export function isRuntimeAppChildContainer(
    labels: Record<string, string> | undefined
): boolean {
    if (labels === undefined) return false
    return (
        labels['deployer.child'] === 'true' &&
        labels['deployer.managed_reason'] === 'runtime_app_child'
    )
}

/**
 * Select child containers safe to reap. Keyed ONLY on child labels first, then
 * matched against a DB ownership row whose scope labels agree. Containers with
 * any other/foreign labels are never selected. Orphan = no matching ownership
 * row, or the matching row is expired/terminal.
 */
export function selectOrphanProcessContainers(
    containers: readonly ProcessContainerSummary[],
    ownershipRows: readonly RuntimeAppProcessRecord[],
    now: Date = new Date()
): ProcessContainerSummary[] {
    const orphans: ProcessContainerSummary[] = []
    for (const container of containers) {
        if (!isRuntimeAppChildContainer(container.labels)) continue
        const row = ownershipRows.find(
            (candidate) =>
                candidate.containerId === container.id &&
                candidate.organizationId ===
                    container.labels['deployer.organization_id'] &&
                candidate.serviceId ===
                    container.labels['deployer.service_id'] &&
                candidate.deploymentId ===
                    container.labels['deployer.deployment_id'] &&
                candidate.workloadId ===
                    container.labels['deployer.workload_id']
        )
        if (row === undefined) {
            orphans.push(container)
            continue
        }
        const terminal = row.status === 'stopped' || row.status === 'failed'
        const expired =
            row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()
        if (terminal || expired) orphans.push(container)
    }
    return orphans
}

// ─── log cursors ─────────────────────────────────────────────────────────────

export function encodeProcessLogCursor(input: {
    readonly at: Date | string
    readonly id: string
}): string {
    const at = input.at instanceof Date ? input.at : new Date(input.at)
    return `hist_${Buffer.from(
        JSON.stringify([at.toISOString(), input.id]),
        'utf8'
    ).toString('base64url')}`
}

export function decodeProcessLogCursor(
    raw: string
): { readonly at: string; readonly atMs: number; readonly id: string } | null {
    if (
        typeof raw !== 'string' ||
        !raw.startsWith('hist_') ||
        raw.length > 512
    ) {
        return null
    }
    const encoded = raw.slice('hist_'.length)
    if (encoded === '' || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    } catch {
        return null
    }
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string' ||
        parsed[1] === ''
    ) {
        return null
    }
    const atMs = Date.parse(parsed[0])
    if (Number.isNaN(atMs)) return null
    return { at: parsed[0], atMs, id: parsed[1] }
}

export function compareProcessLogPositions(
    left: { readonly atMs: number; readonly id: string },
    right: { readonly atMs: number; readonly id: string }
): number {
    if (left.atMs !== right.atMs) return left.atMs - right.atMs
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

export function processLogLineFromEntry(
    processId: string,
    entry: {
        readonly at: Date | string
        readonly stream: 'stdout' | 'stderr'
        readonly text: string
    },
    ordinal: number
): {
    readonly cursor: {
        readonly at: string
        readonly atMs: number
        readonly id: string
    }
    readonly line: RuntimeProcessLogLine
} {
    const at = entry.at instanceof Date ? entry.at : new Date(entry.at)
    const atMs = Number.isFinite(at.getTime()) ? at.getTime() : 0
    const rawId = sha256Hex(
        `${processId}:${String(atMs)}:${entry.stream}:${entry.text}:${String(ordinal)}`
    ).slice(0, 24)
    const message = redactLogText(entry.text)
    const level: RuntimeProcessLogLine['level'] = /\berror\b/i.test(message)
        ? 'error'
        : /\bwarn(ing)?\b/i.test(message)
          ? 'warn'
          : /\bdebug\b/i.test(message)
            ? 'debug'
            : 'info'
    const cursor = { at: new Date(atMs).toISOString(), atMs, id: rawId }
    const line: RuntimeProcessLogLine = {
        id: encodeProcessLogCursor(cursor),
        processId,
        at: cursor.at,
        stream: entry.stream,
        level,
        message,
    }
    return { cursor, line }
}

// ─── jobs/schedules cursor helpers ───────────────────────────────────────────

export const JOBS_CURSOR_PREFIX = 'jobc_'
export const SCHEDULE_RUNS_CURSOR_PREFIX = 'schr_'

export function encodeOffsetCursor(prefix: string, offset: number): string {
    return `${prefix}${Buffer.from(String(offset), 'utf8').toString('base64url')}`
}

export function decodeOffsetCursor(prefix: string, raw: string): number | null {
    if (typeof raw !== 'string' || !raw.startsWith(prefix)) return null
    const encoded = raw.slice(prefix.length)
    if (encoded === '' || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null
    const decoded = Buffer.from(encoded, 'base64url').toString('utf8')
    if (!/^\d+$/.test(decoded)) return null
    const value = Number(decoded)
    return Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function encodeJobsCursor(offset: number): string {
    return encodeOffsetCursor(JOBS_CURSOR_PREFIX, offset)
}

export function decodeJobsCursor(raw: string): number | null {
    return decodeOffsetCursor(JOBS_CURSOR_PREFIX, raw)
}

export function encodeScheduleRunsCursor(offset: number): string {
    return encodeOffsetCursor(SCHEDULE_RUNS_CURSOR_PREFIX, offset)
}

export function decodeScheduleRunsCursor(raw: string): number | null {
    return decodeOffsetCursor(SCHEDULE_RUNS_CURSOR_PREFIX, raw)
}

// ─── schedules ───────────────────────────────────────────────────────────────

export function isValidTimezone(timezone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(
            new Date(0)
        )
        return true
    } catch {
        return false
    }
}

export function validateScheduleSpec(input: {
    readonly kind: RuntimeScheduleKind
    readonly expression: string
    readonly timezone?: string | null
}):
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    const timezone = input.timezone ?? null
    if (timezone !== null && !isValidTimezone(timezone)) {
        return {
            ok: false,
            reason: 'invalid_timezone',
            message: 'Schedule timezone is not a valid IANA time zone',
        }
    }
    if (input.kind === 'cron') {
        const parsed = parseCron(input.expression)
        if (!parsed.ok) {
            return {
                ok: false,
                reason: 'invalid_schedule_expression',
                message: `Invalid cron expression: ${parsed.reason}`,
            }
        }
        return { ok: true }
    }
    const parsed = parseInterval(input.expression)
    if (!('seconds' in parsed)) {
        return {
            ok: false,
            reason: 'invalid_schedule_expression',
            message: `Invalid interval expression: ${parsed.reason}`,
        }
    }
    return { ok: true }
}

export function computeScheduleNextRunAt(
    input: {
        readonly kind: RuntimeScheduleKind
        readonly expression: string
        readonly timezone: string | null
    },
    after: Date
): Date | null {
    const next = nextRunAt(
        {
            kind: input.kind,
            expression: input.expression,
            timezone: input.timezone,
        },
        after
    )
    return next.ok ? next.at : null
}

export function scheduleSpecOf(
    row: Pick<RuntimeScheduleRecord, 'kind' | 'expression' | 'timezone'>
): {
    readonly kind: RuntimeScheduleKind
    readonly expression: string
    readonly timezone: string | null
} {
    return {
        kind: row.kind,
        expression: row.expression,
        timezone: row.timezone,
    }
}

export function clampScheduleBatchLimit(
    value: number | undefined,
    fallback = RUNTIME_SCHEDULE_DISPATCH_BATCH_DEFAULT
): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
    const truncated = Math.trunc(value)
    if (truncated < 1) return fallback
    return Math.min(RUNTIME_SCHEDULE_DISPATCH_BATCH_MAX, truncated)
}

export function clampScheduleLeaseMs(value: number | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return RUNTIME_SCHEDULE_DISPATCH_LEASE_DEFAULT_MS
    }
    const truncated = Math.trunc(value)
    return truncated < 1
        ? RUNTIME_SCHEDULE_DISPATCH_LEASE_DEFAULT_MS
        : Math.min(truncated, 86_400_000)
}

export function scheduleJobIdempotencyKey(
    scheduleId: string,
    scheduledFor: Date
): string {
    return `schedule:${scheduleId}:${scheduledFor.toISOString()}`
}

export function schedulePlacementRefusal(
    placement: RuntimeSchedulePlacement
): { readonly dependency: string; readonly manualPath: string } | null {
    if (placement === 'docker') return null
    return {
        dependency:
            placement === 'kubernetes'
                ? 'kubernetes schedule executor'
                : 'nomad schedule executor',
        manualPath:
            placement === 'kubernetes'
                ? 'Operator → Schedules → placement (use docker placement on this runtime; Kubernetes executor is not wired)'
                : 'Operator → Schedules → placement (use docker placement on this runtime; Nomad executor is not wired)',
    }
}

// ─── events ──────────────────────────────────────────────────────────────────

export function eventScopeFromClaims(
    claims: WorkloadAssertionClaims
): RuntimeEventScope {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        nodeId: claims.node,
    }
}

export function eventScopeFromJob(row: RuntimeJobRecord): RuntimeEventScope {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
    }
}

export function eventScopeFromSchedule(
    row: RuntimeScheduleRecord
): RuntimeEventScope {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
    }
}

export function scheduleClaims(
    row: RuntimeScheduleRecord
): WorkloadAssertionClaims {
    return {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: row.workloadId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        node: 'scheduler',
        projectId: row.projectId ?? '00000000-0000-0000-0000-000000000000',
        organizationId: row.organizationId,
        environment: row.environment,
        environmentId:
            row.environmentId ?? '00000000-0000-0000-0000-000000000000',
        scopes: [],
        act: 'node-agent',
        jti: 'scheduler',
        requestId: 'scheduler',
        traceparent: null,
        iat: 0,
        exp: 0,
    }
}

export function jobNameForSchedule(name: string): string {
    const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120)
    return /^[A-Za-z0-9]/.test(cleaned)
        ? cleaned
        : `schedule-${cleaned}`.slice(0, 128)
}

export function taskAllowlistFor(
    policy: Pick<RuntimeAppProcessPolicy, 'taskCommandAllowlist'>
): readonly string[] {
    const configured = policy.taskCommandAllowlist
    if (Array.isArray(configured) && configured.length > 0) return configured
    return RUNTIME_APP_TASK_DEFAULT_ALLOWLIST
}

export function taskCommandAllowed(
    command: readonly string[],
    allowlist: readonly string[]
): boolean {
    const executable = command[0]
    if (executable === undefined) return false
    const bare = executable.split('/').pop() ?? executable
    return allowlist.includes(executable) || allowlist.includes(bare)
}

export function resolveDeploymentImage(input: {
    readonly containerImage: string | null
    readonly imageDigest: string | null
}): { readonly image: string; readonly imageDigest: string } | null {
    const raw = input.containerImage?.trim() ?? ''
    if (raw === '') return null
    const direct = splitDigestImage(raw)
    if (direct !== null) return direct
    let digest = input.imageDigest?.trim() ?? ''
    if (digest === '') return null
    if (!digest.startsWith('sha256:')) digest = `sha256:${digest}`
    if (!/^sha256:[0-9a-f]{64}$/.test(digest)) return null
    return { image: raw.replace(/@sha256:.*$/, ''), imageDigest: digest }
}

export function randomId(): string {
    return randomUUID()
}

export function defaultTaskLimits() {
    return {
        timeoutMs: 10_000,
        outputBytes: RUNTIME_PROCESS_TASK_OUTPUT_DEFAULT_BYTES,
        execOutputBytes: RUNTIME_PROCESS_EXEC_DEFAULT_MAX_OUTPUT_BYTES,
        ttlSeconds: RUNTIME_PROCESS_TTL_DEFAULT_SECONDS,
        eventTail: RUNTIME_EVENT_LIFECYCLE_TAIL_DEFAULT,
        scheduleRunsLimit: RUNTIME_SCHEDULE_RUNS_LIMIT_DEFAULT,
    }
}
