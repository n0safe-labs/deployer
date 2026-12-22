import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import {
    createServer,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
    ACCESS_LOG_WINDOW_MS,
    RUNTIME_ETAG_HEADER,
    RUNTIME_IF_MODIFIED_SINCE_HEADER,
    RUNTIME_IF_NONE_MATCH_HEADER,
    RUNTIME_LAST_MODIFIED_HEADER,
    RUNTIME_METRIC_EMIT_MAX_BYTES,
    RUNTIME_EVENT_PAYLOAD_MAX_BYTES,
    RUNTIME_HEALTH_REPORT_MAX_BYTES,
    RUNTIME_HEALTH_SUPPORTED_RUNNERS,
    RUNTIME_JOB_PAYLOAD_MAX_BYTES,
    RUNTIME_LOG_EMIT_MAX_BYTES,
    RUNTIME_LOG_FIELDS_MAX_BYTES,
    RUNTIME_LOG_MESSAGE_MAX_BYTES,
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_USAGE_QUOTA_DEFAULTS,
    accessLogQuerySchema,
    compareRuntimeEventCursors,
    decodeRuntimeEventCursor,
    decodeRuntimeMetricCursor,
    encodeRuntimeEventCursor,
    encodeRuntimeMetricCursor,
    evaluateConditionalNotModified,
    isOpaqueWatchCursorId,
    peerAssertionMintInputSchema,
    peerAssertionVerifyInputSchema,
    runtimeConfigHistoryQuerySchema,
    runtimeConfigWatchPollQuerySchema,
    runtimeFlagEvaluateBatchInputSchema,
    runtimeFlagHistoryQuerySchema,
    runtimeFlagKeySchema,
    runtimeFlagWatchPollQuerySchema,
    runtimeLogTailQuerySchema,
    runtimeMetricCollectorParamsSchema,
    runtimeMetricCollectorRunInputSchema,
    runtimeMetricEmitInputSchema,
    runtimeMetricScrapeConfigSetInputSchema,
    runtimeMetricStreamQuerySchema,
    runtimeDatabaseBranchCreateInputSchema,
    runtimeDatabaseBranchesListQuerySchema,
    runtimeDatabaseConnectionDeliveryQuerySchema,
    runtimeDatabaseConnectionHelperQuerySchema,
    runtimeDatabaseCredentialLeaseInputSchema,
    runtimeDatabaseCredentialRedeemInputSchema,
    runtimeDatabaseCredentialRevokeInputSchema,
    runtimeDatabaseCredentialsListQuerySchema,
    runtimeDatabaseRotateInputSchema,
    runtimeEventPublishInputSchema,
    runtimeFlagEvaluateInputSchema,
    runtimeHealthReportInputSchema,
    runtimeJobsListQuerySchema,
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeLifecycleStreamQuerySchema,
    runtimeLogEmitInputSchema,
    runtimePlatformSecretBindingsListQuerySchema,
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessPolicyUpdateInputSchema,
    runtimeProcessSignalSchema,
    runtimeProcessTaskInputSchema,
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleUpdateInputSchema,
    runtimeSecretBindInputSchema,
    runtimeSecretBindingResolveInputSchema,
    runtimeSecretReadInputSchema,
    runtimeSecretRevokeInputSchema,
    runtimeSecretRotateInputSchema,
    runtimeSecretsListQuerySchema,
    runtimeSecretWriteInputSchema,
    runtimeStepUpIssueInputSchema,
    runtimeCdnPurgeCreateInputSchema,
    runtimeCdnPurgeListQuerySchema,
    runtimeGatewayRevokeInputSchema,
    runtimeGatewayTokenExchangeInputSchema,
    runtimeSidecarCreateInputSchema,
    runtimeSidecarLogsQuerySchema,
    runtimeStorageCredentialRedeemInputSchema,
    runtimeStorageFreeSpaceQuerySchema,
    runtimeStoragePresignInputSchema,
    runtimeVolumeBackupCreateInputSchema,
    runtimeVolumeBackupIdParamsSchema,
    runtimeVolumeBackupListQuerySchema,
    runtimeVolumeBackupRestoreInputSchema,
    runtimeVolumeSnapshotBackupInputSchema,
    runtimeVolumeSnapshotOperationIdParamsSchema,
    runtimeVolumeSnapshotRestoreInputSchema,
    runtimeVolumeSnapshotsListQuerySchema,
    runtimeWebhookEndpointCreateInputSchema,
    runtimeWebhookEndpointRotateSecretInputSchema,
    runtimeWebhookInboundDeliveriesQuerySchema,
    runtimeWebhookOutboundDeliveriesQuerySchema,
    runtimeWebhookSubscriptionCreateInputSchema,
    runtimeAppHostnameAddInputSchema,
    runtimeAppPortAllocateInputSchema,
    runtimeAppPortExposeInputSchema,
} from '@deployer/runtime-app-contracts'

import {
    RUNTIME_DEFAULT_BODY_LIMIT_BYTES,
    RUNTIME_DEFAULT_HEARTBEAT_MS,
    RUNTIME_DEFAULT_SERVER_TIMEOUT_MS,
    RUNTIME_ERROR_TAXONOMY,
    RUNTIME_FEATURES,
    RUNTIME_HEALTH_PATH,
    RUNTIME_OPENAPI_PATH,
    RUNTIME_PROTOCOL_MAX_VERSION,
    RUNTIME_PROTOCOL_MIN_VERSION,
    RUNTIME_PROTOCOL_VERSION,
    RUNTIME_VERSION_MAX_HEADER,
    RUNTIME_VERSION_MIN_HEADER,
    type RuntimeErrorCode,
    type RuntimeFeature,
} from './constants'

export type FakeTokenPrincipal = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly node: string
    readonly scopes: readonly string[]
    readonly organizationId?: string
    readonly environmentId?: string
    readonly gen?: number
    readonly exp?: number
    readonly jti?: string
    readonly aud?: 'deployer-runtime'
    readonly nodes?: readonly string[]
}

type BuiltinToken =
    | { readonly kind: 'principal'; readonly principal: FakeTokenPrincipal }
    | { readonly kind: 'reject'; readonly reason: string }

const VALID_PRINCIPAL: FakeTokenPrincipal = {
    workloadId: 'wl_conformance',
    serviceId: 'svc_conformance',
    deploymentId: 'dep_conformance',
    projectId: 'prj_conformance',
    environment: 'test',
    node: 'node_conformance',
    scopes: ['identity', 'discovery', 'logs.read'],
    gen: 1,
    exp: 1_900_000_000,
    jti: 'cred_conformance_1',
    aud: 'deployer-runtime',
    nodes: ['node_conformance'],
}

const CONFORMANCE_RUNTIME_POLICY_QUOTA = {
    source: 'runtime_policy' as const,
    requestWindowMs: 60_000,
    requestMax: 10,
    mutationWindowMs: 60_000,
    mutationMax: 5,
    maxConcurrency: 3,
    maxStreams: 1,
    policyId: 'policy_conformance_1',
    scopeKind: 'workload' as const,
    scopeRef: 'wl_conformance',
    revision: 2,
    fetchedAt: '2026-01-01T00:00:00.000Z',
    leaseRetryAfterMs: 500,
}

function conformanceEffectivePolicy(
    features: readonly RuntimeFeature[]
): Record<string, unknown> {
    return {
        allowedFeatures: [...features],
        deniedProcedures: [],
        allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
        scopeKind: 'workload',
        scopeRef: 'wl_conformance',
        revision: 1,
    }
}

const FULL_APP_PRINCIPAL: FakeTokenPrincipal = {
    ...VALID_PRINCIPAL,
    scopes: [
        'identity',
        'discovery',
        'config.read',
        'flags.read',
        'logs.read',
        'logs.write',
        'metrics.read',
        'metrics.write',
        'usage.read',
        'health.read',
        'health.report',
        'storage.read',
        'storage.write',
        'database.read',
        'database.write',
        'secrets.metadata',
        'secrets.read',
        'secrets.write',
        'secrets.rotate',
        'processes.read',
        'processes.write',
        'processes.exec',
        'jobs.read',
        'jobs.write',
        'schedules.read',
        'schedules.manage',
        'events.read',
        'events.publish',
        'auth.peer',
        'auth.verify',
        'access_log.read',
        'gateway.exchange',
        'gateway.read',
        'gateway.revoke',
        'network.read',
        'network.manage',
        'webhooks.read',
        'webhooks.manage',
        'cdn.read',
        'cdn.write',
        'sidecars.read',
        'sidecars.manage',
    ],
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
}

const BUILTIN_TOKENS: Readonly<Record<string, BuiltinToken>> = {
    'test-token': { kind: 'principal', principal: VALID_PRINCIPAL },
    tok_valid: { kind: 'principal', principal: VALID_PRINCIPAL },
    tok_limited: {
        kind: 'principal',
        principal: { ...VALID_PRINCIPAL, scopes: ['identity'] },
    },
    tok_app_full: { kind: 'principal', principal: FULL_APP_PRINCIPAL },
    tok_expired: { kind: 'reject', reason: 'WORKLOAD_TOKEN_EXPIRED' },
    tok_wrong_audience: {
        kind: 'reject',
        reason: 'WORKLOAD_TOKEN_UNSUPPORTED',
    },
    tok_wrong_deployment: {
        kind: 'reject',
        reason: 'WORKLOAD_TOKEN_WRONG_DEPLOYMENT',
    },
    tok_wrong_node: { kind: 'reject', reason: 'WORKLOAD_TOKEN_WRONG_NODE' },
    tok_revoked: { kind: 'reject', reason: 'WORKLOAD_CREDENTIAL_REVOKED' },
}

export type FakeAgentOptions = {
    /** Bind at this socket path; omit for a fresh temp directory/socket. */
    readonly socketPath?: string
    readonly bodyLimitBytes?: number
    /** Subset of runtime features advertised (and callable) by this agent. */
    readonly features?: readonly RuntimeFeature[]
    readonly maxTimeoutMs?: number
    readonly heartbeatMs?: number
    /** Override the served `/openapi.json` document body. */
    readonly openapiDocument?: unknown
}

/** Typed failure for a fake agent that could not create or bind its socket. */
export class FakeAgentUnavailableError extends Error {
    readonly status = 'unavailable' as const
    readonly reason: string
    readonly errno: string | undefined

    constructor(reason: string, message: string, errno?: string) {
        super(message)
        this.name = 'FakeAgentUnavailableError'
        this.reason = reason
        this.errno = errno
    }
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/
const BEARER_PATTERN = /^Bearer +(\S+)$/i

type Principal = FakeTokenPrincipal

function headerValue(
    headers: IncomingHttpHeaders,
    name: string
): string | undefined {
    const raw = headers[name]
    if (Array.isArray(raw)) return raw[0]
    return raw
}

function resolveRequestId(headers: IncomingHttpHeaders): string {
    const candidate = headerValue(headers, 'x-request-id')?.trim()
    if (candidate !== undefined && REQUEST_ID_PATTERN.test(candidate)) {
        return candidate
    }
    return randomUUID()
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function setCommonHeaders(response: ServerResponse, requestId: string): void {
    response.setHeader('x-request-id', requestId)
    response.setHeader(
        'x-deployer-runtime-version',
        String(RUNTIME_PROTOCOL_VERSION)
    )
}

/** Runtime log fixture rows (ids are opaque server cursors). */
const LOG_LINES = [
    {
        id: 'cur_1',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:01.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'hello world',
    },
    {
        id: 'cur_2',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:02.000Z',
        stream: 'stdout',
        level: 'warn',
        text: 'warn line',
    },
    {
        id: 'cur_3',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:03.000Z',
        stream: 'stderr',
        level: 'error',
        text: 'error line',
    },
    {
        id: 'cur_4',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:04.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'second info',
    },
] as const

const FIXED_GENERATED_AT = '2026-01-02T00:00:00.000Z'
const FIXED_RETENTION_FROM = '2026-01-01T00:00:00.000Z'
const CONFORMANCE_PEER_ASSERTION =
    'eyJ2IjoxLCJraW5kIjoicGVlci13b3JrbG9hZCJ9.Y29uZm9ybWFuY2Utc2lnbmF0dXJl'
const ACCESS_LOG_MANUAL_PATH =
    'Configure an ingress route or service domain for this service, then ensure the Traefik ingress runs with --accesslog=true --accesslog.format=json.'
const ACCESS_LOG_LATENCY_BUCKETS = [
    '<10ms',
    '<50ms',
    '<100ms',
    '<250ms',
    '<500ms',
    '<1000ms',
    '<2500ms',
    '>=2500ms',
] as const

const CONFORMANCE_DATABASE_ID = '00000000-0000-4000-8000-0000000000d1'
const CONFORMANCE_BRANCH_SEED_ID = '00000000-0000-4000-8000-0000000000b1'
const CONFORMANCE_PROCESS_ID = '00000000-0000-4000-8000-0000000000f1'
const CONFORMANCE_TASK_ID = '00000000-0000-4000-8000-0000000000f2'
const CONFORMANCE_JOB_ID = '00000000-0000-4000-8000-0000000000f3'
const CONFORMANCE_SCHEDULE_ID = '00000000-0000-4000-8000-0000000000f4'
const CONFORMANCE_SCHEDULE_RUN_ID = '00000000-0000-4000-8000-0000000000f5'
const CONFORMANCE_QUEUED_JOB_ID = '00000000-0000-4000-8000-0000000000f7'
const CONFORMANCE_DELETABLE_SCHEDULE_ID = '00000000-0000-4000-8000-0000000000f8'
const CONFORMANCE_IMAGE_DIGEST = `sha256:${'a'.repeat(64)}`
const CONFORMANCE_IMAGE = `ghcr.io/deployer/conformance@${CONFORMANCE_IMAGE_DIGEST}`
const CONFORMANCE_OWNERSHIP_LABELS = {
    'deployer.managed-by': 'runtime',
    'deployer.service-id': 'svc_conformance',
    'deployer.deployment-id': 'dep_conformance',
    'deployer.environment': 'test',
    'deployer.workload-id': 'wl_conformance',
} as const
const CONFORMANCE_LOG_CONFIG = {
    driver: 'json-file',
    maxSize: '10m',
    maxFile: 5,
} as const
const UUID_PATTERN =
    /^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/

function isUuid(value: string): boolean {
    return UUID_PATTERN.test(value)
}

function decodePathSegment(raw: string): string | undefined {
    try {
        return decodeURIComponent(raw)
    } catch {
        return undefined
    }
}

function isoSecondsAfter(baseIso: string, seconds: number): string {
    return new Date(Date.parse(baseIso) + seconds * 1000).toISOString()
}

function conformanceProcess(
    principal: Principal,
    input: {
        readonly id: string
        readonly name: string
        readonly image: string
        readonly imageDigest: string
        readonly command: readonly string[]
        readonly ttlSeconds: number
        readonly status?: 'starting' | 'running' | 'stopped' | 'failed'
        readonly restartCount?: number
        readonly containerId?: string | null
        readonly exitCode?: number | null
        readonly stoppedAt?: string | null
        readonly lastError?: string | null
    }
): Record<string, unknown> {
    return {
        id: input.id,
        serviceId: principal.serviceId,
        deploymentId: principal.deploymentId,
        environment: principal.environment,
        workloadId: principal.workloadId,
        nodeId: principal.node,
        name: input.name,
        image: input.image,
        imageDigest: input.imageDigest,
        command: [...input.command],
        status: input.status ?? 'running',
        containerId:
            input.containerId === undefined
                ? `ctr_${input.id.replace(/-/g, '').slice(-12)}`
                : input.containerId,
        exitCode: input.exitCode ?? null,
        restartCount: input.restartCount ?? 0,
        pidsLimit: 256,
        memoryBytes: 268_435_456,
        nanoCpus: 500_000_000,
        diskBytes: 1_073_741_824,
        logConfig: { ...CONFORMANCE_LOG_CONFIG },
        ownershipLabels: {
            ...CONFORMANCE_OWNERSHIP_LABELS,
            'deployer.service-id': principal.serviceId,
            'deployer.deployment-id': principal.deploymentId,
            'deployer.environment': principal.environment,
            'deployer.workload-id': principal.workloadId,
        },
        createdAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
        expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, input.ttlSeconds),
        stoppedAt: input.stoppedAt ?? null,
        lastError: input.lastError ?? null,
        health: {
            status: 'unknown',
            source: 'engine',
            checkedAt: FIXED_GENERATED_AT,
            reason: 'health_status_unknown',
        },
    }
}

const PROCESS_HARDENING_MANUAL_PATH =
    'Operator → Runtime → workload process policy (hardening must stay non-root/non-privileged/read-only/no-new-privileges/seccomp RuntimeDefault/cap drop ALL)'

function conformanceProcessPolicy(): Record<string, unknown> {
    return {
        maxChildren: 8,
        createRateLimitPerMinute: 10,
        killSwitch: false,
        execEnabled: true,
        execRequiresApproval: false,
        taskCommandAllowlist: null,
        maxCpuNano: 1_000_000_000,
        maxMemoryBytes: 536_870_912,
        runAsUid: 1000,
        runAsGid: 1000,
        privileged: false,
        capabilitiesDrop: ['ALL'],
        capabilitiesAdd: [],
        readonlyRootfs: true,
        noNewPrivileges: true,
        seccompProfile: 'RuntimeDefault',
        revision: 1,
    }
}

function conformanceTask(
    principal: Principal,
    input: {
        readonly taskId: string
        readonly command: readonly string[]
        readonly timeoutMs: number
        readonly ttlSeconds: number
        readonly maxOutputBytes: number
        readonly status?:
            | 'pending'
            | 'running'
            | 'succeeded'
            | 'failed'
            | 'timed_out'
            | 'cancelled'
    }
): Record<string, unknown> {
    const status = input.status ?? 'succeeded'
    const terminal =
        status === 'succeeded' || status === 'failed' || status === 'timed_out'
    return {
        taskId: input.taskId,
        serviceId: principal.serviceId,
        deploymentId: principal.deploymentId,
        environment: principal.environment,
        image: CONFORMANCE_IMAGE,
        imageDigest: CONFORMANCE_IMAGE_DIGEST,
        commandDigest: `sha256:${hashJson([...input.command])}`,
        status,
        exitCode: status === 'succeeded' ? 0 : null,
        output: 'conformance task output\n',
        outputTruncated: false,
        timedOut: status === 'timed_out',
        timeoutMs: input.timeoutMs,
        ttlSeconds: input.ttlSeconds,
        maxOutputBytes: input.maxOutputBytes,
        startedAt: status === 'pending' ? null : FIXED_GENERATED_AT,
        finishedAt: terminal ? FIXED_GENERATED_AT : null,
        createdAt: FIXED_GENERATED_AT,
        expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, input.ttlSeconds),
        error: status === 'failed' ? 'conformance task failed' : null,
    }
}

function conformanceJob(
    principal: Principal,
    input: {
        readonly id: string
        readonly name: string
        readonly status:
            'queued' | 'leased' | 'completed' | 'failed' | 'cancelled'
        readonly payload?: Record<string, unknown>
        readonly attempts?: number
        readonly maxAttempts?: number
        readonly timeoutMs?: number
        readonly ttlSeconds?: number
        readonly result?: unknown
        readonly error?: string | null
        readonly completedAt?: string | null
        readonly cancelledAt?: string | null
    }
): Record<string, unknown> {
    const ttlSeconds = input.ttlSeconds ?? 3600
    return {
        id: input.id,
        serviceId: principal.serviceId,
        deploymentId: principal.deploymentId,
        environment: principal.environment,
        workloadId: principal.workloadId,
        name: input.name,
        status: input.status,
        payload: { ...(input.payload ?? {}) },
        attempts: input.attempts ?? (input.status === 'queued' ? 0 : 1),
        maxAttempts: input.maxAttempts ?? 3,
        timeoutMs: input.timeoutMs ?? 30_000,
        ttlSeconds,
        runAt: FIXED_GENERATED_AT,
        expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, ttlSeconds),
        leaseOwner: input.status === 'leased' ? 'worker_conformance' : null,
        leaseExpiresAt:
            input.status === 'leased' ? '2026-01-02T00:00:30.000Z' : null,
        result: input.result ?? null,
        error: input.error ?? null,
        completedAt: input.completedAt ?? null,
        cancelledAt: input.cancelledAt ?? null,
        createdAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
    }
}

function conformanceSchedule(
    principal: Principal,
    input: {
        readonly id: string
        readonly name: string
        readonly description?: string | null
        readonly kind?: 'cron' | 'interval'
        readonly expression?: string
        readonly timezone?: string | null
        readonly overlap?: 'skip' | 'allow' | 'replace'
        readonly command?: readonly string[]
        readonly placement?: 'docker' | 'kubernetes' | 'nomad'
        readonly enabled?: boolean
        readonly rowVersion?: number
        readonly pausedAt?: string | null
        readonly lastRunAt?: string | null
        readonly nextRunAt?: string | null
        readonly runCount?: number
    }
): Record<string, unknown> {
    return {
        id: input.id,
        serviceId: principal.serviceId,
        deploymentId: principal.deploymentId,
        environment: principal.environment,
        workloadId: principal.workloadId,
        name: input.name,
        description: input.description ?? null,
        kind: input.kind ?? 'cron',
        expression: input.expression ?? '0 2 * * *',
        timezone: input.timezone ?? 'UTC',
        overlap: input.overlap ?? 'skip',
        command: [...(input.command ?? [])],
        placement: input.placement ?? 'docker',
        enabled: input.enabled ?? true,
        rowVersion: input.rowVersion ?? 1,
        pausedAt: input.pausedAt ?? null,
        lastRunAt: input.lastRunAt ?? null,
        nextRunAt: input.nextRunAt ?? '2026-01-02T02:00:00.000Z',
        runCount: input.runCount ?? 0,
        createdAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
    }
}

function conformanceScheduleRun(
    principal: Principal,
    input: {
        readonly id: string
        readonly scheduleId: string
        readonly trigger?: 'manual' | 'schedule'
        readonly actorType?: 'workload' | 'scheduler'
        readonly actorId?: string | null
        readonly status?: 'enqueued' | 'succeeded' | 'failed' | 'skipped'
        readonly jobId?: string | null
        readonly scheduledFor?: string | null
        readonly startedAt?: string | null
        readonly finishedAt?: string | null
        readonly error?: string | null
    }
): Record<string, unknown> {
    return {
        id: input.id,
        scheduleId: input.scheduleId,
        serviceId: principal.serviceId,
        deploymentId: principal.deploymentId,
        environment: principal.environment,
        trigger: input.trigger ?? 'manual',
        actorType: input.actorType ?? 'workload',
        actorId:
            input.actorId === undefined ? principal.workloadId : input.actorId,
        status: input.status ?? 'enqueued',
        jobId: input.jobId ?? null,
        scheduledFor: input.scheduledFor ?? FIXED_GENERATED_AT,
        startedAt: input.startedAt ?? null,
        finishedAt: input.finishedAt ?? null,
        error: input.error ?? null,
        createdAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
    }
}

function conformanceProcessLogs(processId: string): Record<string, unknown>[] {
    return [
        {
            id: 'plog_1',
            processId,
            at: '2026-01-01T00:00:01.000Z',
            stream: 'stdout',
            level: 'info',
            message: 'child process started',
        },
        {
            id: 'plog_2',
            processId,
            at: '2026-01-01T00:00:02.000Z',
            stream: 'stdout',
            level: 'info',
            message: 'request served',
        },
        {
            id: 'plog_3',
            processId,
            at: '2026-01-01T00:00:03.000Z',
            stream: 'stderr',
            level: 'warn',
            message: 'slow response detected',
        },
        {
            id: 'plog_4',
            processId,
            at: '2026-01-01T00:00:04.000Z',
            stream: 'stdout',
            level: 'info',
            message: 'child process ready',
        },
    ]
}

function eventFingerprint(input: {
    readonly eventId: string
    readonly type: string
    readonly category: string
    readonly payload: Record<string, unknown>
}): string {
    return hashJson({
        eventId: input.eventId,
        type: input.type,
        category: input.category,
        payload: input.payload,
    })
}

function seedLifecycleEvents(principal: Principal): Record<string, unknown>[] {
    return [
        {
            eventId: 'evt_seed_1',
            sequence: '1',
            type: 'app.deploy.started',
            category: 'lifecycle',
            source: 'system',
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            payload: { phase: 'started' },
            publishedAt: '2026-01-01T00:00:01.000Z',
        },
        {
            eventId: 'evt_seed_2',
            sequence: '2',
            type: 'app.job.completed',
            category: 'job',
            source: 'job',
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            payload: { name: 'conformance-job' },
            publishedAt: '2026-01-01T00:00:02.000Z',
        },
    ]
}
const CONFORMANCE_STORAGE_BUCKET_ID = 'bkt_conformance'
const CONFORMANCE_STORAGE_OBJECT_ENDPOINT = 'https://s3.example.test'
const CONFORMANCE_STORAGE_CREDENTIAL_REF = 'storage-bucket:bkt_conformance'
const CONFORMANCE_PLATFORM_SECRET_REF = 'platform-secret:BILLING_KEY'

const CONFORMANCE_SECRET_METADATA = [
    {
        ref: 'environment:DATABASE_URL',
        kind: 'environment_variable',
        key: 'DATABASE_URL',
        name: null,
        scope: 'environment',
        isSecret: true,
        secretVersion: null,
        rotatedAt: null,
        updatedAt: FIXED_GENERATED_AT,
        readable: true,
        rotatable: true,
        refusal: null,
    },
    {
        ref: 'secret:API_KEY',
        kind: 'secret_reference',
        key: 'API_KEY',
        name: 'API_KEY',
        scope: 'service',
        isSecret: true,
        secretVersion: 1,
        rotatedAt: null,
        updatedAt: FIXED_GENERATED_AT,
        readable: true,
        rotatable: true,
        refusal: null,
    },
    {
        ref: CONFORMANCE_PLATFORM_SECRET_REF,
        kind: 'platform_secret',
        key: 'BILLING_KEY',
        name: 'BILLING_KEY',
        scope: 'project_secret',
        isSecret: true,
        secretVersion: 1,
        rotatedAt: null,
        updatedAt: FIXED_GENERATED_AT,
        readable: false,
        rotatable: false,
        refusal: {
            code: 'platform_secret_binding',
            reason: 'platform_managed',
            dependency: 'platform-secrets',
            manualPath: '/settings/secrets',
        },
    },
]

function conformanceDatabaseBinding(
    principal: Principal
): Record<string, unknown> {
    return {
        databaseId: CONFORMANCE_DATABASE_ID,
        name: 'primary',
        engine: 'postgres',
        status: 'running',
        databaseName: 'app',
        username: 'app_user',
        host: 'postgres.internal',
        port: 5432,
        publicPort: null,
        credentialRef: 'database-credentials:primary',
        serviceId: principal.serviceId,
        projectId: principal.projectId,
    }
}

function conformanceBranch(
    principal: Principal,
    input: {
        readonly id: string
        readonly name: string
        readonly mode?: 'live' | 'backup' | 'pitr'
        readonly expiresAt?: string | null
    }
): Record<string, unknown> {
    const databaseName = `app_${input.name
        .replace(/[^a-zA-Z0-9_]/gu, '_')
        .toLowerCase()}`
    return {
        id: input.id,
        sourceDatabaseId: CONFORMANCE_DATABASE_ID,
        name: input.name,
        databaseName,
        engine: 'postgres',
        mode: input.mode ?? 'live',
        status: 'ready',
        usable: true,
        expiresAt: input.expiresAt ?? null,
        createdBy: principal.workloadId,
        lastError: null,
        metadata: null,
        connection: {
            engine: 'postgres',
            host: 'postgres.internal',
            port: 5432,
            database: databaseName,
            username: 'app_user',
            credentialRef: `database-branch-credentials:${input.name}`,
        },
        createdAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
    }
}

function conformanceSecretLease(
    id: string,
    action: 'read' | 'rotate'
): Record<string, unknown> {
    return {
        id,
        action,
        status: 'active',
        issuedAt: FIXED_GENERATED_AT,
        expiresAt: '2026-01-02T00:05:00.000Z',
        revokedAt: null,
        usedAt: null,
    }
}

const CONFORMANCE_VOLUME_BACKUP_ID = '00000000-0000-4000-8000-0000000000f1'
const CONFORMANCE_VOLUME_BACKUP_CREATE_RUN_ID =
    '00000000-0000-4000-8000-0000000000f2'
const CONFORMANCE_VOLUME_BACKUP_RESTORE_RUN_ID =
    '00000000-0000-4000-8000-0000000000f3'
const CONFORMANCE_VOLUME_BACKUP_DRILL_RUN_ID =
    '00000000-0000-4000-8000-0000000000f4'
const CONFORMANCE_VOLUME_SNAPSHOT_OPERATION_ID =
    '00000000-0000-4000-8000-0000000000f6'
const CONFORMANCE_SECRET_BINDING_ID = '00000000-0000-4000-8000-0000000000e2'
const CONFORMANCE_SECRET_BINDING_LEASE_ID =
    '00000000-0000-4000-8000-0000000000e3'
const CONFORMANCE_PLATFORM_SECRET_BINDING_ID =
    '00000000-0000-4000-8000-0000000000e4'
const CONFORMANCE_PLATFORM_SECRET_ID = '00000000-0000-4000-8000-0000000000e5'
const CONFORMANCE_PLATFORM_SECRET_VERSION_ID =
    '00000000-0000-4000-8000-0000000000e6'
const CONFORMANCE_SECRET_RESOLVE_LEASE_ID =
    '00000000-0000-4000-8000-0000000000e7'
const CONFORMANCE_STEP_UP_PROOF_ID = '00000000-0000-4000-8000-0000000000e1'
const CONFORMANCE_STEP_UP_PROOF =
    'v1.00000000-0000-4000-8000-0000000000e1.conformance-nonce.signature'
const CONFORMANCE_DATABASE_CREDENTIAL_LEASE_ID =
    '00000000-0000-4000-8000-0000000000d2'
const CONFORMANCE_VOLUME_BACKUP_CHECKSUM = `sha256:${'b'.repeat(64)}`
const CONFORMANCE_VOLUME_SNAPSHOT_CHECKSUM = `sha256:${'c'.repeat(64)}`
const CONFORMANCE_DATABASE_PASSWORD = 'conformance-db-password'

function conformanceVolumeBackup(input?: {
    readonly id?: string
    readonly volumeName?: string
    readonly provider?: 'local' | 'docker' | 'kubernetes' | 'nomad' | 's3'
    readonly destination?: 'local' | 's3'
    readonly compression?: 'none' | 'gzip' | 'zstd'
}): Record<string, unknown> {
    const id = input?.id ?? CONFORMANCE_VOLUME_BACKUP_ID
    return {
        id,
        volumeName: input?.volumeName ?? 'data',
        provider: input?.provider ?? 'docker',
        destination: input?.destination ?? 'local',
        status: 'ready',
        sizeBytes: 1_048_576,
        checksum: CONFORMANCE_VOLUME_BACKUP_CHECKSUM,
        compression: input?.compression ?? 'gzip',
        storageLocation: `local://volume-backups/${id}.tar.gz`,
        credentialRef: null,
        manifest: { formatVersion: 1, fileCount: 3 },
        error: null,
        createdBy: 'wl_conformance',
        createdAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
        deletedAt: null,
    }
}

function conformanceVolumeBackupRun(
    id: string,
    backupId: string,
    kind: 'backup' | 'restore' | 'delete' | 'drill'
): Record<string, unknown> {
    return {
        id,
        backupId,
        kind,
        status: 'succeeded',
        error: null,
        startedAt: FIXED_GENERATED_AT,
        finishedAt: FIXED_GENERATED_AT,
    }
}

function conformancePlatformSecretBinding(): Record<string, unknown> {
    return {
        id: CONFORMANCE_PLATFORM_SECRET_BINDING_ID,
        organizationId: '00000000-0000-4000-8000-000000000001',
        projectId: '00000000-0000-4000-8000-000000000003',
        environmentId: '00000000-0000-4000-8000-000000000002',
        environment: 'test',
        serviceId: '00000000-0000-4000-8000-0000000000a1',
        deploymentId: 'dep_conformance',
        workloadId: 'wl_conformance',
        grantId: null,
        platformSecretId: CONFORMANCE_PLATFORM_SECRET_ID,
        platformSecretKey: 'BILLING_KEY',
        versionMode: 'pinned',
        pinnedVersion: 1,
        status: 'active',
        expiresAt: null,
        rotatedAt: null,
        revision: 1,
        createdBy: 'wl_conformance',
        createdAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
    }
}

function conformanceDatabaseCredentialLease(input?: {
    readonly role?: string | null
    readonly expiresAt?: string
    readonly overlapExpiresAt?: string | null
}): Record<string, unknown> {
    return {
        id: CONFORMANCE_DATABASE_CREDENTIAL_LEASE_ID,
        databaseId: CONFORMANCE_DATABASE_ID,
        engine: 'postgres',
        databaseName: 'app',
        username: 'app_user',
        role: input?.role ?? null,
        secretRef: 'database-credentials:primary',
        generation: 1,
        status: 'active',
        issuedAt: FIXED_GENERATED_AT,
        expiresAt: input?.expiresAt ?? '2026-01-02T00:15:00.000Z',
        overlapExpiresAt: input?.overlapExpiresAt ?? null,
        redeemedAt: null,
        revokedAt: null,
    }
}

function conformanceVolumeSnapshotOperation(input?: {
    readonly provider?: 'kubernetes' | 'nomad'
    readonly volumeName?: string
    readonly kind?: 'backup' | 'restore' | 'delete' | 'status'
    readonly snapshotClass?: string | null
    readonly restoreTargetVolume?: string | null
}): Record<string, unknown> {
    return {
        id: CONFORMANCE_VOLUME_SNAPSHOT_OPERATION_ID,
        serviceId: 'svc_conformance',
        deploymentId: 'dep_conformance',
        environment: 'test',
        provider: input?.provider ?? 'kubernetes',
        volumeName: input?.volumeName ?? 'data',
        kind: input?.kind ?? 'backup',
        status: 'ready',
        externalNamespace: 'default',
        externalName: 'snap-conformance-1',
        externalUid: 'snapshot-uid-conformance-1',
        snapshotClass:
            input?.snapshotClass === undefined
                ? 'csi-snapclass'
                : input.snapshotClass,
        artifactRef: 'k8s://default/volumesnapshots/snap-conformance-1',
        restoreTargetVolume: input?.restoreTargetVolume ?? null,
        sizeBytes: 1_073_741_824,
        checksum: CONFORMANCE_VOLUME_SNAPSHOT_CHECKSUM,
        refusal: null,
        error: null,
        createdAt: FIXED_GENERATED_AT,
        startedAt: FIXED_GENERATED_AT,
        finishedAt: FIXED_GENERATED_AT,
        updatedAt: FIXED_GENERATED_AT,
    }
}

const CONFORMANCE_STORAGE_VOLUME_STATS = {
    serviceId: 'svc_conformance',
    deploymentId: 'dep_conformance',
    environment: 'test',
    volumes: [
        {
            volumeName: 'data',
            mountPath: '/var/lib/app',
            provider: 'volume',
            status: 'ok',
            totalBytes: 1_073_741_824,
            freeBytes: 536_870_912,
            usedBytes: 536_870_912,
            inodesTotal: 1_000_000,
            inodesFree: 500_000,
            collectedAt: FIXED_GENERATED_AT,
            staleAfterMs: 60_000,
            reason: null,
            dependency: null,
            manualPath: null,
            warnings: [],
        },
    ],
    generatedAt: FIXED_GENERATED_AT,
} as const

function conformanceDatabaseConnectionDelivery(): Record<string, unknown> {
    const base = `/run/deployer-secrets/database/${CONFORMANCE_DATABASE_ID}`
    return {
        databaseId: CONFORMANCE_DATABASE_ID,
        engine: 'postgres',
        credentialRef: 'database-credentials:primary',
        source: 'managed_database_binding',
        files: [
            {
                id: 'env',
                path: `${base}.env`,
                mode: '0400',
                previousPath: `${base}.env.previous`,
            },
            {
                id: 'dsn',
                path: `${base}.dsn`,
                mode: '0400',
                previousPath: `${base}.dsn.previous`,
            },
        ],
        env: {
            DEPLOYER_DB_HOST: 'postgres.internal',
            DEPLOYER_DB_PORT: '5432',
            DEPLOYER_DB_NAME: 'app',
            DEPLOYER_DB_USER: 'app_user',
            DEPLOYER_DB_ENV_FILE: `${base}.env`,
            DEPLOYER_DB_DSN_FILE: `${base}.dsn`,
            DEPLOYER_DB_PREVIOUS_ENV_FILE: `${base}.env.previous`,
            DEPLOYER_DB_PREVIOUS_DSN_FILE: `${base}.dsn.previous`,
        },
        mount: {
            source: '/var/lib/deployer/secrets',
            target: '/run/deployer-secrets/database',
            readOnly: true,
        },
        leaseRequired: true,
        generatedAt: FIXED_GENERATED_AT,
    }
}

/** Persisted runtime log history fixture rows (oldest first). */
const HISTORY_LINES = [
    {
        id: 'hist_1',
        at: '2026-01-01T00:00:01.000Z',
        receivedAt: '2026-01-01T00:00:01.000Z',
        level: 'info',
        stream: 'stdout',
        message: 'checkout started',
        fields: { route: '/checkout' },
        traceparent: null,
        traceId: null,
        spanId: null,
        containerId: '',
        containerName: '',
        source: 'store',
        serviceId: 'svc_conformance',
        deploymentId: 'dep_conformance',
        environment: 'test',
    },
    {
        id: 'hist_2',
        at: '2026-01-01T00:00:02.000Z',
        receivedAt: '2026-01-01T00:00:02.000Z',
        level: 'warn',
        stream: 'stderr',
        message: 'checkout slow',
        fields: { route: '/checkout', durationMs: 1200 },
        traceparent: null,
        traceId: null,
        spanId: null,
        containerId: '',
        containerName: '',
        source: 'store',
        serviceId: 'svc_conformance',
        deploymentId: 'dep_conformance',
        environment: 'test',
    },
    {
        id: 'hist_3',
        at: '2026-01-01T00:00:03.000Z',
        receivedAt: '2026-01-01T00:00:03.000Z',
        level: 'info',
        stream: 'stdout',
        message: 'checkout completed',
        fields: { route: '/checkout', status: 200 },
        traceparent: null,
        traceId: null,
        spanId: null,
        containerId: '',
        containerName: '',
        source: 'store',
        serviceId: 'svc_conformance',
        deploymentId: 'dep_conformance',
        environment: 'test',
    },
] as const

/** Live tail fixture line returned after the stored history cursor. */
const LIVE_LINE = {
    id: 'hist_4',
    at: '2026-01-01T00:00:04.000Z',
    receivedAt: '2026-01-01T00:00:04.000Z',
    level: 'info',
    stream: 'stdout',
    message: 'live tail',
    fields: { live: true },
    traceparent: null,
    traceId: null,
    spanId: null,
    containerId: '',
    containerName: '',
    source: 'live',
    serviceId: 'svc_conformance',
    deploymentId: 'dep_conformance',
    environment: 'test',
} as const

const METRIC_TIMESTAMPS = {
    oldestAt: '2026-01-01T00:00:00.000Z',
    newestAt: '2026-01-01T00:10:00.000Z',
} as const

type LogHistoryLine = {
    readonly id: string
    readonly at: string
    readonly receivedAt: string
    readonly level: string
    readonly stream: string
    readonly message: string
    readonly fields: Record<string, unknown>
    readonly traceparent: string | null
    readonly traceId: string | null
    readonly spanId: string | null
    readonly containerId: string
    readonly containerName: string
    readonly source: string
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly environment: string | null
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(',')}]`
    }
    if (typeof value === 'object' && value !== null) {
        const entries = Object.keys(value)
            .sort()
            .map(
                (key) =>
                    `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`
            )
        return `{${entries.join(',')}}`
    }
    return JSON.stringify(value ?? null)
}

function hashJson(value: unknown): string {
    return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

function jsonValuesEqual(a: unknown, b: unknown): boolean {
    return canonicalJson(a) === canonicalJson(b)
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
    try {
        const parsed: unknown = JSON.parse(raw)
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            Array.isArray(parsed)
        ) {
            return undefined
        }
        return parsed as Record<string, unknown>
    } catch {
        return undefined
    }
}

function parseNonNegativeInt(raw: string | null): number | undefined {
    if (raw === null || !/^[0-9]+$/.test(raw)) return undefined
    return Number.parseInt(raw, 10)
}

const H04_ROUTING_MANUAL_PATH =
    'Operator → Project → Domains → verify the hostname, then add a route in fleet ingress.'
const H04_CDN_CONFIG_ID = '00000000-0000-4000-8000-000000000972'
const H04_CDN_SEED_PURGE_ID = '00000000-0000-4000-8000-000000000971'
const H04_GATEWAY_SESSION_ID = '00000000-0000-4000-8000-000000000902'
const H04_HOSTNAME_SEED_PENDING_ID = '00000000-0000-4000-8000-000000000911'
const H04_HOSTNAME_SEED_REMOVE_ID = '00000000-0000-4000-8000-000000000912'
const H04_PORT_SEED_PUBLICATION_ID = '00000000-0000-4000-8000-000000000922'
const H04_PORT_SEED_LEASE_ID = '00000000-0000-4000-8000-000000000921'
const H04_WEBHOOK_SEED_ENDPOINT_ID = '00000000-0000-4000-8000-000000000931'
const H04_WEBHOOK_SEED_DELETE_ENDPOINT_ID =
    '00000000-0000-4000-8000-000000000933'
const H04_WEBHOOK_SEED_SUBSCRIPTION_ID = '00000000-0000-4000-8000-000000000941'
const H04_WEBHOOK_SEED_DELETE_SUBSCRIPTION_ID =
    '00000000-0000-4000-8000-000000000942'
const H04_SIDECAR_SEED_ID = '00000000-0000-4000-8000-0000000009a1'
const H04_SIDECAR_SEED_REMOVE_ID = '00000000-0000-4000-8000-0000000009a3'

const ENABLED_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
const ENABLED_LOG_STREAMS = ['stdout', 'stderr'] as const
const METRIC_RANGES = ['1h', '6h', '24h', '7d', '30d'] as const
const USAGE_RANGES = ['1h', '24h', '7d', '30d'] as const

function healthSeedReport(principal: Principal): Record<string, unknown> {
    return {
        id: 'hrec_1',
        serviceId: principal.serviceId,
        deploymentId: principal.deploymentId,
        environment: principal.environment,
        environmentId: principal.environmentId ?? null,
        runner: 'node-agent',
        liveness: 'alive',
        readiness: 'ready',
        transition: 'first',
        previousReadiness: null,
        components: [{ name: 'api', liveness: 'alive', readiness: 'ready' }],
        dependencies: [{ name: 'db', status: 'healthy' }],
        details: null,
        reportedAt: '2026-01-01T00:00:00.000Z',
        receivedAt: '2026-01-01T00:00:00.000Z',
    }
}

const PAGE_ITEMS = [
    { id: 'item-1', position: 1 },
    { id: 'item-2', position: 2 },
    { id: 'item-3', position: 3 },
    { id: 'item-4', position: 4 },
    { id: 'item-5', position: 5 },
] as const

const SEED_IDEMPOTENCY_KEY = 'idem-seed'
const SEED_IDEMPOTENCY_BODY = Buffer.from('{"value":1}', 'utf8')
const SEED_IDEMPOTENCY_RESPONSE = {
    ok: true,
    value: 1,
    idempotencyKey: SEED_IDEMPOTENCY_KEY,
}

const SERVICES = [
    {
        name: 'worker',
        endpoint: 'http://worker:3000',
        healthy: true,
        replicas: 2,
        deploymentId: null,
    },
    {
        name: 'api',
        endpoint: 'http://api:3000',
        healthy: true,
        replicas: 1,
        deploymentId: 'dep_conformance',
    },
] as const

const CONFIG_SNAPSHOT = {
    revision: 'rev_conformance_1',
    etag: 'cfg_conformance_1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    env: { DEPLOYER_ENV: 'test' },
    settings: { logLevel: 'info' },
    redactedKeys: ['DATABASE_URL'],
} as const

const CONFIG_WATCH_EVENT = {
    revision: CONFIG_SNAPSHOT.revision,
    etag: CONFIG_SNAPSHOT.etag,
    updatedAt: CONFIG_SNAPSHOT.updatedAt,
    changedKeys: ['logLevel'],
    env: CONFIG_SNAPSHOT.env,
    settings: CONFIG_SNAPSHOT.settings,
    redactedKeys: CONFIG_SNAPSHOT.redactedKeys,
} as const

const FLAGS = [
    {
        id: 'flag_1',
        key: 'checkout.new',
        name: 'Checkout new',
        description: 'Conformance fixture flag',
        kind: 'boolean',
        value: true,
        enabled: true,
        scopeKind: 'platform',
        scopeRef: 'platform',
        projectId: null,
        environmentId: null,
        serviceId: null,
        priority: 100,
        rolloutPercentage: 100,
        rowVersion: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
    },
]

const FLAG_SNAPSHOT = {
    version: 'flags_conformance_1',
    etag: 'flags_conformance_1',
    generatedAt: '2026-01-01T00:00:00.000Z',
    subjectId: null,
    flags: FLAGS,
} as const

const FLAG_WATCH_EVENT = {
    version: FLAG_SNAPSHOT.version,
    etag: FLAG_SNAPSHOT.etag,
    generatedAt: FLAG_SNAPSHOT.generatedAt,
    subjectId: FLAG_SNAPSHOT.subjectId,
    changedKeys: ['checkout.new'],
    flags: FLAGS,
} as const

const CONFIG_HISTORY_EVENTS = [
    {
        revision: 'rev_conformance_0',
        etag: 'cfg_conformance_0',
        updatedAt: '2025-12-31T00:00:00.000Z',
        changedKeys: ['LOG_LEVEL'],
        env: { DEPLOYER_ENV: 'test' },
        settings: { logLevel: 'info' },
        redactedKeys: ['DATABASE_URL'],
        sequence: 1,
        cursor: 'wcur_config_0001',
        lastModified: '2025-12-31T00:00:00.000Z',
    },
    {
        ...CONFIG_WATCH_EVENT,
        sequence: 2,
        cursor: 'wcur_config_0002',
        lastModified: CONFIG_SNAPSHOT.updatedAt,
    },
] as const

const FLAG_HISTORY_EVENTS = [
    {
        ...FLAG_WATCH_EVENT,
        version: 'flags_conformance_0',
        etag: 'flags_conformance_0',
        generatedAt: '2025-12-31T00:00:00.000Z',
        changedKeys: [],
        flags: [],
        sequence: 1,
        cursor: 'wcur_flags_0001',
        lastModified: '2025-12-31T00:00:00.000Z',
    },
    {
        ...FLAG_WATCH_EVENT,
        sequence: 2,
        cursor: 'wcur_flags_0002',
        lastModified: FLAG_SNAPSHOT.generatedAt,
    },
] as const

type WatchCursorResult =
    | { readonly kind: 'none' }
    | { readonly kind: 'ok'; readonly index: number }
    | { readonly kind: 'invalid' }
    | { readonly kind: 'expired' }

function parseWatchCursor(
    raw: string | undefined,
    prefix: 'wcur_config_' | 'wcur_flags_',
    total: number
): WatchCursorResult {
    if (raw === undefined) return { kind: 'none' }
    if (!isOpaqueWatchCursorId(raw)) return { kind: 'invalid' }
    const match = new RegExp(`^${prefix}([0-9]{4})$`).exec(raw)
    if (match === null) return { kind: 'expired' }
    const index = Number.parseInt(match[1] ?? '', 10)
    if (index < 1 || index > total) return { kind: 'expired' }
    return { kind: 'ok', index }
}

const COLLECTOR_RUN_IDS: Readonly<Record<string, string>> = {
    'metric-history': '00000000-0000-4000-8000-000000000c01',
    'kubernetes-logs': '00000000-0000-4000-8000-000000000c02',
    'kubernetes-metrics': '00000000-0000-4000-8000-000000000c03',
    'nomad-logs': '00000000-0000-4000-8000-000000000c04',
    'nomad-metrics': '00000000-0000-4000-8000-000000000c05',
}

function conformanceCollectors(): Record<string, unknown>[] {
    return [
        {
            id: 'metric-history',
            provider: 'runtime',
            kind: 'history',
            enabled: true,
            availability: 'available',
            dependency: null,
            manualPath: null,
            refusalReason: null,
            lastRun: {
                status: 'succeeded',
                startedAt: FIXED_GENERATED_AT,
                finishedAt: FIXED_GENERATED_AT,
                counts: { samples: 12, rollups: 3, pruned: 0 },
                error: null,
                refusalReason: null,
                dependency: null,
            },
            state: {
                cursor: { sinceTime: FIXED_GENERATED_AT },
                checkpoint: null,
                leaseOwner: null,
                leaseExpiresAt: null,
                lastSuccessAt: FIXED_GENERATED_AT,
                lastError: null,
            },
        },
        {
            id: 'kubernetes-logs',
            provider: 'kubernetes',
            kind: 'logs',
            enabled: true,
            availability: 'refused',
            dependency: 'kubernetes-cluster',
            manualPath: 'Runtime -> Runners -> Kubernetes',
            refusalReason: 'collector_dependency_missing',
            lastRun: {
                status: 'refused',
                startedAt: FIXED_GENERATED_AT,
                finishedAt: FIXED_GENERATED_AT,
                counts: { logs: 0, skipped: 0, failed: 0 },
                error: null,
                refusalReason: 'collector_dependency_missing',
                dependency: 'kubernetes-cluster',
            },
            state: { leaseOwner: null, leaseExpiresAt: null, lastError: null },
        },
        {
            id: 'kubernetes-metrics',
            provider: 'kubernetes',
            kind: 'metrics',
            enabled: true,
            availability: 'refused',
            dependency: 'kubernetes-cluster',
            manualPath: 'Runtime -> Runners -> Kubernetes',
            refusalReason: 'collector_dependency_missing',
            lastRun: {
                status: 'refused',
                startedAt: FIXED_GENERATED_AT,
                finishedAt: FIXED_GENERATED_AT,
                counts: { samples: 0, rollups: 0, skipped: 0, failed: 0 },
                error: null,
                refusalReason: 'collector_dependency_missing',
                dependency: 'kubernetes-cluster',
            },
            state: { leaseOwner: null, leaseExpiresAt: null, lastError: null },
        },
        {
            id: 'nomad-logs',
            provider: 'nomad',
            kind: 'logs',
            enabled: true,
            availability: 'refused',
            dependency: 'nomad-cluster',
            manualPath: 'Runtime -> Runners -> Nomad',
            refusalReason: 'collector_dependency_missing',
            lastRun: {
                status: 'refused',
                startedAt: FIXED_GENERATED_AT,
                finishedAt: FIXED_GENERATED_AT,
                counts: { logs: 0, skipped: 0, failed: 0 },
                error: null,
                refusalReason: 'collector_dependency_missing',
                dependency: 'nomad-cluster',
            },
            state: { leaseOwner: null, leaseExpiresAt: null, lastError: null },
        },
        {
            id: 'nomad-metrics',
            provider: 'nomad',
            kind: 'metrics',
            enabled: true,
            availability: 'refused',
            dependency: 'nomad-cluster',
            manualPath: 'Runtime -> Runners -> Nomad',
            refusalReason: 'collector_dependency_missing',
            lastRun: {
                status: 'refused',
                startedAt: FIXED_GENERATED_AT,
                finishedAt: FIXED_GENERATED_AT,
                counts: { samples: 0, rollups: 0, skipped: 0, failed: 0 },
                error: null,
                refusalReason: 'collector_dependency_missing',
                dependency: 'nomad-cluster',
            },
            state: { leaseOwner: null, leaseExpiresAt: null, lastError: null },
        },
    ]
}

function accessLogSourceFixtures(): Record<string, unknown>[] {
    return [
        {
            source: 'traefik',
            available: true,
            status: 'available',
            eventCount: 1,
            dependency: 'traefik-access-log',
        },
        {
            source: 'docker',
            available: false,
            status: 'unavailable',
            dependency: 'docker-engine',
            manualPath: ACCESS_LOG_MANUAL_PATH,
            reason: 'access_log_source_unavailable',
        },
        {
            source: 'kubernetes',
            available: false,
            status: 'refused',
            dependency: 'kubernetes-cluster',
            manualPath: 'Runtime -> Runners -> Kubernetes',
            reason: 'cluster_not_configured',
        },
        {
            source: 'nomad',
            available: false,
            status: 'refused',
            dependency: 'nomad-cluster',
            manualPath: 'Runtime -> Runners -> Nomad',
            reason: 'cluster_not_configured',
        },
    ]
}

function scrapeConfigProvider(
    testCase: string | undefined
): Record<string, unknown> {
    if (testCase === 'provider-refused') {
        return {
            available: false,
            status: 'refused',
            dependency: 'metrics-scraper',
            manualPath: 'Operator -> Runtime -> Metrics',
            reason: 'scrape_provider_refused',
        }
    }
    return {
        available: false,
        status: 'unavailable',
        dependency: 'metrics-scraper',
        manualPath: 'Operator -> Runtime -> Metrics',
        reason: 'scrape_provider_unavailable',
    }
}

function defaultScrapeConfig(): Record<string, unknown> {
    return {
        configured: false,
        enabled: false,
        path: '/metrics',
        port: 0,
        scheme: 'http',
        intervalSeconds: 0,
        timeoutMs: 0,
        labels: {},
        authSecretConfigured: false,
        authSecretRefMasked: null,
        version: 0,
        updatedAt: null,
        source: 'none',
        applied: false,
        provider: scrapeConfigProvider(undefined),
    }
}

function evaluateFlagFixture(input: {
    readonly key: string
    readonly fallback: unknown
    readonly subjectId?: string
}): Record<string, unknown> {
    const fallbackKind = flagKindOf(input.fallback) ?? 'string'
    const flag = FLAGS.find((candidate) => candidate.key === input.key)
    if (flag === undefined) {
        return {
            key: input.key,
            value: input.fallback,
            kind: fallbackKind,
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        }
    }
    if (!flag.enabled) {
        return {
            key: input.key,
            value: input.fallback,
            kind: fallbackKind,
            source: 'fallback',
            reason: 'disabled',
            flagId: flag.id,
            scopeKind: flag.scopeKind,
        }
    }
    if (flag.kind !== fallbackKind) {
        return {
            key: input.key,
            value: input.fallback,
            kind: fallbackKind,
            source: 'fallback',
            reason: 'kind_mismatch',
            flagId: flag.id,
            scopeKind: flag.scopeKind,
        }
    }
    if (flag.rolloutPercentage < 100) {
        const subjectId = input.subjectId
        let bucket = 100
        if (subjectId !== undefined) {
            let hash = 0
            for (const char of `${flag.key}:${subjectId}`) {
                hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 100
            }
            bucket = hash
        }
        if (bucket >= flag.rolloutPercentage) {
            return {
                key: input.key,
                value: input.fallback,
                kind: fallbackKind,
                source: 'fallback',
                reason: 'rollout_excluded',
                flagId: flag.id,
                scopeKind: flag.scopeKind,
            }
        }
    }
    return {
        key: input.key,
        value: flag.value,
        kind: flag.kind,
        source: 'flag',
        reason: 'matched',
        flagId: flag.id,
        scopeKind: flag.scopeKind,
    }
}

const METRIC_STREAM_SAMPLES = [
    {
        id: 'ms_1',
        metric: 'container.cpu',
        kind: 'gauge',
        value: 0.25,
        labels: { container: 'web' },
        at: '2026-01-01T00:00:01.000Z',
    },
    {
        id: 'ms_2',
        metric: 'container.cpu',
        kind: 'gauge',
        value: 0.5,
        labels: { container: 'web' },
        at: '2026-01-01T00:00:02.000Z',
    },
    {
        id: 'ms_3',
        metric: 'container.memory',
        kind: 'gauge',
        value: 134_217_728,
        labels: { container: 'web' },
        at: '2026-01-01T00:00:03.000Z',
    },
] as const

function flagKindOf(
    value: unknown
): 'boolean' | 'string' | 'number' | 'json' | null {
    if (typeof value === 'boolean') return 'boolean'
    if (typeof value === 'string') return 'string'
    if (typeof value === 'number' && Number.isFinite(value)) return 'number'
    if (Array.isArray(value)) return 'json'
    if (typeof value === 'object' && value !== null) return 'json'
    return null
}

type CursorResult =
    | { readonly kind: 'none' }
    | { readonly kind: 'ok'; readonly index: number }
    | { readonly kind: 'invalid' }
    | { readonly kind: 'expired' }

function parseCursor(raw: string | undefined): CursorResult {
    if (raw === undefined) return { kind: 'none' }
    const match = /^cur_([0-9]+)$/.exec(raw)
    if (match === null) return { kind: 'invalid' }
    const numeric = Number.parseInt(match[1] ?? '', 10)
    if (numeric < 1) return { kind: 'expired' }
    return { kind: 'ok', index: numeric }
}

function logLinesAfter(
    cursor: number | undefined
): (typeof LOG_LINES)[number][] {
    return LOG_LINES.filter((line) => {
        const numeric = Number.parseInt(line.id.slice('cur_'.length), 10)
        return cursor === undefined || numeric > cursor
    })
}

function tailFields(line: (typeof LOG_LINES)[number]): Record<string, unknown> {
    return {
        container: { id: line.containerId, name: line.containerName },
        route: '/orders',
    }
}

function tailFieldSelectorMatches(
    fields: Record<string, unknown>,
    selector: string
): boolean {
    let current: unknown = fields
    for (const part of selector.split('.')) {
        if (typeof current !== 'object' || current === null) return false
        const key = part.replace(/\[\d+\]/g, '')
        current = (current as Record<string, unknown>)[key]
        if (current === undefined) return false
    }
    return true
}

function tailLinePayload(
    line: (typeof LOG_LINES)[number],
    index: number,
    mode: string
): Record<string, unknown> {
    return {
        id: line.id,
        cursor: `tail_${String(index)}`,
        at: line.at,
        containerId: line.containerId,
        containerName: line.containerName,
        source: 'docker',
        stream: line.stream,
        level: line.level,
        format: mode,
        text: line.text,
        message: line.text,
        fields: tailFields(line),
    }
}

function writeSseFrame(
    response: ServerResponse,
    frame: {
        event: string
        id?: string
        data?: unknown
        retry?: number
    },
    eol = '\n'
): void {
    const lines: string[] = []
    if (frame.retry !== undefined) lines.push(`retry: ${String(frame.retry)}`)
    if (frame.id !== undefined) lines.push(`id: ${frame.id}`)
    lines.push(`event: ${frame.event}`)
    if (frame.data !== undefined)
        lines.push(`data: ${JSON.stringify(frame.data)}`)
    response.write(`${lines.join(eol)}${eol}${eol}`)
}

function writeSseComment(
    response: ServerResponse,
    text: string,
    eol = '\n'
): void {
    response.write(`: ${text}${eol}${eol}`)
}

function writeSseClose(
    response: ServerResponse,
    reason: string,
    eol = '\n'
): void {
    if (reason === 'end') {
        // Match the runtime transport's normal end frame: `event: close` with
        // no data payload (clients treat data-less close as normal end).
        response.write(`event: close${eol}${eol}`)
    } else {
        writeSseFrame(response, { event: 'close', data: { reason } }, eol)
    }
    response.end()
}

function startSse(response: ServerResponse): void {
    response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'x-accel-buffering': 'no',
    })
}

type ErrorPayload = {
    readonly status: number
    readonly code: RuntimeErrorCode
    readonly message: string
    readonly reason?: string
    readonly retryable?: boolean
    readonly retryAfterMs?: number
    readonly minVersion?: number
    readonly maxVersion?: number
    readonly actualVersion?: number | string
    readonly details?: Record<string, unknown>
    readonly headers?: Record<string, string>
}

type BodyReadResult =
    | { readonly ok: true; readonly body: Buffer }
    | { readonly ok: false; readonly kind: 'too_large' | 'aborted' }

export class FakeAgent {
    readonly socketPath: string
    readonly directory: string | undefined
    readonly features: readonly RuntimeFeature[]
    private readonly server: Server
    private readonly bodyLimitBytes: number
    private readonly maxTimeoutMs: number
    readonly heartbeatMs: number
    private readonly openapiDocument: unknown
    private readonly startedAt = new Date().toISOString()
    private readonly idempotency = new Map<
        string,
        { readonly body: Buffer; readonly response: Record<string, unknown> }
    >()
    private readonly emittedLogs: LogHistoryLine[] = []
    private emittedCounter = 0
    private scrapeConfig: Record<string, unknown> = defaultScrapeConfig()
    private readonly logsEmitIdempotency = new Map<
        string,
        { readonly hash: string; readonly response: Record<string, unknown> }
    >()
    private readonly healthReports: Record<string, unknown>[] = []
    private healthCounter = 1
    private readonly healthReportIdempotency = new Map<
        string,
        { readonly hash: string; readonly response: Record<string, unknown> }
    >()
    private readonly databaseBranches = new Map<
        string,
        Record<string, unknown>[]
    >()
    private branchSequence = 0xb1
    private readonly processes = new Map<string, Record<string, unknown>>()
    private processPolicy = conformanceProcessPolicy()
    private processSequence = 0x110
    private execSequence = 0x610
    private readonly tasks = new Map<string, Record<string, unknown>>()
    private taskSequence = 0x210
    private readonly jobs = new Map<string, Record<string, unknown>>()
    private jobSequence = 0x310
    private readonly schedules = new Map<string, Record<string, unknown>>()
    private scheduleSequence = 0x410
    private readonly scheduleRuns = new Map<string, Record<string, unknown>[]>()
    private runSequence = 0x510
    private readonly eventsById = new Map<
        string,
        {
            readonly fingerprint: string
            readonly response: Record<string, unknown>
            readonly lifecycle: Record<string, unknown>
        }
    >()
    private readonly lifecycleEvents: Record<string, unknown>[] = []
    private eventSequence = 0
    private readonly mutationIdempotency = new Map<
        string,
        { readonly hash: string; readonly response: Record<string, unknown> }
    >()
    private readonly gatewaySessions = new Map<
        string,
        Record<string, unknown>
    >()
    private readonly h04Hostnames = new Map<string, Record<string, unknown>>()
    private h04HostnameSequence = 0x912
    private readonly h04Publications = new Map<
        string,
        Record<string, unknown>
    >()
    private h04PublicationSequence = 0x922
    private readonly h04WebhookEndpoints = new Map<
        string,
        Record<string, unknown>
    >()
    private h04WebhookEndpointSequence = 0x933
    private readonly h04WebhookSubscriptions = new Map<
        string,
        Record<string, unknown>
    >()
    private h04WebhookSubscriptionSequence = 0x942
    private readonly h04CdnPurges = new Map<string, Record<string, unknown>>()
    private h04CdnPurgeSequence = 0x980
    private readonly h04Sidecars = new Map<string, Record<string, unknown>>()
    private h04SidecarSequence = 0x9a3
    private closed = false
    private closePromise: Promise<void> | undefined

    static async start(options: FakeAgentOptions = {}): Promise<FakeAgent> {
        let directory: string | undefined
        let socketPath = options.socketPath
        try {
            if (socketPath === undefined) {
                directory = mkdtempSync(join(tmpdir(), 'deployer-rt-'))
                socketPath = join(directory, 'r.sock')
            } else {
                mkdirSync(dirname(socketPath), { recursive: true })
            }
            const agent = new FakeAgent({ ...options, socketPath, directory })
            await agent.listen()
            return agent
        } catch (error) {
            if (directory !== undefined) {
                rmSync(directory, { recursive: true, force: true })
            }
            if (error instanceof FakeAgentUnavailableError) throw error
            const errno =
                typeof error === 'object' && error !== null && 'code' in error
                    ? String((error as { code?: unknown }).code)
                    : undefined
            const message =
                error instanceof Error ? error.message : String(error)
            throw new FakeAgentUnavailableError(
                'socket-bind-failed',
                message,
                errno
            )
        }
    }

    private constructor(
        options: FakeAgentOptions & {
            readonly socketPath: string
            readonly directory: string | undefined
        }
    ) {
        this.socketPath = options.socketPath
        this.directory = options.directory
        this.features = [...(options.features ?? RUNTIME_FEATURES)]
        this.bodyLimitBytes =
            options.bodyLimitBytes ?? RUNTIME_DEFAULT_BODY_LIMIT_BYTES
        this.maxTimeoutMs =
            options.maxTimeoutMs ?? RUNTIME_DEFAULT_SERVER_TIMEOUT_MS
        this.heartbeatMs = options.heartbeatMs ?? RUNTIME_DEFAULT_HEARTBEAT_MS
        this.openapiDocument = options.openapiDocument
        this.idempotency.set(SEED_IDEMPOTENCY_KEY, {
            body: SEED_IDEMPOTENCY_BODY,
            response: SEED_IDEMPOTENCY_RESPONSE,
        })
        this.seedRuntimeAppState()
        this.server = createServer(
            // node:http forwards net.ServerOptions (allowHalfOpen) at runtime;
            // @types/node's http.ServerOptions type omits it.
            { allowHalfOpen: true } as never,
            (request, response) => {
                void this.handle(request, response).catch(() => {
                    if (!response.headersSent) {
                        response.writeHead(500, {
                            'content-type': 'application/json',
                        })
                        response.end(
                            JSON.stringify({
                                code: 'INTERNAL',
                                message: 'Internal server error',
                            })
                        )
                    } else if (!response.writableEnded) {
                        response.end()
                    }
                })
            }
        )
    }

    private seedRuntimeAppState(): void {
        const principal = FULL_APP_PRINCIPAL
        this.processes.set(
            CONFORMANCE_PROCESS_ID,
            conformanceProcess(principal, {
                id: CONFORMANCE_PROCESS_ID,
                name: 'web',
                image: CONFORMANCE_IMAGE,
                imageDigest: CONFORMANCE_IMAGE_DIGEST,
                command: ['node', 'server.js'],
                ttlSeconds: 3600,
            })
        )
        this.tasks.set(
            CONFORMANCE_TASK_ID,
            conformanceTask(principal, {
                taskId: CONFORMANCE_TASK_ID,
                command: ['node', 'task.js'],
                timeoutMs: 10_000,
                ttlSeconds: 600,
                maxOutputBytes: 65_536,
            })
        )
        this.jobs.set(
            CONFORMANCE_JOB_ID,
            conformanceJob(principal, {
                id: CONFORMANCE_JOB_ID,
                name: 'conformance-job',
                status: 'completed',
                payload: { ok: true },
                result: { ok: true },
                completedAt: FIXED_GENERATED_AT,
            })
        )
        this.jobs.set(
            CONFORMANCE_QUEUED_JOB_ID,
            conformanceJob(principal, {
                id: CONFORMANCE_QUEUED_JOB_ID,
                name: 'queued-job',
                status: 'queued',
                payload: { queued: true },
            })
        )
        const schedule = conformanceSchedule(principal, {
            id: CONFORMANCE_SCHEDULE_ID,
            name: 'conformance-nightly',
            description: 'Conformance schedule fixture',
            command: ['node', 'job.js'],
            lastRunAt: FIXED_GENERATED_AT,
            runCount: 1,
        })
        this.schedules.set(CONFORMANCE_SCHEDULE_ID, schedule)
        this.schedules.set(
            CONFORMANCE_DELETABLE_SCHEDULE_ID,
            conformanceSchedule(principal, {
                id: CONFORMANCE_DELETABLE_SCHEDULE_ID,
                name: 'conformance-deletable',
                command: ['true'],
            })
        )
        this.scheduleRuns.set(CONFORMANCE_SCHEDULE_ID, [
            conformanceScheduleRun(principal, {
                id: CONFORMANCE_SCHEDULE_RUN_ID,
                scheduleId: CONFORMANCE_SCHEDULE_ID,
                trigger: 'schedule',
                actorType: 'scheduler',
                actorId: null,
                status: 'succeeded',
                startedAt: FIXED_GENERATED_AT,
                finishedAt: FIXED_GENERATED_AT,
            }),
        ])
        const seeded = seedLifecycleEvents(principal)
        for (const lifecycle of seeded) {
            this.lifecycleEvents.push(lifecycle)
            const eventId = String(lifecycle.eventId)
            const response = {
                eventId,
                type: String(lifecycle.type),
                category: String(lifecycle.category),
                accepted: true,
                replayed: false,
                publishedAt: String(lifecycle.publishedAt),
            }
            this.eventsById.set(eventId, {
                fingerprint: eventFingerprint({
                    eventId,
                    type: String(lifecycle.type),
                    category: String(lifecycle.category),
                    payload: lifecycle.payload as Record<string, unknown>,
                }),
                response,
                lifecycle,
            })
        }
        this.eventSequence = seeded.length
        this.seedH04State(principal)
    }

    private seedH04State(principal: Principal): void {
        const gatewaySession: Record<string, unknown> = {
            sessionId: H04_GATEWAY_SESSION_ID,
            principalKind: 'workload',
            workloadId: principal.workloadId,
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            appInstanceId: null,
            appInstanceLabel: null,
            organizationId: principal.organizationId ?? null,
            nodeId: principal.node,
            audience: 'runtime-gateway',
            scopes: [...principal.scopes],
            issuedAt: FIXED_GENERATED_AT,
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, 900),
            jti: 'jti_conformance_session',
            revokedAt: null,
        }
        this.gatewaySessions.set(H04_GATEWAY_SESSION_ID, gatewaySession)

        const hostnameRequest = (
            id: string,
            host: string,
            token: string
        ): Record<string, unknown> => ({
            id,
            host,
            pathPrefix: '/',
            scheme: 'https',
            status: 'pending_verification',
            verification: {
                method: 'txt_record',
                recordName: `_deployer-verify.${host}`,
                recordValue: token,
                verifiedAt: null,
                lastCheckedAt: null,
            },
            routing: {
                status: 'unrouted',
                provider: null,
                ref: null,
                refusal: null,
            },
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        })
        const pendingHostname = hostnameRequest(
            H04_HOSTNAME_SEED_PENDING_ID,
            'app.conformance.example',
            'deployer-verify-conformance-token'
        )
        const removeHostname = hostnameRequest(
            H04_HOSTNAME_SEED_REMOVE_ID,
            'remove.conformance.example',
            'deployer-verify-conformance-remove'
        )
        this.h04Hostnames.set(H04_HOSTNAME_SEED_PENDING_ID, pendingHostname)
        this.h04Hostnames.set(H04_HOSTNAME_SEED_REMOVE_ID, removeHostname)

        const seededPublication: Record<string, unknown> = {
            id: H04_PORT_SEED_PUBLICATION_ID,
            leaseId: H04_PORT_SEED_LEASE_ID,
            targetPort: 8080,
            publicPort: 30080,
            publicHost: 'ports.conformance.example',
            protocol: 'tcp',
            publicUrl: null,
            status: 'allocated',
            processId: CONFORMANCE_PROCESS_ID,
            sidecarId: null,
            ingress: { provider: null, routeId: null, routeName: null },
            refusal: null,
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, 3600),
            releasedAt: null,
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        }
        this.h04Publications.set(
            H04_PORT_SEED_PUBLICATION_ID,
            seededPublication
        )

        const webhookEndpoint = (
            id: string,
            name: string,
            publicToken: string
        ): Record<string, unknown> => ({
            id,
            name,
            enabled: true,
            eventFilters: ['*'],
            maxBodyBytes: 65536,
            rateLimitPerMinute: 60,
            forwardTimeoutMs: 10000,
            publicPath: `/app-webhooks/inbound/${publicToken}`,
            publicBaseUrlConfigured: false,
            signingSecretRotatedAt: null,
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        })
        this.h04WebhookEndpoints.set(
            H04_WEBHOOK_SEED_ENDPOINT_ID,
            webhookEndpoint(
                H04_WEBHOOK_SEED_ENDPOINT_ID,
                'conformance-inbound',
                'whpub_conformance_inbound'
            )
        )
        this.h04WebhookEndpoints.set(
            H04_WEBHOOK_SEED_DELETE_ENDPOINT_ID,
            webhookEndpoint(
                H04_WEBHOOK_SEED_DELETE_ENDPOINT_ID,
                'conformance-inbound-deletable',
                'whpub_conformance_inbound_delete'
            )
        )

        const webhookSubscription = (
            id: string,
            name: string
        ): Record<string, unknown> => ({
            id,
            name,
            url: 'https://hooks.example.com/deployer',
            enabled: true,
            eventFilters: ['*'],
            timeoutMs: 10000,
            maxAttempts: 5,
            backoffBaseMs: 1000,
            backoffMaxMs: 60000,
            secretRotatedAt: null,
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        })
        this.h04WebhookSubscriptions.set(
            H04_WEBHOOK_SEED_SUBSCRIPTION_ID,
            webhookSubscription(
                H04_WEBHOOK_SEED_SUBSCRIPTION_ID,
                'conformance-outbound'
            )
        )
        this.h04WebhookSubscriptions.set(
            H04_WEBHOOK_SEED_DELETE_SUBSCRIPTION_ID,
            webhookSubscription(
                H04_WEBHOOK_SEED_DELETE_SUBSCRIPTION_ID,
                'conformance-outbound-deletable'
            )
        )

        const seededPurge: Record<string, unknown> = {
            id: H04_CDN_SEED_PURGE_ID,
            kind: 'urls',
            targets: { urls: ['https://api.example.com/'] },
            hosts: ['api.example.com'],
            configIds: [H04_CDN_CONFIG_ID],
            status: 'succeeded',
            hostResults: [
                {
                    host: 'api.example.com',
                    configId: H04_CDN_CONFIG_ID,
                    provider: 'cloudflare',
                    status: 'purged',
                    reasonCode: null,
                    detail: {},
                },
            ],
            refusal: null,
            idempotencyKey: null,
            requestFingerprint: hashJson({
                kind: 'urls',
                urls: ['https://api.example.com/'],
            }),
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
            completedAt: FIXED_GENERATED_AT,
        }
        this.h04CdnPurges.set(H04_CDN_SEED_PURGE_ID, seededPurge)

        const sidecar = (
            id: string,
            name: string,
            status: 'running' | 'stopped'
        ): Record<string, unknown> => ({
            id,
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            workloadId: principal.workloadId,
            nodeId: principal.node,
            parentProcessId: CONFORMANCE_PROCESS_ID,
            name,
            image: CONFORMANCE_IMAGE,
            imageDigest: CONFORMANCE_IMAGE_DIGEST,
            command: ['node', 'sidecar.js'],
            status,
            containerId: `ctr_${id.replace(/-/g, '').slice(-12)}`,
            exitCode: status === 'stopped' ? 0 : null,
            restartCount: 0,
            pidsLimit: 256,
            memoryBytes: 268_435_456,
            nanoCpus: 500_000_000,
            diskBytes: 1_073_741_824,
            spec: {
                env: { LOG_LEVEL: 'info' },
                ports: [{ port: 3000, protocol: 'tcp' }],
                restartPolicy: 'no',
                ttlSeconds: 3600,
            },
            ownershipLabels: {
                ...CONFORMANCE_OWNERSHIP_LABELS,
                'deployer.service-id': principal.serviceId,
                'deployer.deployment-id': principal.deploymentId,
                'deployer.environment': principal.environment,
                'deployer.workload-id': principal.workloadId,
            },
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, 3600),
            stoppedAt: status === 'stopped' ? FIXED_GENERATED_AT : null,
            removedAt: null,
            lastError: null,
            health: {
                status: status === 'running' ? 'healthy' : 'unknown',
                source: status === 'running' ? 'engine' : 'none',
                reason: status === 'running' ? null : 'sidecar_stopped',
            },
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        })
        this.h04Sidecars.set(
            H04_SIDECAR_SEED_ID,
            sidecar(H04_SIDECAR_SEED_ID, 'conformance-sidecar', 'running')
        )
        this.h04Sidecars.set(
            H04_SIDECAR_SEED_REMOVE_ID,
            sidecar(
                H04_SIDECAR_SEED_REMOVE_ID,
                'conformance-sidecar-remove',
                'stopped'
            )
        )
    }

    private uuidFromSequence(sequence: number): string {
        return `00000000-0000-4000-8000-${sequence.toString(16).padStart(12, '0')}`
    }

    private nextProcessId(): string {
        this.processSequence += 1
        return this.uuidFromSequence(this.processSequence)
    }

    private nextExecId(): string {
        this.execSequence += 1
        return this.uuidFromSequence(this.execSequence)
    }

    private nextTaskId(): string {
        this.taskSequence += 1
        return this.uuidFromSequence(this.taskSequence)
    }

    private nextJobId(): string {
        this.jobSequence += 1
        return this.uuidFromSequence(this.jobSequence)
    }

    private nextScheduleId(): string {
        this.scheduleSequence += 1
        return this.uuidFromSequence(this.scheduleSequence)
    }

    private nextRunId(): string {
        this.runSequence += 1
        return this.uuidFromSequence(this.runSequence)
    }

    private requireRoute(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        scope: string,
        feature: RuntimeFeature
    ): boolean {
        if (!this.requireScope(response, requestId, principal, scope))
            return false
        if (!this.requireFeature(response, requestId, feature)) return false
        return true
    }

    private sendQuotaExceeded(
        response: ServerResponse,
        requestId: string,
        message: string
    ): void {
        this.sendError(response, requestId, {
            status: 429,
            code: 'RESOURCE_EXHAUSTED',
            message,
            reason: 'quota_exceeded',
            retryable: true,
            retryAfterMs: 1000,
            headers: { 'retry-after': '1' },
        })
    }

    private sendRuntimeUnavailable(
        response: ServerResponse,
        requestId: string,
        message: string,
        reason: string
    ): void {
        this.sendError(response, requestId, {
            status: 503,
            code: 'UNAVAILABLE',
            message,
            reason,
            retryable: true,
        })
    }

    private handleMutationIdempotency(
        response: ServerResponse,
        requestId: string,
        namespace: string,
        rawKey: string | undefined,
        bodyHash: string
    ): boolean {
        if (rawKey === undefined || rawKey === '') return false
        const existing = this.mutationIdempotency.get(`${namespace}:${rawKey}`)
        if (existing === undefined) return false
        if (existing.hash !== bodyHash) {
            this.sendError(response, requestId, {
                status: 409,
                code: 'CONFLICT',
                message:
                    'Idempotency-Key was already used with a different request body',
                reason: 'idempotency_conflict',
                retryable: false,
            })
            return true
        }
        this.sendJson(response, 200, structuredClone(existing.response))
        return true
    }

    private storeMutationIdempotency(
        namespace: string,
        rawKey: string | undefined,
        bodyHash: string,
        responseBody: Record<string, unknown>
    ): void {
        if (rawKey === undefined || rawKey === '') return
        this.mutationIdempotency.set(`${namespace}:${rawKey}`, {
            hash: bodyHash,
            response: structuredClone(responseBody),
        })
        while (this.mutationIdempotency.size > 256) {
            const oldest = this.mutationIdempotency.keys().next().value
            if (oldest === undefined) break
            this.mutationIdempotency.delete(oldest)
        }
    }

    private listen(): Promise<void> {
        return new Promise((resolve, reject) => {
            const onError = (error: Error): void => {
                this.server.removeListener('listening', onListening)
                reject(error)
            }
            const onListening = (): void => {
                this.server.removeListener('error', onError)
                resolve()
            }
            this.server.once('error', onError)
            this.server.once('listening', onListening)
            this.server.listen(this.socketPath)
        })
    }

    async close(): Promise<void> {
        this.closePromise ??= this.finishClose()
        return this.closePromise
    }

    private async finishClose(): Promise<void> {
        if (this.closed) return
        this.closed = true
        await new Promise<void>((resolve) => {
            this.server.close(() => {
                resolve()
            })
            this.server.closeAllConnections()
        })
        if (this.directory !== undefined) {
            rmSync(this.directory, { recursive: true, force: true })
        } else {
            rmSync(this.socketPath, { force: true })
            rmSync(`${this.socketPath}.ready`, { force: true })
        }
    }

    private async handle(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        const requestId = resolveRequestId(request.headers)
        setCommonHeaders(response, requestId)
        const method = (request.method ?? 'GET').toUpperCase()
        const url = new URL(request.url ?? '/', 'http://deployer')
        const path = url.pathname

        if (path === RUNTIME_HEALTH_PATH) {
            this.sendJson(response, 200, {
                status: 'ok',
                state: 'listening',
                pid: process.pid,
                startedAt: this.startedAt,
                inFlight: 0,
            })
            return
        }
        if (path === RUNTIME_OPENAPI_PATH) {
            const document = this.openapiDocument ?? this.readOpenApiDocument()
            if (document === undefined) {
                this.sendError(response, requestId, {
                    status: 503,
                    code: 'UNAVAILABLE',
                    message: 'OpenAPI document is unavailable',
                    reason: 'spec_unavailable',
                    retryable: true,
                })
                return
            }
            this.sendJson(response, 200, document)
            return
        }

        if (!(path === '/api' || path.startsWith('/api/'))) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: 'Not found',
            })
            return
        }

        if (this.exceedsDeclaredBodyLimit(request)) {
            this.sendError(response, requestId, {
                status: 413,
                code: 'RESOURCE_EXHAUSTED',
                message: `The request body must be at most ${String(this.bodyLimitBytes)} bytes`,
                reason: 'body_too_large',
                retryable: false,
                headers: { connection: 'close' },
            })
            response.shouldKeepAlive = false
            return
        }

        if (!this.checkVersion(request, response, requestId)) return

        const auth = this.authenticate(request)
        if (auth.kind === 'reject') {
            this.sendError(response, requestId, {
                status: 401,
                code: 'UNAUTHENTICATED',
                message: 'A valid workload token is required',
                ...(auth.reason === undefined ? {} : { reason: auth.reason }),
                retryable: false,
            })
            return
        }
        const principal = auth.principal
        const credential = auth.credential

        if (path === '/api/v1/meta' && method === 'GET') {
            this.sendJson(response, 200, {
                protocolVersion: RUNTIME_PROTOCOL_VERSION,
                minProtocolVersion: RUNTIME_PROTOCOL_MIN_VERSION,
                maxProtocolVersion: RUNTIME_PROTOCOL_MAX_VERSION,
                features: this.features,
            })
            return
        }
        if (path === '/api/v1/meta/whoami' && method === 'GET') {
            if (!this.requireFeature(response, requestId, 'identity')) return
            this.sendJson(response, 200, {
                workloadId: principal.workloadId,
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                projectId: principal.projectId,
                environment: principal.environment,
                node: principal.node,
                scopes: [...principal.scopes],
                protocolVersion: RUNTIME_PROTOCOL_VERSION,
                ...(principal.organizationId === undefined
                    ? {}
                    : { organizationId: principal.organizationId }),
                ...(principal.environmentId === undefined
                    ? {}
                    : { environmentId: principal.environmentId }),
                ...(principal.gen === undefined ? {} : { gen: principal.gen }),
                ...(principal.exp === undefined ? {} : { exp: principal.exp }),
                ...(principal.jti === undefined ? {} : { jti: principal.jti }),
                ...(principal.aud === undefined ? {} : { aud: principal.aud }),
                ...(principal.nodes === undefined
                    ? {}
                    : { nodes: [...principal.nodes] }),
                features: [...this.features],
                effectivePolicy: conformanceEffectivePolicy(this.features),
                quota: { ...RUNTIME_USAGE_QUOTA_DEFAULTS },
            })
            return
        }
        if (path === '/api/v1/meta/deployment' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'identity'))
                return
            if (!this.requireFeature(response, requestId, 'identity')) return
            this.sendJson(response, 200, {
                organizationId:
                    principal.organizationId ??
                    '00000000-0000-4000-8000-000000000001',
                projectId: principal.projectId,
                environmentId:
                    principal.environmentId ??
                    '00000000-0000-4000-8000-000000000002',
                environment: principal.environment,
                deploymentId: principal.deploymentId,
                serviceId: principal.serviceId,
                node: principal.node,
                release: '2026.12.15-conformance',
                image: 'ghcr.io/deployer/conformance:1',
                replicas: 1,
                startedAt: '2026-01-01T00:00:00.000Z',
            })
            return
        }
        if (path === '/api/v1/auth/peer-assertion' && method === 'POST') {
            await this.handlePeerAssertion(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/auth/peer/verify' && method === 'POST') {
            await this.handlePeerVerify(request, response, requestId, principal)
            return
        }
        if (path === '/api/v1/access-log' && method === 'GET') {
            this.handleAccessLogQuery(
                request,
                response,
                requestId,
                principal,
                url
            )
            return
        }
        if (path === '/api/v1/access-log/sources' && method === 'GET') {
            this.handleAccessLogSources(response, requestId, principal)
            return
        }
        if (path === '/api/v1/discovery/services' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'discovery'))
                return
            if (!this.requireFeature(response, requestId, 'discovery')) return
            this.sendJson(response, 200, { services: [...SERVICES] })
            return
        }
        const discoveryWaitMatch =
            /^\/api\/v1\/discovery\/services\/([^/]+)\/wait$/.exec(path)
        if (discoveryWaitMatch !== null && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'discovery'))
                return
            if (!this.requireFeature(response, requestId, 'discovery')) return
            const timeoutRaw = url.searchParams.get('timeoutMs')
            if (timeoutRaw !== null) {
                if (!/^[0-9]+$/.test(timeoutRaw)) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message:
                            'timeoutMs must be an integer between 1 and 30000',
                        reason: 'invalid_timeout',
                    })
                    return
                }
                const timeoutMs = Number.parseInt(timeoutRaw, 10)
                if (timeoutMs < 1 || timeoutMs > 30_000) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message:
                            'timeoutMs must be an integer between 1 and 30000',
                        reason: 'invalid_timeout',
                    })
                    return
                }
            }
            const pollRaw = url.searchParams.get('pollIntervalMs')
            if (pollRaw !== null) {
                if (!/^[0-9]+$/.test(pollRaw)) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message:
                            'pollIntervalMs must be an integer between 50 and 5000',
                        reason: 'invalid_poll_interval',
                    })
                    return
                }
                const pollIntervalMs = Number.parseInt(pollRaw, 10)
                if (pollIntervalMs < 50 || pollIntervalMs > 5_000) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message:
                            'pollIntervalMs must be an integer between 50 and 5000',
                        reason: 'invalid_poll_interval',
                    })
                    return
                }
            }
            let name: string
            try {
                name = decodeURIComponent(discoveryWaitMatch[1] ?? '')
            } catch {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid service name',
                    reason: 'invalid_service_name',
                })
                return
            }
            const service = SERVICES.find(
                (candidate) => candidate.name === name
            )
            if (service === undefined) {
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: `Service ${name} was not found`,
                    reason: 'service_not_found',
                })
                return
            }
            this.sendJson(response, 200, service)
            return
        }
        const discoveryResolveMatch =
            /^\/api\/v1\/discovery\/services\/([^/]+)$/.exec(path)
        if (discoveryResolveMatch !== null && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'discovery'))
                return
            if (!this.requireFeature(response, requestId, 'discovery')) return
            let name: string
            try {
                name = decodeURIComponent(discoveryResolveMatch[1] ?? '')
            } catch {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid service name',
                    reason: 'invalid_service_name',
                })
                return
            }
            const service = SERVICES.find(
                (candidate) => candidate.name === name
            )
            if (service === undefined) {
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: `Service ${name} was not found`,
                    reason: 'service_not_found',
                })
                return
            }
            this.sendJson(response, 200, service)
            return
        }
        if (path === '/api/v1/logs' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'logs.read'))
                return
            if (!this.requireFeature(response, requestId, 'logs')) return
            const limitRaw = url.searchParams.get('limit')
            let limit = 300
            if (limitRaw !== null) {
                if (!/^[0-9]+$/.test(limitRaw)) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message: 'limit must be an integer between 1 and 5000',
                        reason: 'invalid_limit',
                    })
                    return
                }
                limit = Number.parseInt(limitRaw, 10)
                if (limit < 1 || limit > 5000) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message: 'limit must be an integer between 1 and 5000',
                        reason: 'invalid_limit',
                    })
                    return
                }
            }
            this.sendJson(response, 200, {
                lines: LOG_LINES.slice(0, limit),
                truncated: false,
            })
            return
        }
        if (path === '/api/v1/logs/stream' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'logs.read'))
                return
            if (!this.requireFeature(response, requestId, 'logs')) return
            await this.handleLogsStream(request, response, requestId, url)
            return
        }
        if (path === '/api/v1/logs/emit' && method === 'POST') {
            await this.handleLogsEmit(request, response, requestId, principal)
            return
        }
        if (path === '/api/v1/logs/history' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'logs.read'))
                return
            if (!this.requireFeature(response, requestId, 'logs')) return
            this.handleLogsHistory(response, requestId, url)
            return
        }
        if (path === '/api/v1/logs/history/stream' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'logs.read'))
                return
            if (!this.requireFeature(response, requestId, 'logs')) return
            await this.handleLogsHistoryStream(
                request,
                response,
                requestId,
                url
            )
            return
        }
        if (path === '/api/v1/logs/tail' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'logs.read'))
                return
            if (!this.requireFeature(response, requestId, 'logs')) return
            await this.handleLogsTail(request, response, requestId, url)
            return
        }
        if (path === '/api/v1/metrics' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'metrics.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'metrics')) return
            this.sendJson(response, 200, {
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                environment: principal.environment,
                metrics: [
                    {
                        name: 'container.cpu',
                        kind: 'gauge',
                        seriesCount: 1,
                        oldestAt: METRIC_TIMESTAMPS.oldestAt,
                        newestAt: METRIC_TIMESTAMPS.newestAt,
                    },
                    {
                        name: 'container.memory',
                        kind: 'gauge',
                        seriesCount: 1,
                        oldestAt: METRIC_TIMESTAMPS.oldestAt,
                        newestAt: METRIC_TIMESTAMPS.newestAt,
                    },
                ],
                generatedAt: FIXED_GENERATED_AT,
            })
            return
        }
        if (path === '/api/v1/metrics/series' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'metrics.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'metrics')) return
            this.handleMetricsSeries(response, requestId, principal, url)
            return
        }
        if (path === '/api/v1/metrics/scrape' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'metrics.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'metrics')) return
            if (
                headerValue(request.headers, 'x-deployer-test-case') ===
                'unscrapeable'
            ) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message: 'Metrics scraping is not configured',
                    reason: 'scrape_unconfigured',
                    retryable: false,
                    details: {
                        reason: 'observability.metrics.enabled is false or observability.metrics.port is missing',
                    },
                })
                return
            }
            this.sendJson(response, 200, {
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                environment: principal.environment,
                configured: true,
                source: 'service',
                descriptor: {
                    enabled: true,
                    path: '/metrics',
                    port: 9090,
                    scheme: 'http',
                    intervalSeconds: 15,
                    labels: {
                        service: principal.serviceId,
                        service_id: principal.serviceId,
                        project_id: principal.projectId,
                        environment: principal.environment,
                    },
                },
                generatedAt: FIXED_GENERATED_AT,
            })
            return
        }
        if (path === '/api/v1/metrics/emit' && method === 'POST') {
            await this.handleMetricsEmit(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/metrics/stream' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'metrics.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'metrics')) return
            await this.handleMetricsStream(request, response, requestId, url)
            return
        }
        if (path === '/api/v1/metrics/scrape-config') {
            if (method === 'GET') {
                if (
                    !this.requireScope(
                        response,
                        requestId,
                        principal,
                        'metrics.read'
                    )
                )
                    return
                if (!this.requireFeature(response, requestId, 'metrics')) return
                const testCase = headerValue(
                    request.headers,
                    'x-deployer-test-case'
                )
                this.sendJson(response, 200, {
                    ...structuredClone(this.scrapeConfig),
                    provider: scrapeConfigProvider(testCase),
                })
                return
            }
            if (method === 'POST') {
                await this.handleMetricsScrapeConfigSet(
                    request,
                    response,
                    requestId,
                    principal
                )
                return
            }
            if (method === 'DELETE') {
                this.handleMetricsScrapeConfigDelete(
                    request,
                    response,
                    requestId,
                    principal
                )
                return
            }
        }
        if (path === '/api/v1/metrics/collectors' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'metrics.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'metrics')) return
            this.sendJson(response, 200, {
                collectors: conformanceCollectors(),
                generatedAt: FIXED_GENERATED_AT,
            })
            return
        }
        const collectorRunMatch =
            /^\/api\/v1\/metrics\/collectors\/([^/]+)\/run$/.exec(path)
        if (collectorRunMatch !== null && method === 'POST') {
            await this.handleMetricsCollectorRun(
                request,
                response,
                requestId,
                principal,
                collectorRunMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/usage' && method === 'GET') {
            if (
                !this.requireScope(response, requestId, principal, 'usage.read')
            )
                return
            if (!this.requireFeature(response, requestId, 'usage')) return
            this.handleUsageGet(request, response, requestId, url)
            return
        }
        if (path === '/api/v1/health' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'health.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'health')) return
            this.handleHealthGet(request, response, requestId, principal, url)
            return
        }
        if (path === '/api/v1/health/report' && method === 'POST') {
            await this.handleHealthReport(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/config' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'config.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'config')) return
            this.sendJson(response, 200, CONFIG_SNAPSHOT)
            return
        }
        if (path === '/api/v1/config/watch' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'config.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'config')) return
            const afterRaw = url.searchParams.get('after')
            if (
                afterRaw !== null &&
                (afterRaw.length === 0 || afterRaw.length > 512)
            ) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'after must be between 1 and 512 characters',
                    reason: 'invalid_cursor',
                })
                return
            }
            startSse(response)
            writeSseFrame(response, {
                event: 'message',
                id: CONFIG_SNAPSHOT.revision,
                data: CONFIG_WATCH_EVENT,
            })
            writeSseClose(response, 'end')
            return
        }
        if (path === '/api/v1/config/history' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'config.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'config')) return
            this.handleConfigHistory(response, requestId, url)
            return
        }
        if (path === '/api/v1/config/watch/poll' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'config.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'config')) return
            this.handleConfigWatchPoll(request, response, requestId, url)
            return
        }
        if (path === '/api/v1/flags' && method === 'GET') {
            if (
                !this.requireScope(response, requestId, principal, 'flags.read')
            )
                return
            if (!this.requireFeature(response, requestId, 'flags')) return
            this.sendJson(response, 200, FLAG_SNAPSHOT)
            return
        }
        if (path === '/api/v1/flags/evaluate' && method === 'POST') {
            if (
                !this.requireScope(response, requestId, principal, 'flags.read')
            )
                return
            if (!this.requireFeature(response, requestId, 'flags')) return
            const result = await this.readBody(request)
            if (!result.ok) {
                await this.sendBodyReadFailure(requestId, response, result)
                return
            }
            let parsedBody: unknown
            try {
                parsedBody = JSON.parse(result.body.toString('utf8')) as unknown
            } catch {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Request body must be valid JSON',
                    reason: 'invalid_json',
                })
                return
            }
            const parsed = runtimeFlagEvaluateInputSchema.safeParse(parsedBody)
            if (!parsed.success) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid flag evaluation request',
                    reason: 'invalid_evaluate_input',
                })
                return
            }
            const input = parsed.data
            const fallbackKind = flagKindOf(input.fallback) ?? 'string'
            const flag = FLAGS.find((candidate) => candidate.key === input.key)
            if (flag === undefined) {
                this.sendJson(response, 200, {
                    key: input.key,
                    value: input.fallback,
                    kind: fallbackKind,
                    source: 'fallback',
                    reason: 'unknown',
                    flagId: null,
                    scopeKind: null,
                })
                return
            }
            if (!flag.enabled) {
                this.sendJson(response, 200, {
                    key: input.key,
                    value: input.fallback,
                    kind: fallbackKind,
                    source: 'fallback',
                    reason: 'disabled',
                    flagId: flag.id,
                    scopeKind: flag.scopeKind,
                })
                return
            }
            if (flag.kind !== fallbackKind) {
                this.sendJson(response, 200, {
                    key: input.key,
                    value: input.fallback,
                    kind: fallbackKind,
                    source: 'fallback',
                    reason: 'kind_mismatch',
                    flagId: flag.id,
                    scopeKind: flag.scopeKind,
                })
                return
            }
            if (flag.rolloutPercentage < 100) {
                const subjectId = input.subjectId
                let bucket = 100
                if (subjectId !== undefined) {
                    let hash = 0
                    for (const char of `${flag.key}:${subjectId}`) {
                        hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 100
                    }
                    bucket = hash
                }
                if (bucket >= flag.rolloutPercentage) {
                    this.sendJson(response, 200, {
                        key: input.key,
                        value: input.fallback,
                        kind: fallbackKind,
                        source: 'fallback',
                        reason: 'rollout_excluded',
                        flagId: flag.id,
                        scopeKind: flag.scopeKind,
                    })
                    return
                }
            }
            this.sendJson(response, 200, {
                key: input.key,
                value: flag.value,
                kind: flag.kind,
                source: 'flag',
                reason: 'matched',
                flagId: flag.id,
                scopeKind: flag.scopeKind,
            })
            return
        }
        if (path === '/api/v1/flags/watch' && method === 'GET') {
            if (
                !this.requireScope(response, requestId, principal, 'flags.read')
            )
                return
            if (!this.requireFeature(response, requestId, 'flags')) return
            const afterRaw = url.searchParams.get('after')
            if (
                afterRaw !== null &&
                (afterRaw.length === 0 || afterRaw.length > 512)
            ) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'after must be between 1 and 512 characters',
                    reason: 'invalid_cursor',
                })
                return
            }
            startSse(response)
            writeSseFrame(response, {
                event: 'message',
                id: FLAG_SNAPSHOT.version,
                data: FLAG_WATCH_EVENT,
            })
            writeSseClose(response, 'end')
            return
        }
        if (path === '/api/v1/flags/history' && method === 'GET') {
            if (
                !this.requireScope(response, requestId, principal, 'flags.read')
            )
                return
            if (!this.requireFeature(response, requestId, 'flags')) return
            this.handleFlagsHistory(request, response, requestId, url)
            return
        }
        if (path === '/api/v1/flags/watch/poll' && method === 'GET') {
            if (
                !this.requireScope(response, requestId, principal, 'flags.read')
            )
                return
            if (!this.requireFeature(response, requestId, 'flags')) return
            this.handleFlagsWatchPoll(request, response, requestId, url)
            return
        }
        if (path === '/api/v1/flags/evaluate-batch' && method === 'POST') {
            await this.handleFlagsEvaluateBatch(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/storage/volumes' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'storage.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'storage')) return
            this.sendJson(response, 200, {
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                environment: principal.environment,
                storageType: 's3',
                volumes: [
                    {
                        name: 'data',
                        storageType: 'volume',
                        mountPath: '/var/lib/app',
                        readOnly: false,
                        freeSpace: {
                            status: 'known',
                            bytes: 1073741824,
                            reason: null,
                        },
                    },
                    {
                        name: 'cache',
                        storageType: 'local',
                        mountPath: '/tmp/cache',
                        readOnly: false,
                        freeSpace: {
                            status: 'unknown',
                            bytes: null,
                            reason: 'statvfs_unavailable',
                        },
                    },
                ],
                objectStore: {
                    bucketId: CONFORMANCE_STORAGE_BUCKET_ID,
                    bucketName: 'conformance-bucket',
                    endpoint: CONFORMANCE_STORAGE_OBJECT_ENDPOINT,
                    region: 'us-east-1',
                    prefix: `apps/${principal.serviceId}`,
                    forcePathStyle: true,
                },
                generatedAt: FIXED_GENERATED_AT,
            })
            return
        }
        if (path === '/api/v1/storage/presign/get' && method === 'POST') {
            await this.handleStoragePresign(
                request,
                response,
                requestId,
                principal,
                'GET'
            )
            return
        }
        if (path === '/api/v1/storage/presign/put' && method === 'POST') {
            await this.handleStoragePresign(
                request,
                response,
                requestId,
                principal,
                'PUT'
            )
            return
        }
        if (
            path === '/api/v1/storage/credentials/redeem' &&
            method === 'POST'
        ) {
            await this.handleStorageCredentialRedeem(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/storage/free-space' && method === 'GET') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.read',
                    'storage'
                )
            )
                return
            this.handleStorageFreeSpace(response, requestId, principal, url)
            return
        }
        if (path === '/api/v1/storage/volume-backups' && method === 'GET') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.read',
                    'storage'
                )
            )
                return
            this.handleVolumeBackupsList(response, requestId, url)
            return
        }
        if (path === '/api/v1/storage/volume-backups' && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.write',
                    'storage'
                )
            )
                return
            await this.handleVolumeBackupCreate(request, response, requestId)
            return
        }
        const volumeBackupActionMatch =
            /^\/api\/v1\/storage\/volume-backups\/([^/]+)\/(restore|drill)$/u.exec(
                path
            )
        if (volumeBackupActionMatch !== null && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.write',
                    'storage'
                )
            )
                return
            const action = volumeBackupActionMatch[2] ?? 'restore'
            if (action === 'restore') {
                await this.handleVolumeBackupRestore(
                    request,
                    response,
                    requestId,
                    volumeBackupActionMatch[1] ?? ''
                )
            } else {
                await this.handleVolumeBackupDrill(
                    request,
                    response,
                    requestId,
                    volumeBackupActionMatch[1] ?? ''
                )
            }
            return
        }
        const volumeBackupMatch =
            /^\/api\/v1\/storage\/volume-backups\/([^/]+)$/u.exec(path)
        if (volumeBackupMatch !== null && method === 'GET') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.read',
                    'storage'
                )
            )
                return
            this.handleVolumeBackupGet(
                response,
                requestId,
                volumeBackupMatch[1] ?? ''
            )
            return
        }
        if (volumeBackupMatch !== null && method === 'DELETE') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.write',
                    'storage'
                )
            )
                return
            this.handleVolumeBackupDelete(
                response,
                requestId,
                volumeBackupMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/databases' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'database.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'database')) return
            this.sendJson(response, 200, {
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                environment: principal.environment,
                databases: [conformanceDatabaseBinding(principal)],
                generatedAt: FIXED_GENERATED_AT,
            })
            return
        }
        if (
            path === '/api/v1/databases/connection-helper' &&
            method === 'GET'
        ) {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'database.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'database')) return
            this.handleDatabaseConnectionHelper(
                response,
                requestId,
                principal,
                url
            )
            return
        }
        if (
            path === '/api/v1/databases/rotate-credentials' &&
            method === 'POST'
        ) {
            await this.handleDatabaseRotateCredentials(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/databases/branches' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'database.read'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'database')) return
            this.handleDatabaseBranchesList(
                response,
                requestId,
                credential,
                principal,
                url
            )
            return
        }
        if (path === '/api/v1/databases/branches' && method === 'POST') {
            await this.handleDatabaseBranchCreate(
                request,
                response,
                requestId,
                credential,
                principal
            )
            return
        }
        const branchDeleteMatch =
            /^\/api\/v1\/databases\/branches\/([^/]+)$/u.exec(path)
        if (branchDeleteMatch !== null && method === 'DELETE') {
            this.handleDatabaseBranchDelete(
                response,
                requestId,
                credential,
                principal,
                branchDeleteMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/databases/credentials' && method === 'GET') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'database.read',
                    'database'
                )
            )
                return
            this.handleDatabaseCredentialsList(response, requestId, url)
            return
        }
        if (
            path === '/api/v1/databases/credentials/lease' &&
            method === 'POST'
        ) {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'database.write',
                    'database'
                )
            )
                return
            await this.handleDatabaseCredentialLease(
                request,
                response,
                requestId
            )
            return
        }
        if (
            path === '/api/v1/databases/credentials/redeem' &&
            method === 'POST'
        ) {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'database.read',
                    'database'
                )
            )
                return
            await this.handleDatabaseCredentialRedeem(
                request,
                response,
                requestId
            )
            return
        }
        if (
            path === '/api/v1/databases/credentials/revoke' &&
            method === 'POST'
        ) {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'database.write',
                    'database'
                )
            )
                return
            await this.handleDatabaseCredentialRevoke(
                request,
                response,
                requestId
            )
            return
        }
        if (
            path === '/api/v1/databases/connection-delivery' &&
            method === 'GET'
        ) {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'database.read',
                    'database'
                )
            )
                return
            this.handleDatabaseConnectionDelivery(response, requestId, url)
            return
        }
        if (path === '/api/v1/secrets' && method === 'GET') {
            if (
                !this.requireScope(
                    response,
                    requestId,
                    principal,
                    'secrets.metadata'
                )
            )
                return
            if (!this.requireFeature(response, requestId, 'secrets')) return
            this.handleSecretsList(response, requestId, principal, url)
            return
        }
        if (path === '/api/v1/secrets/read' && method === 'POST') {
            await this.handleSecretRead(request, response, requestId, principal)
            return
        }
        if (path === '/api/v1/secrets/rotate' && method === 'POST') {
            await this.handleSecretRotate(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/secrets/write' && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'secrets.write',
                    'secrets'
                )
            )
                return
            await this.handleSecretWrite(request, response, requestId)
            return
        }
        if (path === '/api/v1/secrets/bind' && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'secrets.write',
                    'secrets'
                )
            )
                return
            await this.handleSecretBind(request, response, requestId)
            return
        }
        if (path === '/api/v1/secrets/revoke' && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'secrets.write',
                    'secrets'
                )
            )
                return
            await this.handleSecretRevoke(request, response, requestId)
            return
        }
        if (path === '/api/v1/secret-bindings' && method === 'GET') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'secrets.metadata',
                    'secrets'
                )
            )
                return
            this.handleSecretBindingsList(response, requestId, url)
            return
        }
        if (path === '/api/v1/secret-bindings/resolve' && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'secrets.read',
                    'secrets'
                )
            )
                return
            await this.handleSecretBindingResolve(request, response, requestId)
            return
        }
        if (path === '/api/v1/secrets/step-up' && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'secrets.read',
                    'secrets'
                )
            )
                return
            await this.handleStepUpIssue(request, response, requestId)
            return
        }
        if (path === '/api/v1/volume-snapshots' && method === 'GET') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.read',
                    'storage'
                )
            )
                return
            this.handleVolumeSnapshotsList(response, requestId, url)
            return
        }
        if (path === '/api/v1/volume-snapshots' && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.write',
                    'storage'
                )
            )
                return
            await this.handleVolumeSnapshotBackup(request, response, requestId)
            return
        }
        const volumeSnapshotRestoreMatch =
            /^\/api\/v1\/volume-snapshots\/([^/]+)\/restore$/u.exec(path)
        if (volumeSnapshotRestoreMatch !== null && method === 'POST') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.write',
                    'storage'
                )
            )
                return
            await this.handleVolumeSnapshotRestore(
                request,
                response,
                requestId,
                volumeSnapshotRestoreMatch[1] ?? ''
            )
            return
        }
        const volumeSnapshotMatch =
            /^\/api\/v1\/volume-snapshots\/([^/]+)$/u.exec(path)
        if (volumeSnapshotMatch !== null && method === 'DELETE') {
            if (
                !this.requireRoute(
                    response,
                    requestId,
                    principal,
                    'storage.write',
                    'storage'
                )
            )
                return
            this.handleVolumeSnapshotDelete(
                response,
                requestId,
                volumeSnapshotMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/processes/policy') {
            if (method === 'GET') {
                this.handleProcessPolicyGet(response, requestId, principal)
                return
            }
            if (method === 'POST') {
                await this.handleProcessPolicyUpdate(
                    request,
                    response,
                    requestId,
                    principal
                )
                return
            }
        }
        if (path === '/api/v1/processes') {
            if (method === 'GET') {
                this.handleProcessesList(response, requestId, principal)
                return
            }
            if (method === 'POST') {
                await this.handleProcessCreate(
                    request,
                    response,
                    requestId,
                    principal
                )
                return
            }
        }
        if (path === '/api/v1/processes/exec' && method === 'POST') {
            await this.handleProcessExec(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/processes/tasks' && method === 'POST') {
            await this.handleProcessTaskRun(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        const processTaskGetMatch =
            /^\/api\/v1\/processes\/tasks\/([^/]+)$/.exec(path)
        if (processTaskGetMatch !== null && method === 'GET') {
            this.handleProcessTaskGet(
                response,
                requestId,
                principal,
                processTaskGetMatch[1] ?? ''
            )
            return
        }
        const processLogsMatch = /^\/api\/v1\/processes\/([^/]+)\/logs$/.exec(
            path
        )
        if (processLogsMatch !== null && method === 'GET') {
            this.handleProcessLogsStream(
                request,
                response,
                requestId,
                principal,
                url,
                processLogsMatch[1] ?? ''
            )
            return
        }
        const processStopMatch = /^\/api\/v1\/processes\/([^/]+)\/stop$/.exec(
            path
        )
        if (processStopMatch !== null && method === 'POST') {
            this.handleProcessLifecycleAction(
                request,
                response,
                requestId,
                principal,
                processStopMatch[1] ?? '',
                'stop'
            )
            return
        }
        const processRestartMatch =
            /^\/api\/v1\/processes\/([^/]+)\/restart$/.exec(path)
        if (processRestartMatch !== null && method === 'POST') {
            this.handleProcessLifecycleAction(
                request,
                response,
                requestId,
                principal,
                processRestartMatch[1] ?? '',
                'restart'
            )
            return
        }
        const processStartMatch = /^\/api\/v1\/processes\/([^/]+)\/start$/.exec(
            path
        )
        if (processStartMatch !== null && method === 'POST') {
            this.handleProcessLifecycleAction(
                request,
                response,
                requestId,
                principal,
                processStartMatch[1] ?? '',
                'start'
            )
            return
        }
        const processSignalMatch =
            /^\/api\/v1\/processes\/([^/]+)\/signal$/.exec(path)
        if (processSignalMatch !== null && method === 'POST') {
            await this.handleProcessSignal(
                request,
                response,
                requestId,
                principal,
                processSignalMatch[1] ?? ''
            )
            return
        }
        const processGetMatch = /^\/api\/v1\/processes\/([^/]+)$/.exec(path)
        if (processGetMatch !== null && method === 'GET') {
            this.handleProcessGet(
                response,
                requestId,
                principal,
                processGetMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/jobs') {
            if (method === 'GET') {
                this.handleJobsList(
                    request,
                    response,
                    requestId,
                    principal,
                    url
                )
                return
            }
            if (method === 'POST') {
                await this.handleJobCreate(
                    request,
                    response,
                    requestId,
                    principal
                )
                return
            }
        }
        const jobAwaitMatch = /^\/api\/v1\/jobs\/([^/]+)\/await$/.exec(path)
        if (jobAwaitMatch !== null && method === 'POST') {
            await this.handleJobAwait(
                request,
                response,
                requestId,
                principal,
                jobAwaitMatch[1] ?? ''
            )
            return
        }
        const jobMatch = /^\/api\/v1\/jobs\/([^/]+)$/.exec(path)
        if (jobMatch !== null && method === 'GET') {
            this.handleJobGet(response, requestId, principal, jobMatch[1] ?? '')
            return
        }
        if (jobMatch !== null && method === 'DELETE') {
            this.handleJobCancel(
                request,
                response,
                requestId,
                principal,
                jobMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/schedules') {
            if (method === 'GET') {
                this.handleSchedulesList(response, requestId, principal)
                return
            }
            if (method === 'POST') {
                await this.handleScheduleCreate(
                    request,
                    response,
                    requestId,
                    principal
                )
                return
            }
        }
        const scheduleRunGetMatch =
            /^\/api\/v1\/schedules\/([^/]+)\/runs\/([^/]+)$/.exec(path)
        if (scheduleRunGetMatch !== null && method === 'GET') {
            this.handleScheduleRunGet(
                response,
                requestId,
                principal,
                scheduleRunGetMatch[1] ?? '',
                scheduleRunGetMatch[2] ?? ''
            )
            return
        }
        const scheduleRunsMatch = /^\/api\/v1\/schedules\/([^/]+)\/runs$/.exec(
            path
        )
        if (scheduleRunsMatch !== null && method === 'GET') {
            this.handleScheduleRuns(
                request,
                response,
                requestId,
                principal,
                url,
                scheduleRunsMatch[1] ?? ''
            )
            return
        }
        const scheduleActionMatch =
            /^\/api\/v1\/schedules\/([^/]+)\/(update|pause|resume|run-now)$/.exec(
                path
            )
        if (scheduleActionMatch !== null && method === 'POST') {
            const action = scheduleActionMatch[2] ?? 'update'
            await this.handleScheduleAction(
                request,
                response,
                requestId,
                principal,
                scheduleActionMatch[1] ?? '',
                action as 'update' | 'pause' | 'resume' | 'run-now'
            )
            return
        }
        const scheduleGetMatch = /^\/api\/v1\/schedules\/([^/]+)$/.exec(path)
        if (scheduleGetMatch !== null && method === 'GET') {
            this.handleScheduleGet(
                response,
                requestId,
                principal,
                scheduleGetMatch[1] ?? ''
            )
            return
        }
        if (scheduleGetMatch !== null && method === 'DELETE') {
            this.handleScheduleDelete(
                request,
                response,
                requestId,
                principal,
                scheduleGetMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/events' && method === 'POST') {
            await this.handleEventPublish(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/events/lifecycle' && method === 'GET') {
            this.handleEventsLifecycle(
                request,
                response,
                requestId,
                principal,
                url
            )
            return
        }
        if (path === '/api/v1/gateway/token' && method === 'POST') {
            await this.handleGatewayTokenExchange(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/gateway/session' && method === 'GET') {
            this.handleGatewaySession(response, requestId, principal)
            return
        }
        if (path === '/api/v1/gateway/revoke' && method === 'POST') {
            await this.handleGatewayRevoke(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/network/urls' && method === 'GET') {
            this.handleNetworkUrlsList(response, requestId, principal)
            return
        }
        if (path === '/api/v1/network/hostnames' && method === 'POST') {
            await this.handleNetworkHostnameAdd(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        const hostnameVerifyMatch =
            /^\/api\/v1\/network\/hostnames\/([^/]+)\/verify$/.exec(path)
        if (hostnameVerifyMatch !== null && method === 'POST') {
            this.handleNetworkHostnameVerify(
                request,
                response,
                requestId,
                principal,
                hostnameVerifyMatch[1] ?? ''
            )
            return
        }
        const hostnameRemoveMatch =
            /^\/api\/v1\/network\/hostnames\/([^/]+)$/.exec(path)
        if (hostnameRemoveMatch !== null && method === 'DELETE') {
            this.handleNetworkHostnameRemove(
                request,
                response,
                requestId,
                principal,
                hostnameRemoveMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/network/ports' && method === 'GET') {
            this.handleNetworkPortsList(response, requestId, principal)
            return
        }
        if (path === '/api/v1/network/ports' && method === 'POST') {
            await this.handleNetworkPortAllocate(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        const portExposeMatch =
            /^\/api\/v1\/network\/ports\/([^/]+)\/expose$/.exec(path)
        if (portExposeMatch !== null && method === 'POST') {
            await this.handleNetworkPortExpose(
                request,
                response,
                requestId,
                principal,
                portExposeMatch[1] ?? ''
            )
            return
        }
        const portReleaseMatch =
            /^\/api\/v1\/network\/ports\/([^/]+)\/release$/.exec(path)
        if (portReleaseMatch !== null && method === 'POST') {
            this.handleNetworkPortRelease(
                request,
                response,
                requestId,
                principal,
                portReleaseMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/webhooks/inbound' && method === 'GET') {
            this.handleWebhooksInboundList(response, requestId, principal)
            return
        }
        if (path === '/api/v1/webhooks/inbound' && method === 'POST') {
            await this.handleWebhooksInboundCreate(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (
            path === '/api/v1/webhooks/inbound/deliveries' &&
            method === 'GET'
        ) {
            this.handleWebhooksInboundDeliveries(
                response,
                requestId,
                principal,
                url
            )
            return
        }
        const inboundRotateMatch =
            /^\/api\/v1\/webhooks\/inbound\/([^/]+)\/rotate-secret$/.exec(path)
        if (inboundRotateMatch !== null && method === 'POST') {
            await this.handleWebhooksInboundRotateSecret(
                request,
                response,
                requestId,
                principal,
                inboundRotateMatch[1] ?? ''
            )
            return
        }
        const inboundDeleteMatch =
            /^\/api\/v1\/webhooks\/inbound\/([^/]+)$/.exec(path)
        if (inboundDeleteMatch !== null && method === 'DELETE') {
            this.handleWebhooksInboundDelete(
                request,
                response,
                requestId,
                principal,
                inboundDeleteMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/webhooks/outbound' && method === 'GET') {
            this.handleWebhooksOutboundList(response, requestId, principal)
            return
        }
        if (path === '/api/v1/webhooks/outbound' && method === 'POST') {
            await this.handleWebhooksOutboundCreate(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (
            path === '/api/v1/webhooks/outbound/deliveries' &&
            method === 'GET'
        ) {
            this.handleWebhooksOutboundDeliveries(
                response,
                requestId,
                principal,
                url
            )
            return
        }
        const outboundDeleteMatch =
            /^\/api\/v1\/webhooks\/outbound\/([^/]+)$/.exec(path)
        if (outboundDeleteMatch !== null && method === 'DELETE') {
            this.handleWebhooksOutboundDelete(
                request,
                response,
                requestId,
                principal,
                outboundDeleteMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/cdn/purges' && method === 'POST') {
            await this.handleCdnPurgeCreate(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        if (path === '/api/v1/cdn/purges' && method === 'GET') {
            this.handleCdnPurgeList(response, requestId, principal, url)
            return
        }
        const cdnPurgeGetMatch = /^\/api\/v1\/cdn\/purges\/([^/]+)$/.exec(path)
        if (cdnPurgeGetMatch !== null && method === 'GET') {
            this.handleCdnPurgeGet(
                response,
                requestId,
                principal,
                cdnPurgeGetMatch[1] ?? ''
            )
            return
        }
        if (path === '/api/v1/sidecars' && method === 'GET') {
            this.handleSidecarsList(response, requestId, principal)
            return
        }
        if (path === '/api/v1/sidecars' && method === 'POST') {
            await this.handleSidecarsCreate(
                request,
                response,
                requestId,
                principal
            )
            return
        }
        const sidecarStartMatch = /^\/api\/v1\/sidecars\/([^/]+)\/start$/.exec(
            path
        )
        if (sidecarStartMatch !== null && method === 'POST') {
            this.handleSidecarStart(
                request,
                response,
                requestId,
                principal,
                sidecarStartMatch[1] ?? ''
            )
            return
        }
        const sidecarStopMatch = /^\/api\/v1\/sidecars\/([^/]+)\/stop$/.exec(
            path
        )
        if (sidecarStopMatch !== null && method === 'POST') {
            this.handleSidecarStop(
                request,
                response,
                requestId,
                principal,
                sidecarStopMatch[1] ?? ''
            )
            return
        }
        const sidecarLogsMatch = /^\/api\/v1\/sidecars\/([^/]+)\/logs$/.exec(
            path
        )
        if (sidecarLogsMatch !== null && method === 'GET') {
            this.handleSidecarLogs(
                response,
                requestId,
                principal,
                url,
                sidecarLogsMatch[1] ?? ''
            )
            return
        }
        const sidecarMatch = /^\/api\/v1\/sidecars\/([^/]+)$/.exec(path)
        if (sidecarMatch !== null && method === 'GET') {
            this.handleSidecarGet(
                response,
                requestId,
                principal,
                sidecarMatch[1] ?? ''
            )
            return
        }
        if (sidecarMatch !== null && method === 'DELETE') {
            this.handleSidecarRemove(
                request,
                response,
                requestId,
                principal,
                sidecarMatch[1] ?? ''
            )
            return
        }
        if (path.startsWith('/api/v1/conformance/')) {
            await this.handleConformance(
                request,
                response,
                requestId,
                method,
                url
            )
            return
        }

        this.sendError(response, requestId, {
            status: 404,
            code: 'NOT_FOUND',
            message: 'Not found',
        })
    }

    private readOpenApiDocument(): unknown {
        try {
            const file = new URL(
                '../../../../protocol/openapi.json',
                import.meta.url
            )
            return JSON.parse(readFileSync(file, 'utf8')) as unknown
        } catch {
            return undefined
        }
    }

    private checkVersion(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): boolean {
        const raw = headerValue(
            request.headers,
            'x-deployer-runtime-version'
        )?.trim()
        if (raw === undefined || raw === '') {
            // Missing header: refuse with 426 below.
        } else if (/^[0-9]+$/.test(raw)) {
            const parsed = Number.parseInt(raw, 10)
            if (
                parsed >= RUNTIME_PROTOCOL_MIN_VERSION &&
                parsed <= RUNTIME_PROTOCOL_MAX_VERSION
            ) {
                return true
            }
        }
        response.setHeader(
            RUNTIME_VERSION_MIN_HEADER,
            String(RUNTIME_PROTOCOL_MIN_VERSION)
        )
        response.setHeader(
            RUNTIME_VERSION_MAX_HEADER,
            String(RUNTIME_PROTOCOL_MAX_VERSION)
        )
        const message =
            raw === undefined || raw === ''
                ? 'Missing required x-deployer-runtime-version header'
                : !/^[0-9]+$/.test(raw)
                  ? 'Invalid x-deployer-runtime-version header'
                  : `Unsupported runtime protocol version ${raw}; supported versions are ${String(RUNTIME_PROTOCOL_MIN_VERSION)}..${String(RUNTIME_PROTOCOL_MAX_VERSION)}`
        this.sendError(response, requestId, {
            status: 426,
            code: 'FAILED_PRECONDITION',
            message,
            minVersion: RUNTIME_PROTOCOL_MIN_VERSION,
            maxVersion: RUNTIME_PROTOCOL_MAX_VERSION,
            ...(raw === undefined || raw === '' ? {} : { actualVersion: raw }),
        })
        return false
    }

    private exceedsDeclaredBodyLimit(request: IncomingMessage): boolean {
        const raw = headerValue(request.headers, 'content-length')
        if (raw === undefined) return false
        const parsed = Number.parseInt(raw, 10)
        if (!Number.isSafeInteger(parsed) || parsed < 0) return false
        return parsed > this.bodyLimitBytes
    }

    private authenticate(request: IncomingMessage):
        | {
              readonly kind: 'ok'
              readonly principal: Principal
              readonly credential: string
          }
        | { readonly kind: 'reject'; readonly reason?: string } {
        const header = headerValue(request.headers, 'authorization')
        if (header === undefined || header.trim() === '') {
            return { kind: 'reject' }
        }
        const match = BEARER_PATTERN.exec(header.trim())
        if (match === null) {
            return { kind: 'reject' }
        }
        const token = match[1] ?? ''
        const entry = BUILTIN_TOKENS[token]
        if (entry === undefined) {
            return { kind: 'reject', reason: 'WORKLOAD_CREDENTIAL_UNKNOWN' }
        }
        if (entry.kind === 'reject') {
            return { kind: 'reject', reason: entry.reason }
        }
        return { kind: 'ok', principal: entry.principal, credential: token }
    }

    private requireFeature(
        response: ServerResponse,
        requestId: string,
        feature: RuntimeFeature
    ): boolean {
        if (this.features.includes(feature)) return true
        this.sendError(response, requestId, {
            status: 412,
            code: 'FAILED_PRECONDITION',
            message: `The runtime does not advertise the required feature '${feature}'`,
            details: {
                feature,
                supportedFeatures: [...this.features],
            },
        })
        return false
    }

    private requireScope(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        scope: string
    ): boolean {
        if (principal.scopes.includes(scope)) return true
        this.sendError(response, requestId, {
            status: 403,
            code: 'PERMISSION_DENIED',
            message: `Workload token lacks required scope: ${scope}`,
        })
        return false
    }

    private branchesFor(
        credential: string,
        principal: Principal
    ): Record<string, unknown>[] {
        let branches = this.databaseBranches.get(credential)
        if (branches === undefined) {
            branches = [
                conformanceBranch(principal, {
                    id: CONFORMANCE_BRANCH_SEED_ID,
                    name: 'feature-seed',
                    expiresAt: '2026-01-03T00:00:00.000Z',
                }),
            ]
            this.databaseBranches.set(credential, branches)
        }
        return branches
    }

    private nextBranchId(): string {
        this.branchSequence += 1
        return `00000000-0000-4000-8000-${this.branchSequence.toString(16).padStart(12, '0')}`
    }

    private async parseJsonBody(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<
        { readonly ok: true; readonly body: unknown } | { readonly ok: false }
    > {
        const result = await this.readBody(request)
        if (!result.ok) {
            await this.sendBodyReadFailure(requestId, response, result)
            return { ok: false }
        }
        try {
            return {
                ok: true,
                body: JSON.parse(result.body.toString('utf8')) as unknown,
            }
        } catch {
            this.sendInvalid(
                response,
                requestId,
                'Request body must be valid JSON',
                'invalid_json'
            )
            return { ok: false }
        }
    }

    private async handleStoragePresign(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        method: 'GET' | 'PUT'
    ): Promise<void> {
        const scope = method === 'GET' ? 'storage.read' : 'storage.write'
        if (!this.requireScope(response, requestId, principal, scope)) return
        if (!this.requireFeature(response, requestId, 'storage')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeStoragePresignInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid storage presign request',
                'invalid_presign_input'
            )
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'unpaired' || testCase === 'outside-prefix') {
            this.sendInvalid(
                response,
                requestId,
                'Storage key is outside the bound object-store prefix',
                'invalid_key'
            )
            return
        }
        if (testCase === 'unavailable') {
            this.sendError(response, requestId, {
                status: 503,
                code: 'UNAVAILABLE',
                message: 'Object storage is not configured',
                reason: 'not_configured',
                retryable: true,
            })
            return
        }
        const input = parsed.data
        const ttlSeconds = input.expiresSeconds
        const expiresAt = new Date(
            Date.parse(FIXED_GENERATED_AT) + ttlSeconds * 1000
        ).toISOString()
        this.sendJson(response, 200, {
            url: `https://objects.example.test/bucket/${input.key}?X-Amz-Expires=${String(ttlSeconds)}`,
            method,
            key: input.key,
            ttlSeconds,
            expiresAt,
        })
    }

    private async handleStorageCredentialRedeem(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'storage.write'))
            return
        if (!this.requireFeature(response, requestId, 'storage')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeStorageCredentialRedeemInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid storage credential redeem request',
                'invalid_redeem_input'
            )
            return
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'sts-unconfigured'
        ) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Storage credential exchange is not configured',
                reason: 'not_configured',
                retryable: false,
            })
            return
        }
        const input = parsed.data
        if (input.ref !== CONFORMANCE_STORAGE_CREDENTIAL_REF) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown storage credential reference: ${input.ref}`,
                reason: 'credential_ref_not_found',
            })
            return
        }
        const expiresAt = new Date(
            Date.parse(FIXED_GENERATED_AT) + input.ttlSeconds * 1000
        ).toISOString()
        this.sendJson(response, 200, {
            leaseId: '00000000-0000-4000-8000-0000000000e1',
            ref: input.ref,
            status: 'active',
            bucketId: CONFORMANCE_STORAGE_BUCKET_ID,
            bucketName: 'conformance-bucket',
            endpoint: CONFORMANCE_STORAGE_OBJECT_ENDPOINT,
            region: 'us-east-1',
            prefix: `apps/${principal.serviceId}`,
            forcePathStyle: true,
            issuedAt: FIXED_GENERATED_AT,
            expiresAt,
            revokedPriorLeaseIds: [],
            credentials: {
                accessKeyId: 'AKIACONFORMANCE',
                secretAccessKey: 'conformance-secret-key',
                sessionToken: 'conformance-session-token',
            },
        })
    }

    private handleDatabaseConnectionHelper(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        const rawDatabaseId = url.searchParams.get('databaseId')
        const parsed = runtimeDatabaseConnectionHelperQuerySchema.safeParse(
            rawDatabaseId === null ? {} : { databaseId: rawDatabaseId }
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid connection helper query',
                'invalid_query'
            )
            return
        }
        if (
            parsed.data.databaseId !== undefined &&
            parsed.data.databaseId !== CONFORMANCE_DATABASE_ID
        ) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database: ${parsed.data.databaseId}`,
                reason: 'database_not_found',
            })
            return
        }
        const binding = conformanceDatabaseBinding(principal)
        const helper = {
            engine: 'postgres',
            host: 'postgres.internal',
            port: 5432,
            database: 'app',
            username: 'app_user',
            publicPort: null,
            urlTemplate:
                'postgres://app_user:<password>@postgres.internal:5432/app',
            envSnippet:
                'DATABASE_URL=postgres://app_user:<password>@postgres.internal:5432/app',
            commands: [
                {
                    id: 'psql',
                    label: 'psql',
                    command:
                        'psql "postgres://app_user:<password>@postgres.internal:5432/app"',
                },
            ],
            note: 'Passwords are never returned; resolve credentials through credentialRef.',
        }
        this.sendJson(response, 200, {
            databaseId: binding.databaseId,
            name: binding.name,
            engine: binding.engine,
            credentialRef: binding.credentialRef,
            source: 'managed_database_binding',
            helper,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleDatabaseRotateCredentials(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireScope(response, requestId, principal, 'database.write')
        )
            return
        if (!this.requireFeature(response, requestId, 'database')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeDatabaseRotateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database credential rotation request',
                'invalid_rotate_input'
            )
            return
        }
        const databaseId = parsed.data.databaseId ?? CONFORMANCE_DATABASE_ID
        if (databaseId !== CONFORMANCE_DATABASE_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database: ${databaseId}`,
                reason: 'database_not_found',
            })
            return
        }
        this.sendJson(response, 200, {
            databaseId,
            engine: 'postgres',
            rotated: true,
            operationId: 'op_rotate_conformance_1',
            operationStatus: 'succeeded',
            rotatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleDatabaseBranchesList(
        response: ServerResponse,
        requestId: string,
        credential: string,
        principal: Principal,
        url: URL
    ): void {
        const parsed = runtimeDatabaseBranchesListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database branch list query',
                'invalid_query'
            )
            return
        }
        const query = parsed.data
        if (
            query.sourceDatabaseId !== undefined &&
            query.sourceDatabaseId !== CONFORMANCE_DATABASE_ID
        ) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database: ${query.sourceDatabaseId}`,
                reason: 'database_not_found',
            })
            return
        }
        const branches = this.branchesFor(credential, principal).filter(
            (branch) =>
                query.status === undefined || branch.status === query.status
        )
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            sourceDatabaseId: query.sourceDatabaseId ?? CONFORMANCE_DATABASE_ID,
            branches: branches.slice(0, query.limit),
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleDatabaseBranchCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        credential: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireScope(response, requestId, principal, 'database.write')
        )
            return
        if (!this.requireFeature(response, requestId, 'database')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeDatabaseBranchCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database branch request',
                'invalid_branch_input'
            )
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'engine-unsupported') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Database engine does not support branching',
                reason: 'engine_unsupported',
                retryable: false,
            })
            return
        }
        const branches = this.branchesFor(credential, principal)
        if (testCase === 'quota' || branches.length >= 5) {
            this.sendError(response, requestId, {
                status: 429,
                code: 'RESOURCE_EXHAUSTED',
                message: 'Database branch quota exceeded',
                reason: 'quota_exceeded',
                retryable: true,
            })
            return
        }
        const input = parsed.data
        if (
            input.sourceDatabaseId !== undefined &&
            input.sourceDatabaseId !== CONFORMANCE_DATABASE_ID
        ) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database: ${input.sourceDatabaseId}`,
                reason: 'database_not_found',
            })
            return
        }
        const id = this.nextBranchId()
        const expiresAt =
            input.ttlSeconds === undefined
                ? null
                : new Date(
                      Date.parse(FIXED_GENERATED_AT) + input.ttlSeconds * 1000
                  ).toISOString()
        const branch = conformanceBranch(principal, {
            id,
            name: input.name,
            mode: input.mode,
            expiresAt,
        })
        branches.push(branch)
        this.sendJson(response, 200, branch)
    }

    private handleDatabaseBranchDelete(
        response: ServerResponse,
        requestId: string,
        credential: string,
        principal: Principal,
        rawBranchId: string
    ): void {
        if (
            !this.requireScope(response, requestId, principal, 'database.write')
        )
            return
        if (!this.requireFeature(response, requestId, 'database')) return
        let branchId: string
        try {
            branchId = decodeURIComponent(rawBranchId)
        } catch {
            this.sendInvalid(
                response,
                requestId,
                'Invalid branch id',
                'invalid_branch_id'
            )
            return
        }
        const branches = this.branchesFor(credential, principal)
        const index = branches.findIndex((branch) => branch.id === branchId)
        if (index < 0) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database branch: ${branchId}`,
                reason: 'branch_not_found',
            })
            return
        }
        branches.splice(index, 1)
        this.sendJson(response, 200, {
            deleted: true,
            branchId,
            message: `Database branch ${branchId} deleted`,
        })
    }

    private handleSecretsList(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        const rawIncludeValues = url.searchParams.get('includeValues')
        if (rawIncludeValues === 'true' || rawIncludeValues === '1') {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message:
                    'Listing secret values in bulk is forbidden; read secrets individually',
                reason: 'bulk_read_forbidden',
            })
            return
        }
        const parsed = runtimeSecretsListQuerySchema.safeParse(
            rawIncludeValues === null ? {} : { includeValues: rawIncludeValues }
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secrets list query',
                'invalid_query'
            )
            return
        }
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            secrets: CONFORMANCE_SECRET_METADATA,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleSecretRead(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'secrets.read'))
            return
        if (!this.requireFeature(response, requestId, 'secrets')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeSecretReadInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secret read request',
                'invalid_secret_read_input'
            )
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'step-up-required') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Reading this secret requires a step-up grant',
                reason: 'step_up_required',
                retryable: false,
            })
            return
        }
        if (testCase === 'provider-unavailable') {
            this.sendError(response, requestId, {
                status: 503,
                code: 'UNAVAILABLE',
                message: 'The secret provider is unavailable',
                reason: 'provider_unavailable',
                retryable: true,
            })
            return
        }
        const input = parsed.data
        if (input.refs !== undefined && input.refs.length > 1) {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message: 'Bulk secret reads are forbidden',
                reason: 'bulk_read_forbidden',
            })
            return
        }
        const ref = input.ref ?? input.refs?.[0]
        if (ref === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'A secret ref is required',
                'secret_ref_required'
            )
            return
        }
        const metadata = CONFORMANCE_SECRET_METADATA.find(
            (entry) => entry.ref === ref
        )
        if (metadata === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown secret reference: ${ref}`,
                reason: 'secret_not_found',
            })
            return
        }
        if (!metadata.readable) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Secret is not readable through the runtime protocol',
                reason: metadata.refusal?.code ?? 'secret_not_readable',
                details: metadata.refusal?.dependency
                    ? { dependency: metadata.refusal.dependency }
                    : undefined,
            })
            return
        }
        this.sendJson(response, 200, {
            ref,
            kind: metadata.kind,
            value: 'fixture-secret-value',
            lease: conformanceSecretLease(
                '00000000-0000-4000-8000-0000000000c1',
                'read'
            ),
            revealedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleSecretRotate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireScope(response, requestId, principal, 'secrets.rotate')
        )
            return
        if (!this.requireFeature(response, requestId, 'secrets')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeSecretRotateInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secret rotate request',
                'invalid_secret_rotate_input'
            )
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'unsupported') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Secret rotation is not supported for this reference',
                reason: 'unsupported',
                retryable: false,
            })
            return
        }
        if (testCase === 'platform-secret') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Platform-managed secrets cannot be rotated here',
                reason: 'platform_secret_binding',
                retryable: false,
                details: { dependency: 'platform-secrets' },
            })
            return
        }
        const ref = parsed.data.ref
        const metadata = CONFORMANCE_SECRET_METADATA.find(
            (entry) => entry.ref === ref
        )
        if (metadata === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown secret reference: ${ref}`,
                reason: 'secret_not_found',
            })
            return
        }
        if (!metadata.rotatable) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Secret is not rotatable through the runtime protocol',
                reason: metadata.refusal?.code ?? 'unsupported',
                details: metadata.refusal?.dependency
                    ? { dependency: metadata.refusal.dependency }
                    : undefined,
            })
            return
        }
        this.sendJson(response, 200, {
            ref,
            kind: metadata.kind,
            rotated: true,
            secretVersion: 2,
            rotatedAt: FIXED_GENERATED_AT,
            lease: conformanceSecretLease(
                '00000000-0000-4000-8000-0000000000c2',
                'rotate'
            ),
            revokedLeaseIds: ['lease_conformance_prev'],
        })
    }

    private backupIdFromParam(raw: string): string | undefined {
        const decoded = decodePathSegment(raw)
        if (decoded === undefined) return undefined
        const parsed = runtimeVolumeBackupIdParamsSchema.safeParse({
            backupId: decoded,
        })
        return parsed.success ? parsed.data.backupId : undefined
    }

    private snapshotOperationIdFromParam(raw: string): string | undefined {
        const decoded = decodePathSegment(raw)
        if (decoded === undefined) return undefined
        const parsed = runtimeVolumeSnapshotOperationIdParamsSchema.safeParse({
            operationId: decoded,
        })
        return parsed.success ? parsed.data.operationId : undefined
    }

    private handleStorageFreeSpace(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        const parsed = runtimeStorageFreeSpaceQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid storage free-space query',
                'invalid_query'
            )
            return
        }
        const query = parsed.data
        const volumes = CONFORMANCE_STORAGE_VOLUME_STATS.volumes
            .filter(
                (volume) =>
                    query.volumeName === undefined ||
                    volume.volumeName === query.volumeName
            )
            .map((volume) => ({
                ...volume,
                staleAfterMs: query.staleAfterMs,
            }))
        this.sendJson(response, 200, {
            ...CONFORMANCE_STORAGE_VOLUME_STATS,
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            volumes,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleVolumeBackupsList(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeVolumeBackupListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume backup list query',
                'invalid_query'
            )
            return
        }
        const backup = conformanceVolumeBackup()
        const backups =
            parsed.data.volumeName === undefined ||
            parsed.data.volumeName === backup.volumeName
                ? [backup]
                : []
        this.sendJson(response, 200, {
            backups: backups.slice(0, parsed.data.limit),
            nextCursor: null,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleVolumeBackupGet(
        response: ServerResponse,
        requestId: string,
        rawBackupId: string
    ): void {
        const backupId = this.backupIdFromParam(rawBackupId)
        if (backupId === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume backup id',
                'invalid_backup_id'
            )
            return
        }
        if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown volume backup: ${backupId}`,
                reason: 'backup_not_found',
            })
            return
        }
        this.sendJson(response, 200, conformanceVolumeBackup())
    }

    private async handleVolumeBackupCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeVolumeBackupCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume backup create request',
                'invalid_backup_input'
            )
            return
        }
        const input = parsed.data
        const backup = conformanceVolumeBackup({
            id: CONFORMANCE_VOLUME_BACKUP_ID,
            volumeName: input.volumeName,
            provider: input.provider,
            destination: input.destination,
            compression: input.compression,
        })
        this.sendJson(response, 200, {
            backup,
            run: conformanceVolumeBackupRun(
                CONFORMANCE_VOLUME_BACKUP_CREATE_RUN_ID,
                CONFORMANCE_VOLUME_BACKUP_ID,
                'backup'
            ),
        })
    }

    private async handleVolumeBackupRestore(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        rawBackupId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeVolumeBackupRestoreInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Volume backup restore requires confirm: true',
                'invalid_restore_input'
            )
            return
        }
        const backupId = this.backupIdFromParam(rawBackupId)
        if (backupId === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume backup id',
                'invalid_backup_id'
            )
            return
        }
        if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown volume backup: ${backupId}`,
                reason: 'backup_not_found',
            })
            return
        }
        const volumeName = parsed.data.targetVolumeName ?? 'data'
        this.sendJson(response, 200, {
            backupId,
            volumeName,
            restoredAt: FIXED_GENERATED_AT,
            source: `local://volume-backups/${backupId}.tar.gz`,
            run: conformanceVolumeBackupRun(
                CONFORMANCE_VOLUME_BACKUP_RESTORE_RUN_ID,
                backupId,
                'restore'
            ),
            message: `Volume backup ${backupId} restored to ${volumeName}`,
        })
    }

    private async handleVolumeBackupDrill(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        rawBackupId: string
    ): Promise<void> {
        const parsedBody = await this.parseActionJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const backupId = this.backupIdFromParam(rawBackupId)
        if (backupId === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume backup id',
                'invalid_backup_id'
            )
            return
        }
        if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown volume backup: ${backupId}`,
                reason: 'backup_not_found',
            })
            return
        }
        this.sendJson(response, 200, {
            backupId,
            status: 'succeeded',
            checksumVerified: true,
            manifestValid: true,
            restoredFileCount: 3,
            message: `Volume backup ${backupId} drill succeeded`,
            run: conformanceVolumeBackupRun(
                CONFORMANCE_VOLUME_BACKUP_DRILL_RUN_ID,
                backupId,
                'drill'
            ),
        })
    }

    private handleVolumeBackupDelete(
        response: ServerResponse,
        requestId: string,
        rawBackupId: string
    ): void {
        const backupId = this.backupIdFromParam(rawBackupId)
        if (backupId === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume backup id',
                'invalid_backup_id'
            )
            return
        }
        if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown volume backup: ${backupId}`,
                reason: 'backup_not_found',
            })
            return
        }
        this.sendJson(response, 200, { deleted: true, backupId })
    }

    private async handleSecretWrite(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeSecretWriteInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secret write request',
                'invalid_secret_write_input'
            )
            return
        }
        const input = parsed.data
        this.sendJson(response, 200, {
            ref: `app-secret:${input.name}`,
            name: input.name,
            version: 1,
            sizeBytes: Buffer.byteLength(input.value, 'utf8'),
            status: 'active',
            createdAt: FIXED_GENERATED_AT,
            rotatedAt: null,
        })
    }

    private async handleSecretBind(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeSecretBindInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secret bind request',
                'invalid_secret_bind_input'
            )
            return
        }
        const input = parsed.data
        const expiresAt =
            input.expiresSeconds === undefined
                ? null
                : isoSecondsAfter(FIXED_GENERATED_AT, input.expiresSeconds)
        this.sendJson(response, 200, {
            binding: {
                bindingId: CONFORMANCE_SECRET_BINDING_ID,
                ref: `app-secret:${input.name}`,
                name: input.name,
                bindingName: input.bindingName ?? input.name,
                secretVersion: 1,
                status: 'active',
                expiresAt,
                lease: conformanceSecretLease(
                    CONFORMANCE_SECRET_BINDING_LEASE_ID,
                    'read'
                ),
            },
        })
    }

    private async handleSecretRevoke(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeSecretRevokeInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secret revoke request',
                'invalid_secret_revoke_input'
            )
            return
        }
        const input = parsed.data
        this.sendJson(response, 200, {
            revoked: true,
            ref: `app-secret:${input.name}`,
            revokedBindingIds:
                input.bindingId === undefined
                    ? [CONFORMANCE_SECRET_BINDING_ID]
                    : [input.bindingId],
            revokedLeaseIds: [CONFORMANCE_SECRET_BINDING_LEASE_ID],
        })
    }

    private handleSecretBindingsList(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimePlatformSecretBindingsListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secret bindings list query',
                'invalid_query'
            )
            return
        }
        const binding = conformancePlatformSecretBinding()
        const bindings =
            parsed.data.status === undefined ||
            parsed.data.status === binding.status
                ? [binding]
                : []
        this.sendJson(response, 200, {
            bindings: bindings.slice(0, parsed.data.limit),
            nextCursor: null,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleSecretBindingResolve(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeSecretBindingResolveInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid secret binding resolve request',
                'invalid_resolve_input'
            )
            return
        }
        const input = parsed.data
        if (
            input.bindingId !== undefined &&
            input.bindingId !== CONFORMANCE_PLATFORM_SECRET_BINDING_ID
        ) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown secret binding: ${input.bindingId}`,
                reason: 'binding_not_found',
            })
            return
        }
        const acceptedRefs = new Set([
            'platform-secret:BILLING_KEY',
            'BILLING_KEY',
            `platform-secret:${CONFORMANCE_PLATFORM_SECRET_ID}:v1:BILLING_KEY`,
        ])
        if (input.ref !== undefined && !acceptedRefs.has(input.ref)) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown secret binding: ${input.ref}`,
                reason: 'binding_not_found',
            })
            return
        }
        this.sendJson(response, 200, {
            bindingId: CONFORMANCE_PLATFORM_SECRET_BINDING_ID,
            ref: 'platform-secret:BILLING_KEY',
            secretKind: 'secret',
            value: 'conformance-resolved-secret',
            platformSecretId: CONFORMANCE_PLATFORM_SECRET_ID,
            platformSecretKey: 'BILLING_KEY',
            version: 1,
            versionId: CONFORMANCE_PLATFORM_SECRET_VERSION_ID,
            lease: conformanceSecretLease(
                CONFORMANCE_SECRET_RESOLVE_LEASE_ID,
                'read'
            ),
            resolvedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleStepUpIssue(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeStepUpIssueInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid step-up issue request',
                'invalid_step_up_input'
            )
            return
        }
        const input = parsed.data
        this.sendJson(response, 200, {
            proof: CONFORMANCE_STEP_UP_PROOF,
            proofId: CONFORMANCE_STEP_UP_PROOF_ID,
            nonce: 'conformance-nonce',
            action: input.action,
            resourceRef: input.resourceRef,
            issuedAt: FIXED_GENERATED_AT,
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, 300),
        })
    }

    private handleDatabaseCredentialsList(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeDatabaseCredentialsListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database credential lease list query',
                'invalid_query'
            )
            return
        }
        this.sendJson(response, 200, {
            leases: [conformanceDatabaseCredentialLease()],
            nextCursor: null,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleDatabaseCredentialLease(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeDatabaseCredentialLeaseInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database credential lease request',
                'invalid_lease_input'
            )
            return
        }
        const input = parsed.data
        const databaseId = input.databaseId ?? CONFORMANCE_DATABASE_ID
        if (databaseId !== CONFORMANCE_DATABASE_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database: ${databaseId}`,
                reason: 'database_not_found',
            })
            return
        }
        const ttlSeconds = input.ttlSeconds ?? 900
        const overlapSeconds = input.overlapSeconds ?? 0
        this.sendJson(
            response,
            200,
            conformanceDatabaseCredentialLease({
                role: input.role ?? null,
                expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, ttlSeconds),
                overlapExpiresAt:
                    overlapSeconds > 0
                        ? isoSecondsAfter(
                              FIXED_GENERATED_AT,
                              ttlSeconds + overlapSeconds
                          )
                        : null,
            })
        )
    }

    private async handleDatabaseCredentialRedeem(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeDatabaseCredentialRedeemInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database credential redeem request',
                'invalid_redeem_input'
            )
            return
        }
        const leaseId = parsed.data.leaseId
        if (leaseId !== CONFORMANCE_DATABASE_CREDENTIAL_LEASE_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database credential lease: ${leaseId}`,
                reason: 'lease_not_found',
            })
            return
        }
        this.sendJson(response, 200, {
            leaseId,
            databaseId: CONFORMANCE_DATABASE_ID,
            engine: 'postgres',
            host: 'postgres.internal',
            port: 5432,
            databaseName: 'app',
            username: 'app_user',
            password: CONFORMANCE_DATABASE_PASSWORD,
            url: `postgresql://app_user:${CONFORMANCE_DATABASE_PASSWORD}@postgres.internal:5432/app`,
            generation: 1,
            expiresAt: '2026-01-02T00:15:00.000Z',
            status: 'active',
        })
    }

    private async handleDatabaseCredentialRevoke(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeDatabaseCredentialRevokeInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database credential revoke request',
                'invalid_revoke_input'
            )
            return
        }
        const leaseId = parsed.data.leaseId
        if (leaseId !== CONFORMANCE_DATABASE_CREDENTIAL_LEASE_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database credential lease: ${leaseId}`,
                reason: 'lease_not_found',
            })
            return
        }
        this.sendJson(response, 200, {
            leaseId,
            revoked: true,
            revokedAt: FIXED_GENERATED_AT,
        })
    }

    private handleDatabaseConnectionDelivery(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeDatabaseConnectionDeliveryQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid database connection delivery query',
                'invalid_query'
            )
            return
        }
        if (
            parsed.data.databaseId !== undefined &&
            parsed.data.databaseId !== CONFORMANCE_DATABASE_ID
        ) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown database: ${parsed.data.databaseId}`,
                reason: 'database_not_found',
            })
            return
        }
        this.sendJson(response, 200, conformanceDatabaseConnectionDelivery())
    }

    private handleVolumeSnapshotsList(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeVolumeSnapshotsListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume snapshots list query',
                'invalid_query'
            )
            return
        }
        this.sendJson(response, 200, {
            operations: [conformanceVolumeSnapshotOperation()].slice(
                0,
                parsed.data.limit
            ),
            nextCursor: null,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleVolumeSnapshotBackup(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeVolumeSnapshotBackupInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume snapshot backup request',
                'invalid_backup_input'
            )
            return
        }
        const input = parsed.data
        this.sendJson(response, 200, {
            operation: conformanceVolumeSnapshotOperation({
                provider: input.provider,
                volumeName: input.volumeName,
                snapshotClass: input.snapshotClass ?? 'csi-snapclass',
            }),
        })
    }

    private async handleVolumeSnapshotRestore(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        rawOperationId: string
    ): Promise<void> {
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeVolumeSnapshotRestoreInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Volume snapshot restore requires confirm: true',
                'invalid_restore_input'
            )
            return
        }
        const operationId = this.snapshotOperationIdFromParam(rawOperationId)
        if (operationId === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume snapshot operation id',
                'invalid_operation_id'
            )
            return
        }
        if (operationId !== CONFORMANCE_VOLUME_SNAPSHOT_OPERATION_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown volume snapshot operation: ${operationId}`,
                reason: 'operation_not_found',
            })
            return
        }
        this.sendJson(response, 200, {
            operation: conformanceVolumeSnapshotOperation({
                kind: 'restore',
                restoreTargetVolume: parsed.data.targetVolumeName ?? 'data',
            }),
        })
    }

    private handleVolumeSnapshotDelete(
        response: ServerResponse,
        requestId: string,
        rawOperationId: string
    ): void {
        const operationId = this.snapshotOperationIdFromParam(rawOperationId)
        if (operationId === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid volume snapshot operation id',
                'invalid_operation_id'
            )
            return
        }
        if (operationId !== CONFORMANCE_VOLUME_SNAPSHOT_OPERATION_ID) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown volume snapshot operation: ${operationId}`,
                reason: 'operation_not_found',
            })
            return
        }
        this.sendJson(response, 200, {
            deleted: true,
            operation: conformanceVolumeSnapshotOperation({
                kind: 'delete',
            }),
        })
    }

    private async parseActionJsonBody(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<
        { readonly ok: true; readonly body: unknown } | { readonly ok: false }
    > {
        const result = await this.readBody(request)
        if (!result.ok) {
            await this.sendBodyReadFailure(requestId, response, result)
            return { ok: false }
        }
        const text = result.body.toString('utf8').trim()
        if (text === '') return { ok: true, body: {} }
        try {
            return { ok: true, body: JSON.parse(text) as unknown }
        } catch {
            this.sendInvalid(
                response,
                requestId,
                'Request body must be valid JSON',
                'invalid_json'
            )
            return { ok: false }
        }
    }

    private sendPolicyRefusal(
        response: ServerResponse,
        requestId: string,
        reason: string,
        message: string,
        details?: Record<string, unknown>
    ): void {
        this.sendError(response, requestId, {
            status: 412,
            code: 'FAILED_PRECONDITION',
            message,
            reason,
            retryable: false,
            ...(details === undefined ? {} : { details }),
        })
    }

    private async handlePeerAssertion(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'auth.peer',
                'auth'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = peerAssertionMintInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid peer assertion request',
                'invalid_peer_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'auth.peerAssertion',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const input = parsed.data
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'unavailable') {
            this.sendRuntimeUnavailable(
                response,
                requestId,
                'Platform secret ring is unavailable',
                'platform_secret_unavailable'
            )
            return
        }
        if (input.targetServiceId === principal.serviceId) {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message: 'A service cannot mint a peer assertion for itself',
                reason: 'source_target_conflict',
                retryable: false,
            })
            return
        }
        if (
            testCase === 'grant-missing' ||
            input.targetServiceId === 'svc_ungranted'
        ) {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message: 'No peer grant permits this source and target service',
                reason: 'grant_missing',
                retryable: false,
            })
            return
        }
        if (testCase === 'wrong-audience' || input.audience !== 'peer') {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message:
                    'The requested audience is not allowed by this peer grant',
                reason: 'wrong_audience',
                retryable: false,
            })
            return
        }
        if (input.scopes.some((scope) => scope !== 'peer.read')) {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message: 'A requested peer scope is not granted',
                reason: 'scope_not_granted',
                retryable: false,
            })
            return
        }
        const expiresAt = isoSecondsAfter(
            FIXED_GENERATED_AT,
            input.ttlSeconds ?? 60
        )
        const result = {
            assertion: CONFORMANCE_PEER_ASSERTION,
            tokenType: 'Bearer' as const,
            audience: input.audience,
            sourceServiceId: principal.serviceId,
            targetServiceId: input.targetServiceId,
            expiresAt,
            keyId: 'pk_conformance_1',
            keyGeneration: 1,
        }
        this.storeMutationIdempotency(
            'auth.peerAssertion',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private async handlePeerVerify(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'auth.verify',
                'auth'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = peerAssertionVerifyInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid peer verification request',
                'invalid_peer_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'auth.peerVerify',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const input = parsed.data
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        const parts = input.assertion.split('.')
        if (
            testCase === 'malformed' ||
            parts.length !== 2 ||
            (parts[0] ?? '') === '' ||
            (parts[1] ?? '') === ''
        ) {
            this.sendError(response, requestId, {
                status: 401,
                code: 'UNAUTHENTICATED',
                message: 'Peer assertion is malformed',
                reason: 'malformed',
                retryable: false,
            })
            return
        }
        if (testCase === 'expired') {
            this.sendError(response, requestId, {
                status: 401,
                code: 'UNAUTHENTICATED',
                message: 'Peer assertion rejected (expired)',
                reason: 'expired',
                retryable: false,
            })
            return
        }
        if (testCase === 'revoked') {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message: 'Peer assertion or grant is revoked',
                reason: 'assertion_revoked',
                retryable: false,
            })
            return
        }
        if (testCase === 'unavailable') {
            this.sendRuntimeUnavailable(
                response,
                requestId,
                'Peer authorization is unavailable',
                'peer_unavailable'
            )
            return
        }
        if (input.audience !== 'peer') {
            this.sendError(response, requestId, {
                status: 403,
                code: 'PERMISSION_DENIED',
                message:
                    'Peer assertion audience does not match the verifier audience',
                reason: 'wrong_audience',
                retryable: false,
            })
            return
        }
        const result = {
            verified: true as const,
            audience: input.audience,
            sourceServiceId: 'svc_source',
            targetServiceId: principal.serviceId,
            organizationId:
                principal.organizationId ??
                '00000000-0000-4000-8000-000000000001',
            projectId: principal.projectId,
            environmentId:
                principal.environmentId ??
                '00000000-0000-4000-8000-000000000002',
            environment: principal.environment,
            deploymentId: 'dep_source',
            workloadId: 'wl_source',
            scopes: ['peer.read'],
            keyId: 'pk_conformance_1',
            keyGeneration: 1,
            jti: 'jti_conformance_1',
            requestId: 'req_conformance_peer',
            traceparent: null,
            issuedAt: '2026-01-02T00:00:00.000Z',
            expiresAt: '2026-01-02T00:01:00.000Z',
        }
        this.storeMutationIdempotency(
            'auth.peerVerify',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleAccessLogQuery(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'access_log.read',
                'access_log'
            )
        )
            return
        const rawWindow = url.searchParams.get('window')
        if (rawWindow !== null && !(rawWindow in ACCESS_LOG_WINDOW_MS)) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Access-log window is not supported',
                reason: 'invalid_window',
                retryable: false,
            })
            return
        }
        const parsedQuery = accessLogQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid access-log query',
                'invalid_query'
            )
            return
        }
        const query = parsedQuery.data
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'source-unconfigured') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message:
                    'No ingress host is attributed to this service, so the Traefik access log source is unconfigured',
                reason: 'access_log_source_unconfigured',
                retryable: false,
                details: {
                    dependency: 'traefik-access-log',
                    manualPath: ACCESS_LOG_MANUAL_PATH,
                },
            })
            return
        }
        if (testCase === 'unavailable') {
            this.sendError(response, requestId, {
                status: 503,
                code: 'UNAVAILABLE',
                message: 'The access log store is unavailable',
                reason: 'access_log_unavailable',
                retryable: true,
                details: {
                    dependency: 'traefik-access-log',
                    manualPath: ACCESS_LOG_MANUAL_PATH,
                    retryable: true,
                },
            })
            return
        }
        if (query.cursor !== undefined) {
            const match = /^al_([0-9]+)$/.exec(query.cursor)
            if (match === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Access-log cursor is malformed',
                    'invalid_cursor'
                )
                return
            }
            const numeric = Number.parseInt(match[1] ?? '', 10)
            if (numeric < 1) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message:
                        'Access-log cursor is expired or belongs to another query',
                    reason: 'cursor_expired',
                    retryable: false,
                })
                return
            }
        }
        if (query.hostname !== undefined) {
            const host = query.hostname.toLowerCase()
            if (
                host.includes('://') ||
                host.includes(' ') ||
                host.includes('..') ||
                (host.includes('*') && !host.startsWith('*.'))
            ) {
                this.sendError(response, requestId, {
                    status: 403,
                    code: 'PERMISSION_DENIED',
                    message: 'Hostname or wildcard host is not valid',
                    reason: 'invalid_host',
                    retryable: false,
                })
                return
            }
            if (host !== 'api.example.com') {
                this.sendError(response, requestId, {
                    status: 403,
                    code: 'PERMISSION_DENIED',
                    message: 'Hostname is not attributed to this service',
                    reason: 'host_not_owned',
                    retryable: false,
                })
                return
            }
        }
        const windowMs = ACCESS_LOG_WINDOW_MS[query.window]
        const toMs = Date.parse(FIXED_GENERATED_AT)
        const from = new Date(toMs - windowMs).toISOString()
        const latencyBuckets = ACCESS_LOG_LATENCY_BUCKETS.map((label) => ({
            label,
            count: label === '<50ms' ? 1 : 0,
        }))
        const sources = accessLogSourceFixtures()
        const selectedSource = query.source
        const hasEvents =
            selectedSource === 'all' || selectedSource === 'traefik'
        const events = hasEvents
            ? [
                  {
                      id: 'al_1',
                      occurredAt: '2026-01-01T23:59:00.000Z',
                      method: 'GET',
                      hostname: 'api.example.com',
                      path: '/api/orders',
                      status: 200,
                      statusClass: '2xx',
                      durationMs: 12,
                      bytes: 128,
                  },
              ]
            : []
        const totalRequests = events.length
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            window: query.window,
            from,
            to: FIXED_GENERATED_AT,
            generatedAt: FIXED_GENERATED_AT,
            totalRequests,
            sampleCount: events.length,
            truncated: false,
            nextCursor: null,
            statusClasses: {
                '1xx': 0,
                '2xx': totalRequests,
                '3xx': 0,
                '4xx': 0,
                '5xx': 0,
            },
            hostnames:
                totalRequests > 0
                    ? [{ hostname: 'api.example.com', requests: totalRequests }]
                    : [],
            paths:
                totalRequests > 0
                    ? [{ path: '/api/orders', requests: totalRequests }]
                    : [],
            latency: {
                count: totalRequests,
                avgMs: totalRequests > 0 ? 12 : null,
                p50Ms: totalRequests > 0 ? 12 : null,
                p95Ms: totalRequests > 0 ? 12 : null,
                maxMs: totalRequests > 0 ? 12 : null,
                buckets: latencyBuckets.map((bucket) => ({
                    label: bucket.label,
                    count: totalRequests > 0 ? bucket.count : 0,
                })),
            },
            events: events.slice(0, query.limit),
            sources,
        })
    }

    private handleProcessPolicyGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.read',
                'processes'
            )
        )
            return
        this.sendJson(response, 200, structuredClone(this.processPolicy))
    }

    private async handleProcessPolicyUpdate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.write',
                'processes'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeProcessPolicyUpdateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process policy update request',
                'invalid_policy_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'processes.policy.update',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const body = parsed.data
        const weaken = (
            field: string,
            reason: string,
            message: string
        ): void => {
            this.sendPolicyRefusal(response, requestId, reason, message, {
                field,
                dependency: 'process-policy',
                manualPath: PROCESS_HARDENING_MANUAL_PATH,
            })
        }
        if (body.runAsUid !== undefined && body.runAsUid <= 0) {
            weaken(
                'runAsUid',
                'hardening_policy_weakening_forbidden',
                'Process policy cannot run as root'
            )
            return
        }
        if (body.runAsGid !== undefined && body.runAsGid <= 0) {
            weaken(
                'runAsGid',
                'hardening_policy_weakening_forbidden',
                'Process policy cannot run as root'
            )
            return
        }
        if (body.privileged === true) {
            weaken(
                'privileged',
                'hardening_policy_weakening_forbidden',
                'Process policy cannot enable privileged containers'
            )
            return
        }
        if (
            body.capabilitiesAdd !== undefined &&
            body.capabilitiesAdd.length > 0
        ) {
            weaken(
                'capabilitiesAdd',
                'hardening_policy_weakening_forbidden',
                'Process policy cannot add capabilities'
            )
            return
        }
        if (body.readonlyRootfs === false) {
            weaken(
                'readonlyRootfs',
                'hardening_policy_weakening_forbidden',
                'Process policy must keep the root filesystem read-only'
            )
            return
        }
        if (body.noNewPrivileges === false) {
            weaken(
                'noNewPrivileges',
                'hardening_policy_weakening_forbidden',
                'Process policy must keep no-new-privileges enabled'
            )
            return
        }
        if (
            body.seccompProfile !== undefined &&
            body.seccompProfile !== 'RuntimeDefault'
        ) {
            weaken(
                'seccompProfile',
                'hardening_policy_weakening_forbidden',
                'Process policy must keep the RuntimeDefault seccomp profile'
            )
            return
        }
        if (
            body.capabilitiesDrop !== undefined &&
            !body.capabilitiesDrop.includes('ALL')
        ) {
            weaken(
                'capabilitiesDrop',
                'capabilities_drop_required',
                'Process policy must drop ALL Linux capabilities'
            )
            return
        }
        if (
            body.revision !== undefined &&
            body.revision !== Number(this.processPolicy.revision)
        ) {
            this.sendError(response, requestId, {
                status: 409,
                code: 'CONFLICT',
                message: 'Process policy revision conflict',
                reason: 'row_version_conflict',
                retryable: false,
                details: { currentRevision: this.processPolicy.revision },
            })
            return
        }
        const { revision: _revision, ...patch } = body
        this.processPolicy = {
            ...this.processPolicy,
            ...patch,
            revision: Number(this.processPolicy.revision ?? 1) + 1,
        }
        this.storeMutationIdempotency(
            'processes.policy.update',
            idempotencyKey,
            bodyHash,
            this.processPolicy
        )
        this.sendJson(response, 200, structuredClone(this.processPolicy))
    }

    private handleProcessesList(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.read',
                'processes'
            )
        )
            return
        const processes = [...this.processes.values()]
            .filter(
                (process) =>
                    process.serviceId === principal.serviceId &&
                    process.deploymentId === principal.deploymentId &&
                    process.environment === principal.environment
            )
            .map((process) => structuredClone(process))
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            processes,
            quota: {
                maxChildren: 8,
                createRateLimitPerMinute: 10,
                killSwitch: false,
                execEnabled: true,
                execRequiresApproval: false,
            },
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleProcessGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawProcessId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.read',
                'processes'
            )
        )
            return
        const processId = decodePathSegment(rawProcessId)
        if (processId === undefined || !isUuid(processId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process id',
                'invalid_process_id'
            )
            return
        }
        const process = this.processes.get(processId)
        if (process === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown process: ${processId}`,
                reason: 'process_not_found',
            })
            return
        }
        this.sendJson(response, 200, structuredClone(process))
    }

    private async handleProcessCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.write',
                'processes'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeProcessCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process create request',
                'invalid_process_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'processes.create',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'cosign-unavailable') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'cosign_enforce_unavailable',
                'Image signature enforcement is unavailable because cosign is not installed'
            )
            return
        }
        if (testCase === 'egress-unavailable') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'egress_default_deny_unavailable',
                'Default-deny egress policy is unavailable'
            )
            return
        }
        if (testCase === 'kill-switch') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'kill_switch_active',
                'Child process creation is disabled by the kill switch'
            )
            return
        }
        if (testCase === 'quota') {
            this.sendQuotaExceeded(
                response,
                requestId,
                'Child process quota exceeded'
            )
            return
        }
        if (testCase === 'engine') {
            this.sendRuntimeUnavailable(
                response,
                requestId,
                'Container engine is unavailable',
                'engine_unavailable'
            )
            return
        }
        if (testCase === 'payload-too-large') {
            this.sendPayloadTooLarge(
                response,
                requestId,
                'Process request payload is too large'
            )
            return
        }
        const input = parsed.data
        const id = this.nextProcessId()
        const process = conformanceProcess(principal, {
            id,
            name: input.name ?? `child-${String(this.processSequence)}`,
            image: input.image,
            imageDigest: input.image.slice(input.image.indexOf('@') + 1),
            command: input.command,
            ttlSeconds: input.ttlSeconds,
        })
        this.processes.set(id, process)
        this.storeMutationIdempotency(
            'processes.create',
            idempotencyKey,
            bodyHash,
            process
        )
        this.sendJson(response, 200, structuredClone(process))
    }

    private handleProcessLifecycleAction(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawProcessId: string,
        action: 'stop' | 'restart' | 'start'
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.write',
                'processes'
            )
        )
            return
        const processId = decodePathSegment(rawProcessId)
        if (processId === undefined || !isUuid(processId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process id',
                'invalid_process_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({ action, processId })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                `processes.${action}`,
                idempotencyKey,
                bodyHash
            )
        )
            return
        const process = this.processes.get(processId)
        if (process === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown process: ${processId}`,
                reason: 'process_not_found',
            })
            return
        }
        if (action === 'stop') {
            process.status = 'stopped'
            process.stoppedAt = FIXED_GENERATED_AT
            process.exitCode = 0
            process.updatedAt = FIXED_GENERATED_AT
        } else if (action === 'restart') {
            process.status = 'running'
            process.stoppedAt = null
            process.exitCode = null
            process.lastError = null
            process.restartCount = Number(process.restartCount ?? 0) + 1
            process.updatedAt = FIXED_GENERATED_AT
        } else {
            process.status = 'running'
            process.stoppedAt = null
            process.exitCode = null
            process.lastError = null
            process.updatedAt = FIXED_GENERATED_AT
        }
        this.storeMutationIdempotency(
            `processes.${action}`,
            idempotencyKey,
            bodyHash,
            process
        )
        this.sendJson(response, 200, structuredClone(process))
    }

    private async handleProcessSignal(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawProcessId: string
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.write',
                'processes'
            )
        )
            return
        const processId = decodePathSegment(rawProcessId)
        if (processId === undefined || !isUuid(processId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process id',
                'invalid_process_id'
            )
            return
        }
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeProcessSignalSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process signal request',
                'invalid_signal'
            )
            return
        }
        const signal = parsed.data.signal
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({ action: 'signal', processId, signal })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'processes.signal',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const process = this.processes.get(processId)
        if (process === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown process: ${processId}`,
                reason: 'process_not_found',
            })
            return
        }
        if (process.status !== 'running') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'process_not_running',
                'Process is not running'
            )
            return
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'signal-unsupported'
        ) {
            this.sendPolicyRefusal(
                response,
                requestId,
                'signal_unsupported',
                `Signal ${signal} is not supported by the process engine adapter`,
                {
                    signal,
                    dependency: 'docker-engine',
                    manualPath:
                        'Operator → Runtime → process engine (use SIGTERM or SIGKILL on the Docker engine adapter)',
                }
            )
            return
        }
        process.updatedAt = FIXED_GENERATED_AT
        this.storeMutationIdempotency(
            'processes.signal',
            idempotencyKey,
            bodyHash,
            process
        )
        this.sendJson(response, 200, structuredClone(process))
    }

    private handleProcessLogsStream(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL,
        rawProcessId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.read',
                'processes'
            )
        )
            return
        const processId = decodePathSegment(rawProcessId)
        if (processId === undefined || !isUuid(processId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process id',
                'invalid_process_id'
            )
            return
        }
        if (!this.processes.has(processId)) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown process: ${processId}`,
                reason: 'process_not_found',
            })
            return
        }
        const rawAfterQuery = url.searchParams.has('after')
            ? (url.searchParams.get('after') ?? '')
            : undefined
        if (
            rawAfterQuery !== undefined &&
            (rawAfterQuery.length === 0 || rawAfterQuery.length > 512)
        ) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process log stream cursor',
                'invalid_cursor'
            )
            return
        }
        const parsedQuery = runtimeProcessLogsQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process logs query',
                'invalid_query'
            )
            return
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'cursor-expired'
        ) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Process log stream cursor is beyond retention',
                reason: 'cursor_expired',
                retryable: false,
                details: { retainedAfter: 'plog_1' },
            })
            return
        }
        const afterQuery = url.searchParams.has('after')
            ? (url.searchParams.get('after') ?? '')
            : undefined
        const rawCursor =
            afterQuery ?? headerValue(request.headers, 'last-event-id')
        let afterIndex: number | undefined
        if (rawCursor !== undefined) {
            if (rawCursor.length === 0 || rawCursor.length > 512) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid process log stream cursor',
                    'invalid_cursor'
                )
                return
            }
            const match = /^plog_([0-9]+)$/.exec(rawCursor)
            if (match === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid process log stream cursor',
                    'invalid_cursor'
                )
                return
            }
            const numeric = Number.parseInt(match[1] ?? '', 10)
            if (numeric < 1) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message: 'Process log stream cursor is beyond retention',
                    reason: 'cursor_expired',
                    retryable: false,
                    details: { retainedAfter: 'plog_1' },
                })
                return
            }
            afterIndex = numeric
        }
        let lines = conformanceProcessLogs(processId).filter((line) => {
            if (afterIndex === undefined) return true
            const numeric = Number.parseInt(
                String(line.id).slice('plog_'.length),
                10
            )
            return numeric > afterIndex
        })
        const tail = parsedQuery.data.tail
        if (tail === 0) lines = []
        else lines = lines.slice(-tail)
        lines = lines.slice(0, parsedQuery.data.limit)
        startSse(response)
        for (const line of lines) {
            writeSseFrame(response, {
                event: 'message',
                id: String(line.id),
                data: line,
            })
        }
        writeSseClose(response, 'end')
    }

    private async handleProcessExec(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.exec',
                'processes'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeProcessExecInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process exec request',
                'invalid_exec_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'processes.exec',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'approval') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'exec_approval_required',
                'Process exec requires approval before it can run'
            )
            return
        }
        if (testCase === 'egress-unavailable') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'egress_default_deny_unavailable',
                'Default-deny egress policy is unavailable'
            )
            return
        }
        if (testCase === 'kill-switch') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'kill_switch_active',
                'Process exec is disabled by the kill switch'
            )
            return
        }
        if (testCase === 'quota') {
            this.sendQuotaExceeded(
                response,
                requestId,
                'Process exec quota exceeded'
            )
            return
        }
        if (testCase === 'engine') {
            this.sendRuntimeUnavailable(
                response,
                requestId,
                'Container engine is unavailable',
                'engine_unavailable'
            )
            return
        }
        if (testCase === 'payload-too-large') {
            this.sendPayloadTooLarge(
                response,
                requestId,
                'Process exec request payload is too large'
            )
            return
        }
        const input = parsed.data
        const process = this.processes.get(input.processId)
        if (process === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown process: ${input.processId}`,
                reason: 'process_not_found',
            })
            return
        }
        if (process.status !== 'running') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'process_not_running',
                'Process is not running'
            )
            return
        }
        const exec = {
            execId: this.nextExecId(),
            processId: input.processId,
            exitCode: 0,
            output: 'conformance exec output\n',
            outputTruncated: false,
            timedOut: false,
            durationMs: 12,
            commandDigest: `sha256:${hashJson(input.command)}`,
            auditId: 'audit_exec_conformance',
            executedAt: FIXED_GENERATED_AT,
        }
        this.storeMutationIdempotency(
            'processes.exec',
            idempotencyKey,
            bodyHash,
            exec
        )
        this.sendJson(response, 200, exec)
    }

    private async handleProcessTaskRun(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.write',
                'processes'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeProcessTaskInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid process task request',
                'invalid_task_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'processes.tasks.run',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'cosign-unavailable') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'cosign_enforce_unavailable',
                'Image signature enforcement is unavailable because cosign is not installed'
            )
            return
        }
        if (testCase === 'egress-unavailable') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'egress_default_deny_unavailable',
                'Default-deny egress policy is unavailable'
            )
            return
        }
        if (testCase === 'kill-switch') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'kill_switch_active',
                'Process task execution is disabled by the kill switch'
            )
            return
        }
        if (testCase === 'quota') {
            this.sendQuotaExceeded(
                response,
                requestId,
                'Process task quota exceeded'
            )
            return
        }
        if (testCase === 'engine') {
            this.sendRuntimeUnavailable(
                response,
                requestId,
                'Container engine is unavailable',
                'engine_unavailable'
            )
            return
        }
        if (testCase === 'payload-too-large') {
            this.sendPayloadTooLarge(
                response,
                requestId,
                'Process task request payload is too large'
            )
            return
        }
        const input = parsed.data
        const task = conformanceTask(principal, {
            taskId: this.nextTaskId(),
            command: input.command,
            timeoutMs: input.timeoutMs,
            ttlSeconds: input.ttlSeconds,
            maxOutputBytes: input.maxOutputBytes,
        })
        this.tasks.set(String(task.taskId), task)
        this.storeMutationIdempotency(
            'processes.tasks.run',
            idempotencyKey,
            bodyHash,
            task
        )
        this.sendJson(response, 200, structuredClone(task))
    }

    private handleProcessTaskGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawTaskId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'processes.read',
                'processes'
            )
        )
            return
        const taskId = decodePathSegment(rawTaskId)
        if (taskId === undefined || !isUuid(taskId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid task id',
                'invalid_task_id'
            )
            return
        }
        const task = this.tasks.get(taskId)
        if (task === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown process task: ${taskId}`,
                reason: 'task_not_found',
            })
            return
        }
        this.sendJson(response, 200, structuredClone(task))
    }

    private handleJobsList(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'jobs.read',
                'jobs'
            )
        )
            return
        const parsedQuery = runtimeJobsListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid jobs list query',
                'invalid_query'
            )
            return
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'cursor-expired'
        ) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Jobs cursor is beyond retention',
                reason: 'cursor_expired',
                retryable: false,
            })
            return
        }
        const query = parsedQuery.data
        const jobs = [...this.jobs.values()].filter(
            (job) =>
                job.serviceId === principal.serviceId &&
                job.deploymentId === principal.deploymentId &&
                job.environment === principal.environment &&
                (query.status === undefined || job.status === query.status)
        )
        let offset = 0
        if (query.cursor !== undefined) {
            const match = /^jobc_([0-9]+)$/.exec(query.cursor)
            if (match === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid jobs list cursor',
                    'invalid_cursor'
                )
                return
            }
            offset = Number.parseInt(match[1] ?? '', 10)
            if (offset > jobs.length) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid jobs list cursor',
                    'invalid_cursor'
                )
                return
            }
        }
        const page = jobs.slice(offset, offset + query.limit)
        const nextOffset = offset + page.length
        const truncated = nextOffset < jobs.length
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            jobs: page.map((job) => structuredClone(job)),
            nextCursor: truncated ? `jobc_${String(nextOffset)}` : null,
            truncated,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleJobCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'jobs.write',
                'jobs'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeJobEnqueueInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid job enqueue request',
                'invalid_job_input'
            )
            return
        }
        const input = parsed.data
        if (
            Buffer.byteLength(JSON.stringify(input.payload), 'utf8') >
            RUNTIME_JOB_PAYLOAD_MAX_BYTES
        ) {
            this.sendPayloadTooLarge(
                response,
                requestId,
                `Job payload must be at most ${String(RUNTIME_JOB_PAYLOAD_MAX_BYTES)} bytes`
            )
            return
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'payload-too-large'
        ) {
            this.sendPayloadTooLarge(
                response,
                requestId,
                `Job payload must be at most ${String(RUNTIME_JOB_PAYLOAD_MAX_BYTES)} bytes`
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'jobs.create',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'quota') {
            this.sendQuotaExceeded(
                response,
                requestId,
                'Job enqueue quota exceeded'
            )
            return
        }
        if (testCase === 'kill-switch') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'kill_switch_active',
                'Job enqueue is disabled by the kill switch'
            )
            return
        }
        if (testCase === 'engine') {
            this.sendRuntimeUnavailable(
                response,
                requestId,
                'Job queue is unavailable',
                'engine_unavailable'
            )
            return
        }
        const job = conformanceJob(principal, {
            id: this.nextJobId(),
            name: input.name,
            status: 'queued',
            payload: input.payload,
            maxAttempts: input.maxAttempts,
            timeoutMs: input.timeoutMs,
            ttlSeconds: input.ttlSeconds,
        })
        this.jobs.set(String(job.id), job)
        this.storeMutationIdempotency(
            'jobs.create',
            idempotencyKey,
            bodyHash,
            job
        )
        this.sendJson(response, 200, structuredClone(job))
    }

    private handleJobGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawJobId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'jobs.read',
                'jobs'
            )
        )
            return
        const jobId = decodePathSegment(rawJobId)
        if (jobId === undefined || !isUuid(jobId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid job id',
                'invalid_job_id'
            )
            return
        }
        const job = this.jobs.get(jobId)
        if (job === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown job: ${jobId}`,
                reason: 'job_not_found',
            })
            return
        }
        this.sendJson(response, 200, structuredClone(job))
    }

    private async handleJobAwait(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawJobId: string
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'jobs.read',
                'jobs'
            )
        )
            return
        const jobId = decodePathSegment(rawJobId)
        if (jobId === undefined || !isUuid(jobId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid job id',
                'invalid_job_id'
            )
            return
        }
        const parsedBody = await this.parseActionJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeJobAwaitInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid job await request',
                'invalid_await_input'
            )
            return
        }
        const job = this.jobs.get(jobId)
        if (job === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown job: ${jobId}`,
                reason: 'job_not_found',
            })
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (
            testCase === 'conflict' ||
            testCase === 'await-conflict' ||
            testCase === 'job-conflict'
        ) {
            this.sendError(response, requestId, {
                status: 409,
                code: 'CONFLICT',
                message: 'Job is not awaitable in its current state',
                reason: 'job_conflict',
                retryable: false,
            })
            return
        }
        if (
            testCase === 'timeout' ||
            testCase === 'await-timeout' ||
            testCase === 'job-timeout'
        ) {
            this.sendPolicyRefusal(
                response,
                requestId,
                'await_timeout',
                'Job did not reach a terminal state before the await timeout'
            )
            return
        }
        this.sendJson(response, 200, structuredClone(job))
    }

    private handleJobCancel(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawJobId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'jobs.write',
                'jobs'
            )
        )
            return
        const jobId = decodePathSegment(rawJobId)
        if (jobId === undefined || !isUuid(jobId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid job id',
                'invalid_job_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({ jobId })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'jobs.cancel',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const job = this.jobs.get(jobId)
        if (job === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown job: ${jobId}`,
                reason: 'job_not_found',
            })
            return
        }
        if (job.status === 'completed' || job.status === 'failed') {
            this.sendError(response, requestId, {
                status: 409,
                code: 'CONFLICT',
                message: `Job cannot be cancelled from status ${job.status}`,
                reason: 'job_not_cancellable',
                retryable: false,
            })
            return
        }
        if (job.status !== 'cancelled') {
            job.status = 'cancelled'
            job.cancelledAt = FIXED_GENERATED_AT
            job.updatedAt = FIXED_GENERATED_AT
        }
        this.storeMutationIdempotency(
            'jobs.cancel',
            idempotencyKey,
            bodyHash,
            job
        )
        this.sendJson(response, 200, structuredClone(job))
    }

    private handleSchedulesList(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'schedules.read',
                'schedules'
            )
        )
            return
        const schedules = [...this.schedules.values()]
            .filter(
                (schedule) =>
                    schedule.serviceId === principal.serviceId &&
                    schedule.deploymentId === principal.deploymentId &&
                    schedule.environment === principal.environment
            )
            .map((schedule) => structuredClone(schedule))
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            schedules,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleScheduleGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawScheduleId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'schedules.read',
                'schedules'
            )
        )
            return
        const scheduleId = decodePathSegment(rawScheduleId)
        if (scheduleId === undefined || !isUuid(scheduleId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule id',
                'invalid_schedule_id'
            )
            return
        }
        const schedule = this.schedules.get(scheduleId)
        if (schedule === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown schedule: ${scheduleId}`,
                reason: 'schedule_not_found',
            })
            return
        }
        this.sendJson(response, 200, structuredClone(schedule))
    }

    private async handleScheduleCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'schedules.manage',
                'schedules'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeScheduleCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule create request',
                'invalid_schedule_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'schedules.create',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const input = parsed.data
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (
            testCase === 'placement-unsupported' ||
            input.placement !== 'docker'
        ) {
            this.sendPolicyRefusal(
                response,
                requestId,
                'placement_unsupported',
                `Schedule placement '${input.placement}' is not supported by this runtime`,
                {
                    placement: input.placement,
                    supportedPlacements: ['docker'],
                }
            )
            return
        }
        if (testCase === 'quota') {
            this.sendQuotaExceeded(
                response,
                requestId,
                'Schedule quota exceeded'
            )
            return
        }
        if (testCase === 'engine') {
            this.sendRuntimeUnavailable(
                response,
                requestId,
                'Schedule scheduler is unavailable',
                'engine_unavailable'
            )
            return
        }
        if (testCase === 'kill-switch') {
            this.sendPolicyRefusal(
                response,
                requestId,
                'kill_switch_active',
                'Schedule creation is disabled by the kill switch'
            )
            return
        }
        if (testCase === 'payload-too-large') {
            this.sendPayloadTooLarge(
                response,
                requestId,
                'Schedule request payload is too large'
            )
            return
        }
        const schedule = conformanceSchedule(principal, {
            id: this.nextScheduleId(),
            name: input.name,
            description: input.description ?? null,
            kind: input.kind,
            expression: input.expression,
            timezone: input.timezone ?? null,
            overlap: input.overlap,
            command: input.command,
            placement: input.placement,
            nextRunAt:
                input.kind === 'interval' && /^[0-9]+$/.test(input.expression)
                    ? isoSecondsAfter(
                          FIXED_GENERATED_AT,
                          Number.parseInt(input.expression, 10)
                      )
                    : '2026-01-02T02:00:00.000Z',
        })
        this.schedules.set(String(schedule.id), schedule)
        this.scheduleRuns.set(String(schedule.id), [])
        this.storeMutationIdempotency(
            'schedules.create',
            idempotencyKey,
            bodyHash,
            schedule
        )
        this.sendJson(response, 200, structuredClone(schedule))
    }

    private async handleScheduleAction(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawScheduleId: string,
        action: 'update' | 'pause' | 'resume' | 'run-now'
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'schedules.manage',
                'schedules'
            )
        )
            return
        const scheduleId = decodePathSegment(rawScheduleId)
        if (scheduleId === undefined || !isUuid(scheduleId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule id',
                'invalid_schedule_id'
            )
            return
        }
        const parsedBody =
            action === 'update'
                ? await this.parseJsonBody(request, response, requestId)
                : await this.parseActionJsonBody(request, response, requestId)
        if (!parsedBody.ok) return
        const schema =
            action === 'update'
                ? runtimeScheduleUpdateInputSchema
                : runtimeScheduleActionInputSchema
        const parsed = schema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule request',
                'invalid_schedule_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        const namespace =
            action === 'update'
                ? 'schedules.update'
                : action === 'pause'
                  ? 'schedules.pause'
                  : action === 'resume'
                    ? 'schedules.resume'
                    : 'schedules.runNow'
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                namespace,
                idempotencyKey,
                bodyHash
            )
        )
            return
        const schedule = this.schedules.get(scheduleId)
        if (schedule === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown schedule: ${scheduleId}`,
                reason: 'schedule_not_found',
            })
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'row-version') {
            this.sendError(response, requestId, {
                status: 409,
                code: 'CONFLICT',
                message: 'Schedule row version conflict',
                reason: 'row_version_conflict',
                retryable: false,
                details: { currentRowVersion: schedule.rowVersion },
            })
            return
        }
        const actionInput = parsed.data as {
            readonly rowVersion?: number
            readonly name?: string
            readonly description?: string | null
            readonly kind?: 'cron' | 'interval'
            readonly expression?: string
            readonly timezone?: string | null
            readonly overlap?: 'skip' | 'allow' | 'replace'
            readonly command?: readonly string[]
            readonly placement?: 'docker' | 'kubernetes' | 'nomad'
        }
        if (
            actionInput.rowVersion !== undefined &&
            actionInput.rowVersion !== schedule.rowVersion
        ) {
            this.sendError(response, requestId, {
                status: 409,
                code: 'CONFLICT',
                message: 'Schedule row version conflict',
                reason: 'row_version_conflict',
                retryable: false,
                details: { currentRowVersion: schedule.rowVersion },
            })
            return
        }
        if (
            actionInput.placement !== undefined &&
            actionInput.placement !== 'docker'
        ) {
            this.sendPolicyRefusal(
                response,
                requestId,
                'placement_unsupported',
                `Schedule placement '${actionInput.placement}' is not supported by this runtime`,
                {
                    placement: actionInput.placement,
                    supportedPlacements: ['docker'],
                }
            )
            return
        }
        if (action === 'update') {
            if (actionInput.name !== undefined) schedule.name = actionInput.name
            if (actionInput.description !== undefined)
                schedule.description = actionInput.description
            if (actionInput.kind !== undefined) schedule.kind = actionInput.kind
            if (actionInput.expression !== undefined)
                schedule.expression = actionInput.expression
            if (actionInput.timezone !== undefined)
                schedule.timezone = actionInput.timezone
            if (actionInput.overlap !== undefined)
                schedule.overlap = actionInput.overlap
            if (actionInput.command !== undefined)
                schedule.command = [...actionInput.command]
            if (actionInput.placement !== undefined)
                schedule.placement = actionInput.placement
            schedule.rowVersion = Number(schedule.rowVersion) + 1
            schedule.updatedAt = FIXED_GENERATED_AT
            this.storeMutationIdempotency(
                namespace,
                idempotencyKey,
                bodyHash,
                schedule
            )
            this.sendJson(response, 200, structuredClone(schedule))
            return
        }
        if (action === 'pause') {
            schedule.enabled = false
            schedule.pausedAt = FIXED_GENERATED_AT
            schedule.rowVersion = Number(schedule.rowVersion) + 1
            schedule.updatedAt = FIXED_GENERATED_AT
            this.storeMutationIdempotency(
                namespace,
                idempotencyKey,
                bodyHash,
                schedule
            )
            this.sendJson(response, 200, structuredClone(schedule))
            return
        }
        if (action === 'resume') {
            schedule.enabled = true
            schedule.pausedAt = null
            schedule.rowVersion = Number(schedule.rowVersion) + 1
            schedule.updatedAt = FIXED_GENERATED_AT
            this.storeMutationIdempotency(
                namespace,
                idempotencyKey,
                bodyHash,
                schedule
            )
            this.sendJson(response, 200, structuredClone(schedule))
            return
        }
        const run = conformanceScheduleRun(principal, {
            id: this.nextRunId(),
            scheduleId,
            trigger: 'manual',
            actorType: 'workload',
            actorId: principal.workloadId,
            status: 'enqueued',
            scheduledFor: FIXED_GENERATED_AT,
        })
        const runs = this.scheduleRuns.get(scheduleId) ?? []
        runs.push(run)
        this.scheduleRuns.set(scheduleId, runs)
        schedule.runCount = Number(schedule.runCount ?? 0) + 1
        schedule.lastRunAt = FIXED_GENERATED_AT
        schedule.rowVersion = Number(schedule.rowVersion) + 1
        schedule.updatedAt = FIXED_GENERATED_AT
        this.storeMutationIdempotency(namespace, idempotencyKey, bodyHash, run)
        this.sendJson(response, 200, structuredClone(run))
    }

    private handleScheduleDelete(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawScheduleId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'schedules.manage',
                'schedules'
            )
        )
            return
        const scheduleId = decodePathSegment(rawScheduleId)
        if (scheduleId === undefined || !isUuid(scheduleId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule id',
                'invalid_schedule_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({ scheduleId })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'schedules.delete',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const schedule = this.schedules.get(scheduleId)
        if (schedule === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown schedule: ${scheduleId}`,
                reason: 'schedule_not_found',
            })
            return
        }
        this.schedules.delete(scheduleId)
        this.scheduleRuns.delete(scheduleId)
        const deleted = structuredClone(schedule)
        this.storeMutationIdempotency(
            'schedules.delete',
            idempotencyKey,
            bodyHash,
            schedule
        )
        this.sendJson(response, 200, deleted)
    }

    private handleScheduleRuns(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL,
        rawScheduleId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'schedules.read',
                'schedules'
            )
        )
            return
        const scheduleId = decodePathSegment(rawScheduleId)
        if (scheduleId === undefined || !isUuid(scheduleId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule id',
                'invalid_schedule_id'
            )
            return
        }
        if (!this.schedules.has(scheduleId)) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown schedule: ${scheduleId}`,
                reason: 'schedule_not_found',
            })
            return
        }
        const parsedQuery = runtimeScheduleRunsListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule runs query',
                'invalid_query'
            )
            return
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'cursor-expired'
        ) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Schedule runs cursor is beyond retention',
                reason: 'cursor_expired',
                retryable: false,
            })
            return
        }
        const runs = this.scheduleRuns.get(scheduleId) ?? []
        let offset = 0
        const query = parsedQuery.data
        if (query.cursor !== undefined) {
            const match = /^srun_([0-9]+)$/.exec(query.cursor)
            if (match === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid schedule runs cursor',
                    'invalid_cursor'
                )
                return
            }
            offset = Number.parseInt(match[1] ?? '', 10)
            if (offset > runs.length) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid schedule runs cursor',
                    'invalid_cursor'
                )
                return
            }
        }
        const page = runs.slice(offset, offset + query.limit)
        const nextOffset = offset + page.length
        const truncated = nextOffset < runs.length
        this.sendJson(response, 200, {
            scheduleId,
            runs: page.map((run) => structuredClone(run)),
            nextCursor: truncated ? `srun_${String(nextOffset)}` : null,
            truncated,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleScheduleRunGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawScheduleId: string,
        rawRunId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'schedules.read',
                'schedules'
            )
        )
            return
        const scheduleId = decodePathSegment(rawScheduleId)
        const runId = decodePathSegment(rawRunId)
        if (scheduleId === undefined || !isUuid(scheduleId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule id',
                'invalid_schedule_id'
            )
            return
        }
        if (runId === undefined || !isUuid(runId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid schedule run id',
                'invalid_run_id'
            )
            return
        }
        if (!this.schedules.has(scheduleId)) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown schedule: ${scheduleId}`,
                reason: 'schedule_not_found',
            })
            return
        }
        const run = (this.scheduleRuns.get(scheduleId) ?? []).find(
            (candidate) => candidate.id === runId
        )
        if (run === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown schedule run: ${runId}`,
                reason: 'run_not_found',
            })
            return
        }
        this.sendJson(response, 200, structuredClone(run))
    }

    private async handleEventPublish(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'events.publish',
                'events'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeEventPublishInputSchema.safeParse(parsedBody.body)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid event publish request',
                'invalid_event_input'
            )
            return
        }
        const input = parsed.data
        if (
            Buffer.byteLength(JSON.stringify(input.payload), 'utf8') >
            RUNTIME_EVENT_PAYLOAD_MAX_BYTES
        ) {
            this.sendPayloadTooLarge(
                response,
                requestId,
                `Event payload must be at most ${String(RUNTIME_EVENT_PAYLOAD_MAX_BYTES)} bytes`
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'events.publish',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'payload-too-large') {
            this.sendPayloadTooLarge(
                response,
                requestId,
                `Event payload must be at most ${String(RUNTIME_EVENT_PAYLOAD_MAX_BYTES)} bytes`
            )
            return
        }
        if (testCase === 'quota') {
            this.sendQuotaExceeded(
                response,
                requestId,
                'Event publish quota exceeded'
            )
            return
        }
        const fingerprint = eventFingerprint({
            eventId: input.eventId,
            type: input.type,
            category: input.category,
            payload: input.payload,
        })
        const existing = this.eventsById.get(input.eventId)
        if (existing !== undefined) {
            if (existing.fingerprint !== fingerprint) {
                this.sendError(response, requestId, {
                    status: 409,
                    code: 'CONFLICT',
                    message:
                        'eventId was already published with a different payload',
                    reason: 'event_conflict',
                    retryable: false,
                })
                return
            }
            const replayedResponse = {
                ...structuredClone(existing.response),
                replayed: true,
            }
            this.storeMutationIdempotency(
                'events.publish',
                idempotencyKey,
                bodyHash,
                replayedResponse
            )
            this.sendJson(response, 200, replayedResponse)
            return
        }
        this.eventSequence += 1
        const sequence = String(this.eventSequence)
        const publishedAt = input.occurredAt ?? FIXED_GENERATED_AT
        const responseBody = {
            eventId: input.eventId,
            type: input.type,
            category: input.category,
            accepted: true,
            replayed: false,
            publishedAt,
        }
        const lifecycle = {
            eventId: input.eventId,
            sequence,
            type: input.type,
            category: input.category,
            source: 'publish',
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            payload: input.payload,
            publishedAt,
        }
        this.eventsById.set(input.eventId, {
            fingerprint,
            response: responseBody,
            lifecycle,
        })
        this.lifecycleEvents.push(lifecycle)
        this.storeMutationIdempotency(
            'events.publish',
            idempotencyKey,
            bodyHash,
            responseBody
        )
        this.sendJson(response, 200, responseBody)
    }

    private handleEventsLifecycle(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'events.read',
                'events'
            )
        )
            return
        const rawAfterQuery = url.searchParams.has('after')
            ? (url.searchParams.get('after') ?? '')
            : undefined
        if (
            rawAfterQuery !== undefined &&
            (rawAfterQuery.length === 0 || rawAfterQuery.length > 512)
        ) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid lifecycle stream cursor',
                'invalid_cursor'
            )
            return
        }
        const parsedQuery = runtimeLifecycleStreamQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid lifecycle stream query',
                'invalid_query'
            )
            return
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'cursor-expired'
        ) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Lifecycle event cursor is beyond retention',
                reason: 'cursor_expired',
                retryable: false,
            })
            return
        }
        const afterQuery = url.searchParams.has('after')
            ? (url.searchParams.get('after') ?? '')
            : undefined
        const rawCursor =
            afterQuery ?? headerValue(request.headers, 'last-event-id')
        const cursor =
            rawCursor === undefined
                ? undefined
                : decodeRuntimeEventCursor(rawCursor)
        if (rawCursor !== undefined && cursor === null) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid lifecycle stream cursor',
                'invalid_cursor'
            )
            return
        }
        if (cursor !== undefined && cursor !== null) {
            const numericSequence = /^[0-9]+$/.test(cursor.sequence)
                ? Number.parseInt(cursor.sequence, 10)
                : Number.NaN
            if (
                cursor.publishedAtMs < Date.parse(FIXED_RETENTION_FROM) ||
                numericSequence === 0
            ) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message: 'Lifecycle event cursor is beyond retention',
                    reason: 'cursor_expired',
                    retryable: false,
                })
                return
            }
        }
        let events = [...this.lifecycleEvents]
        if (cursor !== undefined && cursor !== null) {
            events = events.filter((event) => {
                const publishedAtMs = Date.parse(String(event.publishedAt))
                return (
                    compareRuntimeEventCursors(
                        {
                            sequence: String(event.sequence),
                            publishedAtMs,
                        },
                        cursor
                    ) > 0
                )
            })
        }
        if (parsedQuery.data.category !== undefined) {
            events = events.filter(
                (event) => event.category === parsedQuery.data.category
            )
        }
        if (parsedQuery.data.tail === 0) events = []
        else events = events.slice(-parsedQuery.data.tail)
        startSse(response)
        for (const event of events) {
            const id = encodeRuntimeEventCursor({
                sequence: String(event.sequence),
                publishedAt: String(event.publishedAt),
            })
            writeSseFrame(response, {
                event: 'message',
                id,
                data: event,
            })
        }
        writeSseClose(response, 'end')
    }

    private async readBody(request: IncomingMessage): Promise<BodyReadResult> {
        const declared = headerValue(request.headers, 'content-length')
        if (declared !== undefined) {
            const parsed = Number.parseInt(declared, 10)
            if (Number.isSafeInteger(parsed) && parsed > this.bodyLimitBytes) {
                return { ok: false, kind: 'too_large' }
            }
        }
        return new Promise<BodyReadResult>((resolve) => {
            const chunks: Buffer[] = []
            let total = 0
            let settled = false
            const finish = (result: BodyReadResult): void => {
                if (settled) return
                settled = true
                resolve(result)
            }
            request.on('data', (chunk: Buffer | string) => {
                if (settled) return
                const buffer = Buffer.isBuffer(chunk)
                    ? chunk
                    : Buffer.from(chunk)
                total += buffer.byteLength
                if (total > this.bodyLimitBytes) {
                    finish({ ok: false, kind: 'too_large' })
                    return
                }
                chunks.push(buffer)
            })
            request.on('end', () => {
                finish({ ok: true, body: Buffer.concat(chunks) })
            })
            request.on('error', () => {
                finish({ ok: false, kind: 'aborted' })
            })
            request.on('aborted', () => {
                finish({ ok: false, kind: 'aborted' })
            })
        })
    }

    private async sendBodyReadFailure(
        requestId: string,
        response: ServerResponse,
        result: Extract<BodyReadResult, { ok: false }>
    ): Promise<void> {
        await Promise.resolve()
        if (result.kind === 'too_large') {
            this.sendError(response, requestId, {
                status: 413,
                code: 'RESOURCE_EXHAUSTED',
                message: `The request body must be at most ${String(this.bodyLimitBytes)} bytes`,
                reason: 'body_too_large',
                retryable: false,
                headers: { connection: 'close' },
            })
            response.shouldKeepAlive = false
            return
        }
        if (!response.headersSent) {
            this.sendError(response, requestId, {
                status: 408,
                code: 'ABORTED',
                message: 'The request was aborted',
                reason: 'request_aborted',
                retryable: false,
            })
        } else if (!response.writableEnded) {
            response.end()
        }
    }

    private sendInvalid(
        response: ServerResponse,
        requestId: string,
        message: string,
        reason: string
    ): void {
        this.sendError(response, requestId, {
            status: 400,
            code: 'INVALID_ARGUMENT',
            message,
            reason,
        })
    }

    private sendPayloadTooLarge(
        response: ServerResponse,
        requestId: string,
        message: string
    ): void {
        this.sendError(response, requestId, {
            status: 413,
            code: 'RESOURCE_EXHAUSTED',
            message,
            reason: 'payload_too_large',
            retryable: false,
        })
    }

    private async handleLogsEmit(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'logs.write'))
            return
        if (!this.requireFeature(response, requestId, 'logs')) return
        const result = await this.readBody(request)
        if (!result.ok) {
            await this.sendBodyReadFailure(requestId, response, result)
            return
        }
        let parsedBody: unknown
        try {
            parsedBody = JSON.parse(result.body.toString('utf8')) as unknown
        } catch {
            this.sendInvalid(
                response,
                requestId,
                'Request body must be valid JSON',
                'invalid_json'
            )
            return
        }
        const parsed = runtimeLogEmitInputSchema.safeParse(parsedBody)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid log emit request',
                'invalid_emit_input'
            )
            return
        }
        const input = parsed.data
        let totalBytes = 0
        for (const line of input.lines) {
            if (
                Buffer.byteLength(line.message, 'utf8') >
                RUNTIME_LOG_MESSAGE_MAX_BYTES
            ) {
                this.sendPayloadTooLarge(
                    response,
                    requestId,
                    `Log message must be at most ${String(RUNTIME_LOG_MESSAGE_MAX_BYTES)} bytes`
                )
                return
            }
            if (
                line.fields !== undefined &&
                Buffer.byteLength(JSON.stringify(line.fields), 'utf8') >
                    RUNTIME_LOG_FIELDS_MAX_BYTES
            ) {
                this.sendPayloadTooLarge(
                    response,
                    requestId,
                    `Log fields must be at most ${String(RUNTIME_LOG_FIELDS_MAX_BYTES)} bytes`
                )
                return
            }
            totalBytes += Buffer.byteLength(JSON.stringify(line), 'utf8')
        }
        if (totalBytes > RUNTIME_LOG_EMIT_MAX_BYTES) {
            this.sendPayloadTooLarge(
                response,
                requestId,
                `Log batch must be at most ${String(RUNTIME_LOG_EMIT_MAX_BYTES)} bytes`
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody)
        if (idempotencyKey !== undefined && idempotencyKey !== '') {
            const existing = this.logsEmitIdempotency.get(idempotencyKey)
            if (existing !== undefined) {
                if (existing.hash !== bodyHash) {
                    this.sendError(response, requestId, {
                        status: 409,
                        code: 'CONFLICT',
                        message:
                            'Idempotency-Key was already used with a different request body',
                        reason: 'idempotency_conflict',
                        retryable: false,
                    })
                    return
                }
                this.sendJson(response, 200, existing.response)
                return
            }
        }
        const receivedAt = FIXED_GENERATED_AT
        const emitted: LogHistoryLine[] = []
        for (const line of input.lines) {
            this.emittedCounter += 1
            emitted.push({
                id: `emitted_${String(this.emittedCounter)}`,
                at: line.at ?? receivedAt,
                receivedAt,
                level: line.level,
                stream: line.stream,
                message: line.message,
                fields: line.fields ?? {},
                traceparent: input.traceparent ?? null,
                traceId: line.traceId ?? null,
                spanId: line.spanId ?? null,
                containerId: '',
                containerName: '',
                source: 'emit',
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                environment: principal.environment,
            })
        }
        this.emittedLogs.push(...emitted)
        const responseBody = {
            accepted: emitted.length,
            duplicates: 0,
            firstId: emitted[0]?.id ?? null,
            lastId: emitted[emitted.length - 1]?.id ?? null,
            receivedAt,
        }
        if (idempotencyKey !== undefined && idempotencyKey !== '') {
            this.logsEmitIdempotency.set(idempotencyKey, {
                hash: bodyHash,
                response: responseBody,
            })
            while (this.logsEmitIdempotency.size > 128) {
                const oldest = this.logsEmitIdempotency.keys().next().value
                if (oldest === undefined) break
                this.logsEmitIdempotency.delete(oldest)
            }
        }
        this.sendJson(response, 200, responseBody)
    }

    private handleLogsHistory(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const limitRaw = url.searchParams.get('limit')
        let limit = 100
        if (limitRaw !== null) {
            const parsed = parseNonNegativeInt(limitRaw)
            if (parsed === undefined || parsed < 1 || parsed > 500) {
                this.sendInvalid(
                    response,
                    requestId,
                    'limit must be an integer between 1 and 500',
                    'invalid_limit'
                )
                return
            }
            limit = parsed
        }
        const totalLines = HISTORY_LINES.length + this.emittedLogs.length
        const cursorRaw = url.searchParams.get('cursor')
        let offset = 0
        if (cursorRaw !== null) {
            const match = /^hist_([0-9]+)$/.exec(cursorRaw)
            if (match === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid log history cursor',
                    'invalid_cursor'
                )
                return
            }
            const cursor = Number.parseInt(match[1] ?? '', 10)
            if (cursor < 1 || cursor - 1 > totalLines) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message: 'Log history cursor is beyond retention',
                    reason: 'cursor_expired',
                    retryable: false,
                    details: { retainedAfter: 'hist_1' },
                })
                return
            }
            offset = cursor - 1
        }
        const level = url.searchParams.get('level')
        if (
            level !== null &&
            !(ENABLED_LOG_LEVELS as readonly string[]).includes(level)
        ) {
            this.sendInvalid(
                response,
                requestId,
                'level must be debug, info, warn or error',
                'invalid_level'
            )
            return
        }
        const stream = url.searchParams.get('stream')
        if (
            stream !== null &&
            !(ENABLED_LOG_STREAMS as readonly string[]).includes(stream)
        ) {
            this.sendInvalid(
                response,
                requestId,
                'stream must be stdout or stderr',
                'invalid_stream'
            )
            return
        }
        const sinceRaw = url.searchParams.get('since')
        let since: number | undefined
        if (sinceRaw !== null) {
            const parsed = Date.parse(sinceRaw)
            if (Number.isNaN(parsed)) {
                this.sendInvalid(
                    response,
                    requestId,
                    'since must be an ISO datetime',
                    'invalid_since'
                )
                return
            }
            since = parsed
        }
        const untilRaw = url.searchParams.get('until')
        let until: number | undefined
        if (untilRaw !== null) {
            const parsed = Date.parse(untilRaw)
            if (Number.isNaN(parsed)) {
                this.sendInvalid(
                    response,
                    requestId,
                    'until must be an ISO datetime',
                    'invalid_until'
                )
                return
            }
            until = parsed
        }
        const text = url.searchParams.get('text')
        const fieldsRaw = url.searchParams.get('fields')
        let fieldsFilter: Record<string, unknown> | undefined
        if (fieldsRaw !== null) {
            fieldsFilter = parseJsonObject(fieldsRaw)
            if (fieldsFilter === undefined) {
                this.sendInvalid(
                    response,
                    requestId,
                    'fields must be a JSON object',
                    'invalid_fields'
                )
                return
            }
        }
        let lines: LogHistoryLine[] = [...HISTORY_LINES, ...this.emittedLogs]
        if (level !== null) lines = lines.filter((line) => line.level === level)
        if (stream !== null)
            lines = lines.filter((line) => line.stream === stream)
        if (since !== undefined)
            lines = lines.filter((line) => Date.parse(line.at) >= since)
        if (until !== undefined)
            lines = lines.filter((line) => Date.parse(line.at) <= until)
        if (text !== null)
            lines = lines.filter((line) => line.message.includes(text))
        if (fieldsFilter !== undefined) {
            const entries = Object.entries(fieldsFilter)
            lines = lines.filter((line) =>
                entries.every(
                    ([key, value]) =>
                        Object.prototype.hasOwnProperty.call(
                            line.fields,
                            key
                        ) && jsonValuesEqual(line.fields[key], value)
                )
            )
        }
        const page = lines.slice(offset, offset + limit)
        const nextOffset = offset + page.length
        const truncated = nextOffset < lines.length
        this.sendJson(response, 200, {
            lines: page,
            nextCursor: truncated ? `hist_${String(nextOffset + 1)}` : null,
            truncated,
            retentionFrom: FIXED_RETENTION_FROM,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleLogsHistoryStream(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        await Promise.resolve()
        const level = url.searchParams.get('level')
        if (
            level !== null &&
            !(ENABLED_LOG_LEVELS as readonly string[]).includes(level)
        ) {
            this.sendInvalid(
                response,
                requestId,
                'level must be debug, info, warn or error',
                'invalid_level'
            )
            return
        }
        const stream = url.searchParams.get('stream')
        if (
            stream !== null &&
            !(ENABLED_LOG_STREAMS as readonly string[]).includes(stream)
        ) {
            this.sendInvalid(
                response,
                requestId,
                'stream must be stdout or stderr',
                'invalid_stream'
            )
            return
        }
        const tailRaw = url.searchParams.get('tail')
        let tail = 100
        if (tailRaw !== null) {
            const parsed = parseNonNegativeInt(tailRaw)
            if (parsed === undefined || parsed > 500) {
                this.sendInvalid(
                    response,
                    requestId,
                    'tail must be an integer between 0 and 500',
                    'invalid_tail'
                )
                return
            }
            tail = parsed
        }
        const text = url.searchParams.get('text')
        const fieldsRaw = url.searchParams.get('fields')
        let fieldsFilter: Record<string, unknown> | undefined
        if (fieldsRaw !== null) {
            fieldsFilter = parseJsonObject(fieldsRaw)
            if (fieldsFilter === undefined) {
                this.sendInvalid(
                    response,
                    requestId,
                    'fields must be a JSON object',
                    'invalid_fields'
                )
                return
            }
        }
        const afterQuery = url.searchParams.has('after')
            ? (url.searchParams.get('after') ?? '')
            : undefined
        const rawCursor =
            afterQuery ?? headerValue(request.headers, 'last-event-id')
        let afterIndex: number | undefined
        let includeLive = false
        if (rawCursor !== undefined) {
            if (rawCursor.length === 0 || rawCursor.length > 512) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid log history cursor',
                    'invalid_cursor'
                )
                return
            }
            const match = /^hist_([0-9]+)$/.exec(rawCursor)
            if (match !== null) {
                const cursor = Number.parseInt(match[1] ?? '', 10)
                if (cursor < 1 || cursor > HISTORY_LINES.length) {
                    this.sendError(response, requestId, {
                        status: 412,
                        code: 'FAILED_PRECONDITION',
                        message: 'Log history cursor is beyond retention',
                        reason: 'cursor_expired',
                        retryable: false,
                        details: {
                            retainedAfter: `hist_${String(HISTORY_LINES.length)}`,
                        },
                    })
                    return
                }
                afterIndex = cursor
                includeLive = cursor >= HISTORY_LINES.length
            } else if (this.emittedLogs.some((line) => line.id === rawCursor)) {
                includeLive = true
            } else {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid log history cursor',
                    'invalid_cursor'
                )
                return
            }
        }
        const matchesFilters = (line: LogHistoryLine): boolean => {
            if (level !== null && line.level !== level) return false
            if (stream !== null && line.stream !== stream) return false
            if (text !== null && !line.message.includes(text)) return false
            if (fieldsFilter !== undefined) {
                const entries = Object.entries(fieldsFilter)
                if (
                    !entries.every(
                        ([key, value]) =>
                            Object.prototype.hasOwnProperty.call(
                                line.fields,
                                key
                            ) && jsonValuesEqual(line.fields[key], value)
                    )
                ) {
                    return false
                }
            }
            return true
        }
        let lines: LogHistoryLine[] = HISTORY_LINES.filter(
            (_, index) => afterIndex === undefined || index + 1 > afterIndex
        ).filter(matchesFilters)
        if (tail === 0) {
            lines = []
            includeLive = false
        } else {
            lines = lines.slice(-tail)
        }
        startSse(response)
        for (const line of lines) {
            writeSseFrame(response, {
                event: 'message',
                id: line.id,
                data: line,
            })
        }
        if (includeLive && matchesFilters(LIVE_LINE)) {
            writeSseFrame(response, {
                event: 'message',
                id: LIVE_LINE.id,
                data: LIVE_LINE,
            })
        }
        writeSseClose(response, 'end')
    }

    private handleMetricsSeries(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        const metricRaw = url.searchParams.get('metric')
        const metric = metricRaw?.trim() ?? ''
        if (metric.length < 1 || metric.length > 128) {
            this.sendInvalid(
                response,
                requestId,
                'metric must be between 1 and 128 characters',
                'invalid_metric'
            )
            return
        }
        const range = url.searchParams.get('range') ?? '1h'
        if (!(METRIC_RANGES as readonly string[]).includes(range)) {
            this.sendInvalid(
                response,
                requestId,
                'range must be 1h, 6h, 24h, 7d or 30d',
                'invalid_range'
            )
            return
        }
        const stepRaw = url.searchParams.get('stepSeconds')
        let stepSeconds = 60
        if (stepRaw !== null) {
            const parsed = parseNonNegativeInt(stepRaw)
            if (parsed === undefined || parsed < 10 || parsed > 86_400) {
                this.sendInvalid(
                    response,
                    requestId,
                    'stepSeconds must be an integer between 10 and 86400',
                    'invalid_step'
                )
                return
            }
            stepSeconds = parsed
        }
        const fromRaw = url.searchParams.get('from')
        const toRaw = url.searchParams.get('to')
        const fromDate =
            fromRaw === null
                ? new Date('2026-01-01T00:00:00.000Z')
                : new Date(fromRaw)
        if (Number.isNaN(fromDate.getTime())) {
            this.sendInvalid(
                response,
                requestId,
                'from must be an ISO datetime',
                'invalid_from'
            )
            return
        }
        const toDate =
            toRaw === null
                ? new Date('2026-01-01T00:10:00.000Z')
                : new Date(toRaw)
        if (Number.isNaN(toDate.getTime())) {
            this.sendInvalid(
                response,
                requestId,
                'to must be an ISO datetime',
                'invalid_to'
            )
            return
        }
        const labelsRaw = url.searchParams.get('labels')
        let labels: Record<string, unknown> | undefined
        if (labelsRaw !== null) {
            labels = parseJsonObject(labelsRaw)
            if (labels === undefined) {
                this.sendInvalid(
                    response,
                    requestId,
                    'labels must be a JSON object',
                    'invalid_labels'
                )
                return
            }
        }
        if (metric !== 'container.cpu' && metric !== 'container.memory') {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown metric: ${metric}`,
                reason: 'unknown_metric',
            })
            return
        }
        const base = {
            metric,
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            from: fromDate.toISOString(),
            to: toDate.toISOString(),
            stepSeconds,
            aggregation: 'avg' as const,
            retentionFrom: FIXED_RETENTION_FROM,
            generatedAt: FIXED_GENERATED_AT,
        }
        if (labels?.empty === '1') {
            this.sendJson(response, 200, {
                ...base,
                source: 'none',
                coverage: 'none',
                sampleCount: 0,
                points: [],
            })
            return
        }
        const points =
            metric === 'container.cpu'
                ? [
                      {
                          at: '2026-01-01T00:00:00.000Z',
                          min: 0.1,
                          max: 0.3,
                          avg: 0.2,
                          sum: 0.6,
                          samples: 3,
                      },
                      {
                          at: '2026-01-01T00:05:00.000Z',
                          min: 0.2,
                          max: 0.4,
                          avg: 0.3,
                          sum: 0.9,
                          samples: 3,
                      },
                  ]
                : [
                      {
                          at: '2026-01-01T00:00:00.000Z',
                          min: 104_857_600,
                          max: 209_715_200,
                          avg: 157_286_400,
                          sum: 471_859_200,
                          samples: 3,
                      },
                      {
                          at: '2026-01-01T00:05:00.000Z',
                          min: 125_829_120,
                          max: 230_686_720,
                          avg: 178_257_920,
                          sum: 534_773_760,
                          samples: 3,
                      },
                  ]
        this.sendJson(response, 200, {
            ...base,
            source: 'raw',
            coverage: 'full',
            sampleCount: points.reduce((sum, point) => sum + point.samples, 0),
            points,
        })
    }

    private handleUsageGet(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const range = url.searchParams.get('range') ?? '24h'
        if (!(USAGE_RANGES as readonly string[]).includes(range)) {
            this.sendInvalid(
                response,
                requestId,
                'range must be 1h, 24h, 7d or 30d',
                'invalid_range'
            )
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        if (testCase === 'quota-policy-unavailable') {
            this.sendError(response, requestId, {
                status: 503,
                code: 'UNAVAILABLE',
                message: 'Runtime quota policy is unavailable',
                reason: 'quota_policy_unavailable',
                retryable: true,
            })
            return
        }
        const baseQuota =
            testCase === 'runtime-policy'
                ? CONFORMANCE_RUNTIME_POLICY_QUOTA
                : RUNTIME_USAGE_QUOTA_DEFAULTS
        const usedRequests = 5
        const usedMutations = 1
        if (testCase === 'no-samples') {
            this.sendJson(response, 200, {
                range,
                bucketSeconds: 60,
                series: [],
                totals: null,
                sampleCount: 0,
                generatedAt: FIXED_GENERATED_AT,
                quota: {
                    ...baseQuota,
                    used: { requests: null, mutations: null },
                    remaining: { requests: null, mutations: null },
                },
            })
            return
        }
        this.sendJson(response, 200, {
            range,
            bucketSeconds: 60,
            series: [
                {
                    bucketStart: '2026-01-01T00:00:00.000Z',
                    requests: 3,
                    mutations: 1,
                    streamOpens: 1,
                    rateLimitRefusals: 0,
                    bytesIn: 100,
                    bytesOut: 200,
                    sampleCount: 1,
                },
                {
                    bucketStart: '2026-01-01T00:01:00.000Z',
                    requests: 2,
                    mutations: 0,
                    streamOpens: 0,
                    rateLimitRefusals: 1,
                    bytesIn: 50,
                    bytesOut: 75,
                    sampleCount: 1,
                },
            ],
            totals: {
                requests: 5,
                mutations: 1,
                streamOpens: 1,
                rateLimitRefusals: 1,
                bytesIn: 150,
                bytesOut: 275,
                sampleCount: 2,
            },
            sampleCount: 2,
            generatedAt: FIXED_GENERATED_AT,
            quota: {
                ...baseQuota,
                used: { requests: usedRequests, mutations: usedMutations },
                remaining: {
                    requests: baseQuota.requestMax - usedRequests,
                    mutations: baseQuota.mutationMax - usedMutations,
                },
            },
        })
    }

    private handleHealthGet(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        const limitRaw = url.searchParams.get('limit')
        let limit = 50
        if (limitRaw !== null) {
            const parsed = parseNonNegativeInt(limitRaw)
            if (parsed === undefined || parsed < 1 || parsed > 200) {
                this.sendInvalid(
                    response,
                    requestId,
                    'limit must be an integer between 1 and 200',
                    'invalid_limit'
                )
                return
            }
            limit = parsed
        }
        const cursorRaw = url.searchParams.get('cursor')
        let offset = 0
        if (cursorRaw !== null) {
            const match = /^hrec_([0-9]+)$/.exec(cursorRaw)
            if (match === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid health history cursor',
                    'invalid_cursor'
                )
                return
            }
            const cursor = Number.parseInt(match[1] ?? '', 10)
            if (cursor < 1) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message: 'Health history cursor is beyond retention',
                    reason: 'cursor_expired',
                    retryable: false,
                    details: { retainedAfter: 'hrec_1' },
                })
                return
            }
            offset = cursor - 1
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') === 'no-health'
        ) {
            this.sendJson(response, 200, {
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                environment: principal.environment,
                state: 'unknown',
                source: 'none',
                latestReport: null,
                latestProbe: {
                    status: 'unknown',
                    checkedAt: null,
                    source: 'none',
                },
                reports: [],
                nextCursor: null,
                truncated: false,
                generatedAt: FIXED_GENERATED_AT,
            })
            return
        }
        const allReports: Record<string, unknown>[] = [
            healthSeedReport(principal),
            ...this.healthReports,
        ]
        if (offset > allReports.length) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Health history cursor is beyond retention',
                reason: 'cursor_expired',
                retryable: false,
                details: { retainedAfter: 'hrec_1' },
            })
            return
        }
        const page = allReports.slice(offset, offset + limit)
        const nextOffset = offset + page.length
        const truncated = nextOffset < allReports.length
        const latestReport = allReports[allReports.length - 1] ?? null
        const readiness = latestReport?.readiness
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            state: typeof readiness === 'string' ? readiness : 'unknown',
            source: latestReport === null ? 'none' : 'report',
            latestReport: latestReport ?? null,
            latestProbe: {
                status: 'healthy',
                checkedAt: '2026-01-01T00:00:00.000Z',
                source: 'probe',
            },
            reports: page,
            nextCursor: truncated ? `hrec_${String(nextOffset + 1)}` : null,
            truncated,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleHealthReport(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'health.report'))
            return
        if (!this.requireFeature(response, requestId, 'health')) return
        const result = await this.readBody(request)
        if (!result.ok) {
            await this.sendBodyReadFailure(requestId, response, result)
            return
        }
        let parsedBody: unknown
        try {
            parsedBody = JSON.parse(result.body.toString('utf8')) as unknown
        } catch {
            this.sendInvalid(
                response,
                requestId,
                'Request body must be valid JSON',
                'invalid_json'
            )
            return
        }
        const parsed = runtimeHealthReportInputSchema.safeParse(parsedBody)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid health report request',
                'invalid_report'
            )
            return
        }
        if (result.body.byteLength > RUNTIME_HEALTH_REPORT_MAX_BYTES) {
            this.sendPayloadTooLarge(
                response,
                requestId,
                `Health report must be at most ${String(RUNTIME_HEALTH_REPORT_MAX_BYTES)} bytes`
            )
            return
        }
        const body = parsed.data
        if (
            !(RUNTIME_HEALTH_SUPPORTED_RUNNERS as readonly string[]).includes(
                body.runner
            )
        ) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: `Unsupported health report runner: ${body.runner}`,
                reason: 'unsupported_runner',
                retryable: false,
            })
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody)
        if (idempotencyKey !== undefined && idempotencyKey !== '') {
            const existing = this.healthReportIdempotency.get(idempotencyKey)
            if (existing !== undefined) {
                if (existing.hash !== bodyHash) {
                    this.sendError(response, requestId, {
                        status: 409,
                        code: 'CONFLICT',
                        message:
                            'Idempotency-Key was already used with a different request body',
                        reason: 'idempotency_conflict',
                        retryable: false,
                    })
                    return
                }
                this.sendJson(response, 200, existing.response)
                return
            }
        }
        const components = body.components
        const dependencies = components.flatMap(
            (component) => component.dependencies ?? []
        )
        const liveness = components.every(
            (component) => component.liveness === 'alive'
        )
            ? 'alive'
            : components.some((component) => component.liveness === 'dead')
              ? 'dead'
              : 'unknown'
        const readiness =
            components.some(
                (component) => component.readiness === 'not_ready'
            ) || dependencies.some((dep) => dep.status === 'unhealthy')
                ? 'not_ready'
                : components.some(
                        (component) =>
                            component.readiness === 'degraded' ||
                            component.readiness === 'unknown'
                    ) || dependencies.some((dep) => dep.status === 'unknown')
                  ? 'degraded'
                  : 'ready'
        const dependencyMap = new Map<string, (typeof dependencies)[number]>()
        for (const dependency of dependencies) {
            dependencyMap.set(dependency.name, dependency)
        }
        const priorReports = this.healthReports.filter(
            (report) =>
                report.serviceId === principal.serviceId &&
                report.deploymentId === principal.deploymentId &&
                report.environment === principal.environment
        )
        const previous =
            priorReports.length === 0
                ? 'ready'
                : (priorReports[priorReports.length - 1]?.readiness ?? 'ready')
        const transition = previous === readiness ? 'unchanged' : 'changed'
        this.healthCounter += 1
        const report = {
            id: `hrec_${String(this.healthCounter)}`,
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            environmentId: principal.environmentId ?? null,
            runner: body.runner,
            liveness,
            readiness,
            transition,
            previousReadiness: previous,
            components,
            dependencies: [...dependencyMap.values()],
            details: body.details ?? null,
            reportedAt: body.reportedAt ?? FIXED_GENERATED_AT,
            receivedAt: FIXED_GENERATED_AT,
        }
        this.healthReports.push(report)
        if (idempotencyKey !== undefined && idempotencyKey !== '') {
            this.healthReportIdempotency.set(idempotencyKey, {
                hash: bodyHash,
                response: report,
            })
            while (this.healthReportIdempotency.size > 128) {
                const oldest = this.healthReportIdempotency.keys().next().value
                if (oldest === undefined) break
                this.healthReportIdempotency.delete(oldest)
            }
        }
        this.sendJson(response, 200, report)
    }

    private async handleConformance(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        method: string,
        url: URL
    ): Promise<void> {
        const path = url.pathname
        if (path === '/api/v1/conformance/unary' && method === 'GET') {
            this.sendJson(response, 200, {
                ok: true,
                protocolVersion: RUNTIME_PROTOCOL_VERSION,
                message: 'conformance',
            })
            return
        }
        if (path === '/api/v1/conformance/empty-body' && method === 'GET') {
            response.writeHead(200, { 'content-length': '0' })
            response.end()
            return
        }
        if (path === '/api/v1/conformance/no-content' && method === 'GET') {
            response.writeHead(204)
            response.end()
            return
        }
        if (
            path === '/api/v1/conformance/socket/close-early' &&
            method === 'GET'
        ) {
            // Deliberately close without a response so clients exercise EPIPE /
            // peer-closed mapping; never reaches sendError.
            request.socket.destroy()
            return
        }
        if (path === '/api/v1/conformance/length' && method === 'POST') {
            const result = await this.readBody(request)
            if (!result.ok) {
                await this.sendBodyReadFailure(requestId, response, result)
                return
            }
            this.sendJson(response, 200, { bytes: result.body.byteLength })
            return
        }
        if (path === '/api/v1/conformance/echo' && method === 'POST') {
            const result = await this.readBody(request)
            if (!result.ok) {
                await this.sendBodyReadFailure(requestId, response, result)
                return
            }
            const contentType =
                headerValue(request.headers, 'content-type') ?? ''
            if (!contentType.toLowerCase().includes('application/json')) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Content-Type application/json is required',
                    reason: 'invalid_content_type',
                })
                return
            }
            let parsed: unknown
            try {
                parsed = JSON.parse(result.body.toString('utf8')) as unknown
            } catch {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Request body must be valid JSON',
                    reason: 'invalid_json',
                })
                return
            }
            this.sendJson(response, 200, { echo: parsed })
            return
        }
        if (path === '/api/v1/conformance/items' && method === 'GET') {
            this.handlePagination(response, requestId, url)
            return
        }
        if (path === '/api/v1/conformance/idempotent' && method === 'POST') {
            await this.handleIdempotent(request, response, requestId)
            return
        }
        if (path === '/api/v1/conformance/rate-limit' && method === 'GET') {
            this.sendError(response, requestId, {
                status: 429,
                code: 'RESOURCE_EXHAUSTED',
                message: 'Rate limit exceeded',
                reason: 'rate_limited',
                retryable: true,
                retryAfterMs: 1500,
                headers: { 'retry-after': '2' },
            })
            return
        }
        if (path === '/api/v1/conformance/slow' && method === 'GET') {
            await this.handleSlow(request, response, requestId, url)
            return
        }
        if (
            path.startsWith('/api/v1/conformance/errors/') &&
            method === 'GET'
        ) {
            const code = path.slice('/api/v1/conformance/errors/'.length)
            if (!(code in RUNTIME_ERROR_TAXONOMY)) {
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: 'Unknown conformance error code',
                })
                return
            }
            const taxonomy = RUNTIME_ERROR_TAXONOMY[code as RuntimeErrorCode]
            this.sendError(response, requestId, {
                status: taxonomy.status,
                code: code as RuntimeErrorCode,
                message: `Conformance ${code}`,
                retryable: taxonomy.retryable,
                ...(code === 'RESOURCE_EXHAUSTED'
                    ? { retryAfterMs: 1000 }
                    : {}),
            })
            return
        }
        if (path.startsWith('/api/v1/conformance/sse/') && method === 'GET') {
            await this.handleSseFixture(request, response, requestId, url)
            return
        }
        this.sendError(response, requestId, {
            status: 404,
            code: 'NOT_FOUND',
            message: 'Not found',
        })
    }

    private handlePagination(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const limitRaw = url.searchParams.get('limit')
        let limit = 2
        if (limitRaw !== null) {
            if (!/^[0-9]+$/.test(limitRaw)) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'limit must be an integer between 1 and 100',
                    reason: 'invalid_limit',
                })
                return
            }
            limit = Number.parseInt(limitRaw, 10)
            if (limit < 1 || limit > 100) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'limit must be an integer between 1 and 100',
                    reason: 'invalid_limit',
                })
                return
            }
        }
        const cursorRaw = url.searchParams.get('cursor')
        let offset = 0
        if (cursorRaw !== null) {
            const match = /^cpage_([0-9]+)$/.exec(cursorRaw)
            if (match === null) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid pagination cursor',
                    reason: 'invalid_cursor',
                })
                return
            }
            offset = Number.parseInt(match[1] ?? '', 10)
            if (offset > PAGE_ITEMS.length) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid pagination cursor',
                    reason: 'invalid_cursor',
                })
                return
            }
        }
        const items = PAGE_ITEMS.slice(offset, offset + limit)
        const nextOffset = offset + limit
        const nextCursor =
            nextOffset < PAGE_ITEMS.length
                ? `cpage_${String(nextOffset)}`
                : null
        this.sendJson(response, 200, { items, nextCursor })
    }

    private async handleIdempotent(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const key = headerValue(request.headers, 'idempotency-key')?.trim()
        if (key === undefined || key === '') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Idempotency-Key header is required',
                reason: 'idempotency_key_required',
            })
            return
        }
        const result = await this.readBody(request)
        if (!result.ok) {
            await this.sendBodyReadFailure(requestId, response, result)
            return
        }
        let parsed: unknown
        try {
            parsed = JSON.parse(result.body.toString('utf8')) as unknown
        } catch {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Request body must be valid JSON',
                reason: 'invalid_json',
            })
            return
        }
        const existing = this.idempotency.get(key)
        if (existing !== undefined) {
            if (!existing.body.equals(result.body)) {
                this.sendError(response, requestId, {
                    status: 409,
                    code: 'CONFLICT',
                    message:
                        'Idempotency-Key was already used with a different request body',
                    reason: 'idempotency_key_conflict',
                    retryable: false,
                })
                return
            }
            this.sendJson(response, 200, existing.response)
            return
        }
        const value =
            typeof parsed === 'object' && parsed !== null && 'value' in parsed
                ? ((parsed as { value?: unknown }).value ?? null)
                : null
        const original = { ok: true, value, idempotencyKey: key }
        this.idempotency.set(key, { body: result.body, response: original })
        while (this.idempotency.size > 128) {
            const oldest = this.idempotency.keys().next().value
            if (oldest === undefined) break
            this.idempotency.delete(oldest)
        }
        this.sendJson(response, 200, original)
    }

    private async handleSlow(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        const delayRaw = url.searchParams.get('delayMs') ?? '0'
        if (!/^[0-9]+$/.test(delayRaw)) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'delayMs must be a non-negative integer',
                reason: 'invalid_delay',
            })
            return
        }
        const delayMs = Number.parseInt(delayRaw, 10)
        if (delayMs > 60_000) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'delayMs must be at most 60000',
                reason: 'invalid_delay',
            })
            return
        }
        const timeoutHeader = headerValue(
            request.headers,
            'x-deployer-timeout-ms'
        )?.trim()
        let timeoutMs = this.maxTimeoutMs
        if (timeoutHeader !== undefined) {
            const parsed = /^\d+$/.test(timeoutHeader)
                ? Number(timeoutHeader)
                : Number.NaN
            if (!Number.isSafeInteger(parsed) || parsed < 1) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message:
                        'The x-deployer-timeout-ms header must be a positive integer',
                })
                return
            }
            timeoutMs = Math.min(parsed, this.maxTimeoutMs)
        }
        if (delayMs > timeoutMs) {
            await sleep(timeoutMs)
            if (!response.writableEnded) {
                this.sendError(response, requestId, {
                    status: 504,
                    code: 'DEADLINE_EXCEEDED',
                    message: 'The request deadline was exceeded',
                    reason: 'deadline_exceeded',
                    retryable: false,
                })
            }
            return
        }
        await sleep(delayMs)
        if (!response.writableEnded) {
            this.sendJson(response, 200, { ok: true, delayedMs: delayMs })
        }
    }

    private async handleSseFixture(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        const name = url.pathname.slice('/api/v1/conformance/sse/'.length)
        const lineFor = (index: number): (typeof LOG_LINES)[number] => {
            const line = LOG_LINES[index - 1]
            if (line === undefined) {
                throw new Error(`Missing fixture log line ${String(index)}`)
            }
            return line
        }
        switch (name) {
            case 'basic': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_2',
                    data: lineFor(2),
                })
                writeSseClose(response, 'end')
                return
            }
            case 'split-chunks': {
                startSse(response)
                const frameText = [
                    `event: message`,
                    `id: cur_1`,
                    `data: ${JSON.stringify(lineFor(1))}`,
                    '',
                    `event: close`,
                    `data: ${JSON.stringify({ reason: 'end' })}`,
                    '',
                    '',
                ].join('\n')
                const bytes = Buffer.from(frameText, 'utf8')
                const sizes = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233]
                let offset = 0
                let sizeIndex = 0
                while (offset < bytes.length) {
                    const size = sizes[sizeIndex % sizes.length] ?? 64
                    response.write(bytes.subarray(offset, offset + size))
                    offset += size
                    sizeIndex += 1
                    await sleep(1)
                }
                response.end()
                return
            }
            case 'crlf': {
                startSse(response)
                writeSseFrame(
                    response,
                    { event: 'message', id: 'cur_1', data: lineFor(1) },
                    '\r\n'
                )
                writeSseClose(response, 'end', '\r\n')
                return
            }
            case 'multiline-data': {
                startSse(response)
                const json = JSON.stringify(lineFor(1))
                const split = json.indexOf(',') + 1
                response.write(
                    [
                        'event: message',
                        'id: cur_1',
                        `data: ${json.slice(0, split)}`,
                        `data: ${json.slice(split)}`,
                        '',
                        '',
                    ].join('\n')
                )
                response.end()
                return
            }
            case 'comments': {
                startSse(response)
                writeSseComment(response, 'keepalive')
                writeSseComment(response, 'second')
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseClose(response, 'end')
                return
            }
            case 'retry': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                    retry: 1500,
                })
                response.end()
                return
            }
            case 'heartbeat': {
                startSse(response)
                writeSseComment(response, 'heartbeat')
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseComment(response, 'heartbeat')
                writeSseClose(response, 'end')
                return
            }
            case 'resume': {
                const afterQuery = url.searchParams.has('after')
                    ? (url.searchParams.get('after') ?? '')
                    : undefined
                const header = headerValue(request.headers, 'last-event-id')
                const rawCursor = afterQuery ?? header
                const cursor = parseCursor(rawCursor)
                if (cursor.kind === 'invalid') {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message: 'Invalid log stream cursor',
                        reason: 'invalid_cursor',
                    })
                    return
                }
                if (cursor.kind === 'expired') {
                    this.sendError(response, requestId, {
                        status: 412,
                        code: 'FAILED_PRECONDITION',
                        message: 'Log stream cursor is beyond retention',
                        reason: 'cursor_expired',
                        retryable: false,
                        details: { retainedAfter: 'cur_1' },
                    })
                    return
                }
                startSse(response)
                const index = cursor.kind === 'ok' ? cursor.index : 0
                for (const line of logLinesAfter(index)) {
                    writeSseFrame(response, {
                        event: 'message',
                        id: line.id,
                        data: line,
                    })
                }
                writeSseClose(response, 'end')
                return
            }
            case 'slow-consumer': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseClose(response, 'slow_consumer')
                return
            }
            case 'error': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'error',
                    data: {
                        code: 'UNAVAILABLE',
                        message: 'Temporary stream failure',
                        requestId,
                        reason: 'stream_unavailable',
                        retryable: true,
                    },
                })
                response.end()
                return
            }
            default:
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: 'Not found',
                })
                return
        }
    }

    private async handleLogsStream(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        await Promise.resolve()
        const level = url.searchParams.get('level')
        if (
            level !== null &&
            level !== 'info' &&
            level !== 'warn' &&
            level !== 'error'
        ) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'level must be info, warn or error',
                reason: 'invalid_level',
            })
            return
        }
        const stream = url.searchParams.get('stream')
        if (stream !== null && stream !== 'stdout' && stream !== 'stderr') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'stream must be stdout or stderr',
                reason: 'invalid_stream',
            })
            return
        }
        const tailRaw = url.searchParams.get('tail')
        let tail: number | undefined
        if (tailRaw !== null) {
            if (!/^[0-9]+$/.test(tailRaw)) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'tail must be a non-negative integer',
                    reason: 'invalid_tail',
                })
                return
            }
            tail = Number.parseInt(tailRaw, 10)
            if (tail > 5000) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'tail must be at most 5000',
                    reason: 'invalid_tail',
                })
                return
            }
        }
        const follow = url.searchParams.get('follow')
        if (follow !== null && follow !== 'true' && follow !== 'false') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'follow must be true or false',
                reason: 'invalid_follow',
            })
            return
        }

        const afterQuery = url.searchParams.has('after')
            ? (url.searchParams.get('after') ?? '')
            : undefined
        const rawCursor =
            afterQuery ?? headerValue(request.headers, 'last-event-id')
        const cursor = parseCursor(rawCursor)
        if (cursor.kind === 'invalid') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Invalid log stream cursor',
                reason: 'invalid_cursor',
            })
            return
        }
        if (cursor.kind === 'expired') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Log stream cursor is beyond retention',
                reason: 'cursor_expired',
                retryable: false,
                details: { retainedAfter: 'cur_1' },
            })
            return
        }

        let lines = logLinesAfter(
            cursor.kind === 'ok' ? cursor.index : undefined
        )
        if (level !== null) lines = lines.filter((line) => line.level === level)
        if (stream !== null)
            lines = lines.filter((line) => line.stream === stream)
        if (tail !== undefined) lines = lines.slice(-tail)

        startSse(response)
        // The reference fixture ends after replaying retained lines even when
        // follow=true; a production server would keep the stream open.
        for (const line of lines) {
            writeSseFrame(response, {
                event: 'message',
                id: line.id,
                data: line,
            })
        }
        writeSseClose(response, 'end')
    }

    private async handleGatewayTokenExchange(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'gateway.exchange',
                'gateway'
            )
        )
            return
        const parsedBody = await this.parseActionJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeGatewayTokenExchangeInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid gateway token exchange request',
                'invalid_gateway_exchange_input'
            )
            return
        }
        const input = parsed.data
        this.sendJson(response, 200, {
            sessionId: H04_GATEWAY_SESSION_ID,
            token: 'dgs_conformance_session_token',
            tokenType: 'Bearer',
            principalKind: 'workload',
            workloadId: principal.workloadId,
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            appInstanceId: null,
            appInstanceLabel: null,
            organizationId: principal.organizationId ?? null,
            nodeId: principal.node,
            audience: input.audience ?? 'runtime-gateway',
            scopes:
                input.scopes === undefined
                    ? [...principal.scopes]
                    : [...input.scopes],
            issuedAt: FIXED_GENERATED_AT,
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, input.ttlSeconds),
            jti: 'jti_conformance_session',
        })
    }

    private handleGatewaySession(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'gateway.read',
                'gateway'
            )
        )
            return
        const session = this.gatewaySessions.get(H04_GATEWAY_SESSION_ID)
        this.sendJson(response, 200, structuredClone(session))
    }

    private async handleGatewayRevoke(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'gateway.revoke',
                'gateway'
            )
        )
            return
        const parsedBody = await this.parseActionJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeGatewayRevokeInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid gateway revoke request',
                'invalid_gateway_revoke_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'gateway.revoke',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const input = parsed.data
        const sessions = [...this.gatewaySessions.values()]
        let targets = sessions
        if (input.sessionId !== undefined) {
            const found = this.gatewaySessions.get(input.sessionId)
            if (found === undefined) {
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: `Unknown gateway session: ${input.sessionId}`,
                    reason: 'session_not_found',
                })
                return
            }
            targets = [found]
        } else if (input.jti !== undefined) {
            targets = sessions.filter((session) => session.jti === input.jti)
            if (targets.length === 0) {
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: `Unknown gateway session jti: ${input.jti}`,
                    reason: 'session_not_found',
                })
                return
            }
        } else if (input.all !== true) {
            const current = this.gatewaySessions.get(H04_GATEWAY_SESSION_ID)
            targets = current === undefined ? [] : [current]
        }
        const sessionIds = targets.map((session) => String(session.sessionId))
        const result = {
            revoked: sessionIds.length,
            revokedAt: FIXED_GENERATED_AT,
            sessionIds,
        }
        this.storeMutationIdempotency(
            'gateway.revoke',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleNetworkUrlsList(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.read',
                'network'
            )
        )
            return
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            organizationId:
                principal.organizationId ??
                '00000000-0000-4000-8000-000000000001',
            urls: [
                {
                    id: 'url_conformance_route',
                    scheme: 'https',
                    host: 'api.example.com',
                    path: '/',
                    url: 'https://api.example.com/',
                    targetPort: 8080,
                    visibility: 'public',
                    lane: 'public',
                    source: 'ingress_route',
                    status: 'active',
                    verification: {
                        status: 'verified',
                        method: 'dns_txt',
                        checkedAt: FIXED_GENERATED_AT,
                        verifiedAt: FIXED_GENERATED_AT,
                        reason: null,
                    },
                    ownership: {
                        routeId: 'route_conformance_1',
                        projectDomainId: null,
                        mappingId: null,
                        hostnameRequestId: null,
                    },
                    tls: {
                        enabled: true,
                        status: 'valid',
                        provider: 'letsencrypt',
                        issuer: 'CN=Deployer Conformance CA',
                        sans: ['api.example.com'],
                        notBefore: '2026-01-01T00:00:00.000Z',
                        notAfter: '2026-12-31T00:00:00.000Z',
                        lastCheckedAt: FIXED_GENERATED_AT,
                        source: 'assignment',
                        reason: null,
                    },
                },
                {
                    id: 'url_conformance_domain',
                    scheme: 'https',
                    host: 'www.example.com',
                    path: '/app',
                    url: 'https://www.example.com/app',
                    targetPort: 8080,
                    visibility: 'public',
                    lane: 'public',
                    source: 'service_domain_mapping',
                    status: 'active',
                    verification: {
                        status: 'verified',
                        method: 'txt_record',
                        checkedAt: FIXED_GENERATED_AT,
                        verifiedAt: FIXED_GENERATED_AT,
                        reason: null,
                    },
                    ownership: {
                        routeId: null,
                        projectDomainId: 'pd_conformance_1',
                        mappingId: 'map_conformance_1',
                        hostnameRequestId: null,
                    },
                    tls: {
                        enabled: true,
                        status: 'expiring',
                        provider: 'acme',
                        issuer: 'CN=Deployer Conformance CA',
                        sans: ['www.example.com'],
                        notBefore: '2025-12-01T00:00:00.000Z',
                        notAfter: '2026-01-10T00:00:00.000Z',
                        lastCheckedAt: FIXED_GENERATED_AT,
                        source: 'domain_probe',
                        reason: 'certificate_expires_soon',
                    },
                },
            ],
            sources: [
                {
                    source: 'ingress',
                    status: 'available',
                    dependency: null,
                    manualPath: null,
                    reason: null,
                },
                {
                    source: 'domains',
                    status: 'available',
                    dependency: null,
                    manualPath: null,
                    reason: null,
                },
                {
                    source: 'tls',
                    status: 'available',
                    dependency: null,
                    manualPath: null,
                    reason: null,
                },
                {
                    source: 'bindings',
                    status: 'empty',
                    dependency: null,
                    manualPath: null,
                    reason: null,
                },
            ],
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleNetworkHostnameAdd(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.manage',
                'network'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeAppHostnameAddInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid hostname request',
                'invalid_hostname_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'network.hostnames.add',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const input = parsed.data
        let hostnameRequest: Record<string, unknown> | undefined
        for (const candidate of this.h04Hostnames.values()) {
            if (
                candidate.host === input.host &&
                candidate.status !== 'removed'
            ) {
                hostnameRequest = candidate
                break
            }
        }
        if (hostnameRequest === undefined) {
            this.h04HostnameSequence += 1
            const id = this.uuidFromSequence(this.h04HostnameSequence)
            const recordValue = `deployer-verify-token-${id}`
            hostnameRequest = {
                id,
                host: input.host,
                pathPrefix: input.pathPrefix,
                scheme: input.scheme,
                status: 'pending_verification',
                verification: {
                    method: 'txt_record',
                    recordName: `_deployer-verify.${input.host}`,
                    recordValue,
                    verifiedAt: null,
                    lastCheckedAt: null,
                },
                routing: {
                    status: 'unrouted',
                    provider: null,
                    ref: null,
                    refusal: null,
                },
                createdAt: FIXED_GENERATED_AT,
                updatedAt: FIXED_GENERATED_AT,
            }
            this.h04Hostnames.set(id, hostnameRequest)
        }
        const verification = hostnameRequest.verification as Record<
            string,
            unknown
        >
        const recordName = String(verification.recordName)
        const recordValue = String(verification.recordValue)
        const result = {
            request: structuredClone(hostnameRequest),
            recordName,
            recordValue,
            instructions: `Create a DNS TXT record ${recordName} with value ${recordValue}, then call network.hostnames.verify.`,
            routingDependency: 'project-domain-manager',
            routingManualPath: H04_ROUTING_MANUAL_PATH,
        }
        this.storeMutationIdempotency(
            'network.hostnames.add',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleNetworkHostnameVerify(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawRequestId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.manage',
                'network'
            )
        )
            return
        const requestUuid = decodePathSegment(rawRequestId)
        if (requestUuid === undefined || !isUuid(requestUuid)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid hostname request id',
                'invalid_request_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'network.hostnames.verify',
            requestId: requestUuid,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'network.hostnames.verify',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const hostnameRequest = this.h04Hostnames.get(requestUuid)
        if (hostnameRequest === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown hostname request: ${requestUuid}`,
                reason: 'hostname_not_found',
            })
            return
        }
        hostnameRequest.status = 'verified_unrouted'
        const verification = hostnameRequest.verification as Record<
            string,
            unknown
        >
        verification.verifiedAt = FIXED_GENERATED_AT
        verification.lastCheckedAt = FIXED_GENERATED_AT
        hostnameRequest.routing = {
            status: 'routing_refused',
            provider: null,
            ref: null,
            refusal: {
                code: 'hostname_routing_unavailable',
                dependency: 'project-domain-manager',
                manualPath: H04_ROUTING_MANUAL_PATH,
                message:
                    'Hostname DNS TXT verification succeeded, but no route provider is configured; add the route manually.',
            },
        }
        hostnameRequest.updatedAt = FIXED_GENERATED_AT
        const result = {
            request: structuredClone(hostnameRequest),
            verification: {
                ok: true,
                reason: null,
                checkedAt: FIXED_GENERATED_AT,
                recordName: String(verification.recordName),
                recordValue:
                    verification.recordValue === undefined
                        ? null
                        : verification.recordValue,
            },
        }
        this.storeMutationIdempotency(
            'network.hostnames.verify',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleNetworkHostnameRemove(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawRequestId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.manage',
                'network'
            )
        )
            return
        const requestUuid = decodePathSegment(rawRequestId)
        if (requestUuid === undefined || !isUuid(requestUuid)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid hostname request id',
                'invalid_request_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'network.hostnames.remove',
            requestId: requestUuid,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'network.hostnames.remove',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const hostnameRequest = this.h04Hostnames.get(requestUuid)
        if (hostnameRequest === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown hostname request: ${requestUuid}`,
                reason: 'hostname_not_found',
            })
            return
        }
        hostnameRequest.status = 'removed'
        hostnameRequest.routing = {
            status: 'removed',
            provider: null,
            ref: null,
            refusal: null,
        }
        hostnameRequest.updatedAt = FIXED_GENERATED_AT
        const result = { removed: true }
        this.storeMutationIdempotency(
            'network.hostnames.remove',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleNetworkPortsList(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.read',
                'network'
            )
        )
            return
        const publication = this.h04Publications.get(
            H04_PORT_SEED_PUBLICATION_ID
        )
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            publications: [structuredClone(publication)],
            quota: { maxActive: 8, active: 1 },
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleNetworkPortAllocate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.manage',
                'network'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeAppPortAllocateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid port allocation request',
                'invalid_port_allocate_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'network.ports.allocate',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const input = parsed.data
        this.h04PublicationSequence += 1
        const sequence = this.h04PublicationSequence
        const id = this.uuidFromSequence(sequence)
        const publication = {
            id,
            leaseId: this.uuidFromSequence(0xa00 + sequence),
            targetPort: input.targetPort,
            publicPort: 30081 + (sequence - 0x923),
            publicHost: input.publicHost ?? 'ports.conformance.example',
            protocol: input.protocol,
            publicUrl: null,
            status: 'allocated',
            processId: input.processId ?? null,
            sidecarId: input.sidecarId ?? null,
            ingress: { provider: null, routeId: null, routeName: null },
            refusal: null,
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, input.ttlSeconds),
            releasedAt: null,
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        }
        this.h04Publications.set(id, publication)
        const result = structuredClone(publication)
        this.storeMutationIdempotency(
            'network.ports.allocate',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private async handleNetworkPortExpose(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawPublicationId: string
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.manage',
                'network'
            )
        )
            return
        const publicationId = decodePathSegment(rawPublicationId)
        if (publicationId === undefined || !isUuid(publicationId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid publication id',
                'invalid_publication_id'
            )
            return
        }
        const parsedBody = await this.parseActionJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeAppPortExposeInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid port expose request',
                'invalid_port_expose_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            publicationId,
            body: parsedBody.body,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'network.ports.expose',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const publication = this.h04Publications.get(publicationId)
        if (publication === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown port publication: ${publicationId}`,
                reason: 'publication_not_found',
            })
            return
        }
        if (
            publication.status === 'released' ||
            publication.status === 'expired'
        ) {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Port publication is no longer active',
                reason: 'publication_not_active',
                retryable: false,
            })
            return
        }
        const host = parsed.data.publicHost ?? String(publication.publicHost)
        publication.publicHost = host
        publication.publicUrl = `https://${host}:${String(publication.publicPort)}`
        publication.status = 'exposed'
        publication.ingress = {
            provider: 'traefik',
            routeId: 'route_port_conformance',
            routeName: `public-port-${String(publication.publicPort)}`,
        }
        publication.refusal = null
        publication.updatedAt = FIXED_GENERATED_AT
        const result = structuredClone(publication)
        this.storeMutationIdempotency(
            'network.ports.expose',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleNetworkPortRelease(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawPublicationId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'network.manage',
                'network'
            )
        )
            return
        const publicationId = decodePathSegment(rawPublicationId)
        if (publicationId === undefined || !isUuid(publicationId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid publication id',
                'invalid_publication_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'network.ports.release',
            publicationId,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'network.ports.release',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const publication = this.h04Publications.get(publicationId)
        if (publication === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown port publication: ${publicationId}`,
                reason: 'publication_not_found',
            })
            return
        }
        publication.status = 'released'
        publication.publicUrl = null
        publication.ingress = {
            provider: null,
            routeId: null,
            routeName: null,
        }
        publication.refusal = null
        publication.releasedAt = FIXED_GENERATED_AT
        publication.updatedAt = FIXED_GENERATED_AT
        const result = structuredClone(publication)
        this.storeMutationIdempotency(
            'network.ports.release',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleWebhooksInboundList(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.read',
                'webhooks'
            )
        )
            return
        const endpoint = this.h04WebhookEndpoints.get(
            H04_WEBHOOK_SEED_ENDPOINT_ID
        )
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            endpoints: [structuredClone(endpoint)],
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleWebhooksInboundCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.manage',
                'webhooks'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeWebhookEndpointCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid inbound webhook endpoint request',
                'invalid_webhook_endpoint_input'
            )
            return
        }
        const input = parsed.data
        this.h04WebhookEndpointSequence += 1
        const id = this.uuidFromSequence(this.h04WebhookEndpointSequence)
        const publicToken = 'whpub_conformance_inbound_created'
        const publicPath = `/app-webhooks/inbound/${publicToken}`
        const endpoint = {
            id,
            name: input.name,
            enabled: input.enabled,
            eventFilters: [...input.eventFilters],
            maxBodyBytes: input.maxBodyBytes,
            rateLimitPerMinute: input.rateLimitPerMinute,
            forwardTimeoutMs: input.forwardTimeoutMs,
            publicPath,
            publicBaseUrlConfigured: false,
            signingSecretRotatedAt: null,
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        }
        this.h04WebhookEndpoints.set(id, endpoint)
        this.sendJson(response, 200, {
            endpoint: structuredClone(endpoint),
            publicToken,
            publicPath,
            signingSecret: 'whsec_conformance_inbound_secret',
            webhookSecretHeader: 'x-deployer-webhook-secret',
            signatureHeader: 'x-deployer-signature',
        })
    }

    private async handleWebhooksInboundRotateSecret(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawEndpointId: string
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.manage',
                'webhooks'
            )
        )
            return
        const endpointId = decodePathSegment(rawEndpointId)
        if (endpointId === undefined || !isUuid(endpointId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid webhook endpoint id',
                'invalid_endpoint_id'
            )
            return
        }
        const parsedBody = await this.parseActionJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeWebhookEndpointRotateSecretInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid rotate secret request',
                'invalid_rotate_secret_input'
            )
            return
        }
        const endpoint = this.h04WebhookEndpoints.get(endpointId)
        if (endpoint === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown webhook endpoint: ${endpointId}`,
                reason: 'webhook_endpoint_not_found',
            })
            return
        }
        endpoint.signingSecretRotatedAt = FIXED_GENERATED_AT
        endpoint.updatedAt = FIXED_GENERATED_AT
        let publicToken: string | null = null
        let publicPath: string | null = null
        if (parsed.data.rotateToken) {
            publicToken = 'whpub_conformance_inbound_rotated'
            publicPath = `/app-webhooks/inbound/${publicToken}`
            endpoint.publicPath = publicPath
        }
        this.sendJson(response, 200, {
            endpoint: structuredClone(endpoint),
            signingSecret: 'whsec_conformance_inbound_secret_rotated',
            publicToken,
            publicPath,
        })
    }

    private handleWebhooksInboundDelete(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawEndpointId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.manage',
                'webhooks'
            )
        )
            return
        const endpointId = decodePathSegment(rawEndpointId)
        if (endpointId === undefined || !isUuid(endpointId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid webhook endpoint id',
                'invalid_endpoint_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'webhooks.inbound.delete',
            endpointId,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'webhooks.inbound.delete',
                idempotencyKey,
                bodyHash
            )
        )
            return
        if (this.h04WebhookEndpoints.get(endpointId) === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown webhook endpoint: ${endpointId}`,
                reason: 'webhook_endpoint_not_found',
            })
            return
        }
        this.h04WebhookEndpoints.delete(endpointId)
        const result = { deleted: true }
        this.storeMutationIdempotency(
            'webhooks.inbound.delete',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleWebhooksInboundDeliveries(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.read',
                'webhooks'
            )
        )
            return
        const parsedQuery =
            runtimeWebhookInboundDeliveriesQuerySchema.safeParse(
                Object.fromEntries(url.searchParams)
            )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid webhook deliveries query',
                'invalid_query'
            )
            return
        }
        this.sendJson(response, 200, {
            deliveries: [
                {
                    id: '00000000-0000-4000-8000-000000000951',
                    endpointId: H04_WEBHOOK_SEED_ENDPOINT_ID,
                    eventType: 'deployer.deployment.updated',
                    idempotencyKey: null,
                    status: 'forwarded',
                    signatureVerified: true,
                    bodySha256: `sha256:${'d'.repeat(64)}`,
                    bodySizeBytes: 42,
                    httpStatus: 200,
                    forwardStatusCode: 200,
                    attempts: 1,
                    durationMs: 12,
                    lastError: null,
                    refusal: null,
                    receivedAt: FIXED_GENERATED_AT,
                    completedAt: FIXED_GENERATED_AT,
                },
            ],
            nextCursor: null,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleWebhooksOutboundList(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.read',
                'webhooks'
            )
        )
            return
        const subscription = this.h04WebhookSubscriptions.get(
            H04_WEBHOOK_SEED_SUBSCRIPTION_ID
        )
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            subscriptions: [structuredClone(subscription)],
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleWebhooksOutboundCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.manage',
                'webhooks'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeWebhookSubscriptionCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid outbound webhook subscription request',
                'invalid_webhook_subscription_input'
            )
            return
        }
        const input = parsed.data
        let hostname: string
        try {
            hostname = new URL(input.url).hostname.toLowerCase()
        } catch {
            hostname = ''
        }
        const blocked =
            hostname === '' ||
            hostname === 'localhost' ||
            hostname === '127.0.0.1' ||
            hostname === '0.0.0.0' ||
            hostname === '::1' ||
            hostname.endsWith('.localhost') ||
            hostname.startsWith('10.') ||
            hostname.startsWith('169.254.') ||
            hostname.startsWith('192.168.') ||
            /^172\.(?:1[6-9]|2\d|3[01])\./.test(hostname)
        if (blocked) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message:
                    'Webhook URL targets a blocked private or loopback address',
                reason: 'webhook_url_blocked',
            })
            return
        }
        this.h04WebhookSubscriptionSequence += 1
        const id = this.uuidFromSequence(this.h04WebhookSubscriptionSequence)
        const subscription = {
            id,
            name: input.name,
            url: input.url,
            enabled: input.enabled,
            eventFilters: [...input.eventFilters],
            timeoutMs: input.timeoutMs,
            maxAttempts: input.maxAttempts,
            backoffBaseMs: input.backoffBaseMs,
            backoffMaxMs: input.backoffMaxMs,
            secretRotatedAt: null,
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        }
        this.h04WebhookSubscriptions.set(id, subscription)
        this.sendJson(response, 200, {
            subscription: structuredClone(subscription),
            signingSecret: 'whsec_conformance_outbound_secret',
            signatureHeader: 'x-deployer-signature',
        })
    }

    private handleWebhooksOutboundDelete(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawSubscriptionId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.manage',
                'webhooks'
            )
        )
            return
        const subscriptionId = decodePathSegment(rawSubscriptionId)
        if (subscriptionId === undefined || !isUuid(subscriptionId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid webhook subscription id',
                'invalid_subscription_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'webhooks.outbound.delete',
            subscriptionId,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'webhooks.outbound.delete',
                idempotencyKey,
                bodyHash
            )
        )
            return
        if (this.h04WebhookSubscriptions.get(subscriptionId) === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown webhook subscription: ${subscriptionId}`,
                reason: 'webhook_subscription_not_found',
            })
            return
        }
        this.h04WebhookSubscriptions.delete(subscriptionId)
        const result = { deleted: true }
        this.storeMutationIdempotency(
            'webhooks.outbound.delete',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleWebhooksOutboundDeliveries(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'webhooks.read',
                'webhooks'
            )
        )
            return
        const parsedQuery =
            runtimeWebhookOutboundDeliveriesQuerySchema.safeParse(
                Object.fromEntries(url.searchParams)
            )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid webhook deliveries query',
                'invalid_query'
            )
            return
        }
        this.sendJson(response, 200, {
            deliveries: [
                {
                    id: '00000000-0000-4000-8000-000000000961',
                    subscriptionId: H04_WEBHOOK_SEED_SUBSCRIPTION_ID,
                    eventId: 'evt_seed_1',
                    eventType: 'deployer.lifecycle.event',
                    payload: { ok: true },
                    status: 'delivered',
                    attempts: 1,
                    maxAttempts: 5,
                    nextAttemptAt: null,
                    lastStatusCode: 202,
                    lastError: null,
                    refusal: null,
                    deliveredAt: FIXED_GENERATED_AT,
                    completedAt: FIXED_GENERATED_AT,
                    createdAt: FIXED_GENERATED_AT,
                    updatedAt: FIXED_GENERATED_AT,
                },
            ],
            nextCursor: null,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleCdnPurgeCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'cdn.write',
                'cdn'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeCdnPurgeCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid CDN purge request',
                'invalid_cdn_purge_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'cdn.purges.create',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const input = parsed.data
        const plan = {
            hosts: ['api.example.com'],
            configs: [
                {
                    configId: H04_CDN_CONFIG_ID,
                    host: 'api.example.com',
                    provider: 'cloudflare',
                },
            ],
            providerConfigured: true,
            refusal: null,
        }
        if (input.dryRun) {
            const dryResult = {
                request: null,
                dryRun: true,
                plan,
            }
            this.storeMutationIdempotency(
                'cdn.purges.create',
                idempotencyKey,
                bodyHash,
                dryResult
            )
            this.sendJson(response, 200, dryResult)
            return
        }
        this.h04CdnPurgeSequence += 1
        const id = this.uuidFromSequence(this.h04CdnPurgeSequence)
        const targets: Record<string, unknown> = {}
        if (input.urls !== undefined) targets.urls = [...input.urls]
        if (input.tags !== undefined) targets.tags = [...input.tags]
        if (input.prefixes !== undefined) targets.prefixes = [...input.prefixes]
        const purgeRequest = {
            id,
            kind: input.kind,
            targets,
            hosts: ['api.example.com'],
            configIds: [H04_CDN_CONFIG_ID],
            status: 'succeeded',
            hostResults: [
                {
                    host: 'api.example.com',
                    configId: H04_CDN_CONFIG_ID,
                    provider: 'cloudflare',
                    status: 'purged',
                    reasonCode: null,
                    detail: {},
                },
            ],
            refusal: null,
            idempotencyKey:
                idempotencyKey === undefined || idempotencyKey === ''
                    ? null
                    : idempotencyKey,
            requestFingerprint: bodyHash,
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
            completedAt: FIXED_GENERATED_AT,
        }
        this.h04CdnPurges.set(id, purgeRequest)
        const result = {
            request: structuredClone(purgeRequest),
            dryRun: false,
            plan,
        }
        this.storeMutationIdempotency(
            'cdn.purges.create',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleCdnPurgeList(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'cdn.read',
                'cdn'
            )
        )
            return
        const parsedQuery = runtimeCdnPurgeListQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid CDN purge list query',
                'invalid_query'
            )
            return
        }
        const seeded = this.h04CdnPurges.get(H04_CDN_SEED_PURGE_ID)
        const status = parsedQuery.data.status
        const purges =
            status === undefined || status === 'succeeded'
                ? [structuredClone(seeded)]
                : []
        this.sendJson(response, 200, {
            purges,
            nextCursor: null,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleCdnPurgeGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawPurgeId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'cdn.read',
                'cdn'
            )
        )
            return
        const purgeId = decodePathSegment(rawPurgeId)
        if (purgeId === undefined || !isUuid(purgeId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid CDN purge id',
                'invalid_purge_id'
            )
            return
        }
        const purgeRequest = this.h04CdnPurges.get(purgeId)
        if (purgeRequest === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown CDN purge request: ${purgeId}`,
                reason: 'purge_not_found',
            })
            return
        }
        this.sendJson(response, 200, structuredClone(purgeRequest))
    }

    private handleSidecarsList(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'sidecars.read',
                'sidecars'
            )
        )
            return
        const sidecar = this.h04Sidecars.get(H04_SIDECAR_SEED_ID)
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            sidecars: [structuredClone(sidecar)],
            quota: { maxSidecars: 4, active: 1 },
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleSidecarsCreate(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'sidecars.manage',
                'sidecars'
            )
        )
            return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeSidecarCreateInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid sidecar create request',
                'invalid_sidecar_input'
            )
            return
        }
        const input = parsed.data
        const hardening = input.hardening
        const weakensHardening =
            hardening !== undefined &&
            (hardening.privileged === true ||
                hardening.runAsUid === 0 ||
                (hardening.capabilitiesAdd !== undefined &&
                    hardening.capabilitiesAdd.length > 0) ||
                hardening.readonlyRootfs === false ||
                hardening.noNewPrivileges === false ||
                (hardening.seccompProfile !== undefined &&
                    hardening.seccompProfile !== 'RuntimeDefault'))
        if (weakensHardening) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Sidecar hardening cannot weaken the workload policy',
                reason: 'hardening_weakened',
            })
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'sidecars.create',
                idempotencyKey,
                bodyHash
            )
        )
            return
        this.h04SidecarSequence += 1
        const id = this.uuidFromSequence(this.h04SidecarSequence)
        const digest = input.image.slice(input.image.lastIndexOf('@') + 1)
        const spec: Record<string, unknown> = {
            restartPolicy: input.restartPolicy,
            ttlSeconds: input.ttlSeconds,
        }
        if (input.env !== undefined) spec.env = input.env
        if (input.envRefs !== undefined) spec.envRefs = input.envRefs
        if (input.ports !== undefined) spec.ports = input.ports
        if (input.volumes !== undefined) spec.volumes = input.volumes
        if (input.resources !== undefined) spec.resources = input.resources
        if (input.hardening !== undefined) spec.hardening = input.hardening
        if (input.readiness !== undefined) spec.readiness = input.readiness
        const sidecar = {
            id,
            serviceId: principal.serviceId,
            deploymentId: principal.deploymentId,
            environment: principal.environment,
            workloadId: principal.workloadId,
            nodeId: principal.node,
            parentProcessId: input.parentProcessId ?? null,
            name: input.name ?? 'conformance-sidecar-created',
            image: input.image,
            imageDigest: digest,
            command: [...input.command],
            status: 'running',
            containerId: `ctr_${id.replace(/-/g, '').slice(-12)}`,
            exitCode: null,
            restartCount: 0,
            pidsLimit: input.resources?.pidsLimit ?? 256,
            memoryBytes: input.resources?.memoryBytes ?? 268_435_456,
            nanoCpus: input.resources?.nanoCpus ?? 500_000_000,
            diskBytes: input.resources?.diskBytes ?? 1_073_741_824,
            spec,
            ownershipLabels: {
                ...CONFORMANCE_OWNERSHIP_LABELS,
                'deployer.service-id': principal.serviceId,
                'deployer.deployment-id': principal.deploymentId,
                'deployer.environment': principal.environment,
                'deployer.workload-id': principal.workloadId,
            },
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, input.ttlSeconds),
            stoppedAt: null,
            removedAt: null,
            lastError: null,
            health: { status: 'healthy', source: 'engine', reason: null },
            createdAt: FIXED_GENERATED_AT,
            updatedAt: FIXED_GENERATED_AT,
        }
        this.h04Sidecars.set(id, sidecar)
        const result = structuredClone(sidecar)
        this.storeMutationIdempotency(
            'sidecars.create',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleSidecarGet(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawSidecarId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'sidecars.read',
                'sidecars'
            )
        )
            return
        const sidecarId = decodePathSegment(rawSidecarId)
        if (sidecarId === undefined || !isUuid(sidecarId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid sidecar id',
                'invalid_sidecar_id'
            )
            return
        }
        const sidecar = this.h04Sidecars.get(sidecarId)
        if (sidecar === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown sidecar: ${sidecarId}`,
                reason: 'sidecar_not_found',
            })
            return
        }
        this.sendJson(response, 200, structuredClone(sidecar))
    }

    private handleSidecarStart(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawSidecarId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'sidecars.manage',
                'sidecars'
            )
        )
            return
        const sidecarId = decodePathSegment(rawSidecarId)
        if (sidecarId === undefined || !isUuid(sidecarId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid sidecar id',
                'invalid_sidecar_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'sidecars.start',
            sidecarId,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'sidecars.start',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const sidecar = this.h04Sidecars.get(sidecarId)
        if (sidecar === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown sidecar: ${sidecarId}`,
                reason: 'sidecar_not_found',
            })
            return
        }
        sidecar.status = 'running'
        sidecar.stoppedAt = null
        sidecar.lastError = null
        sidecar.health = { status: 'healthy', source: 'engine', reason: null }
        sidecar.updatedAt = FIXED_GENERATED_AT
        const result = structuredClone(sidecar)
        this.storeMutationIdempotency(
            'sidecars.start',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleSidecarStop(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawSidecarId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'sidecars.manage',
                'sidecars'
            )
        )
            return
        const sidecarId = decodePathSegment(rawSidecarId)
        if (sidecarId === undefined || !isUuid(sidecarId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid sidecar id',
                'invalid_sidecar_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'sidecars.stop',
            sidecarId,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'sidecars.stop',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const sidecar = this.h04Sidecars.get(sidecarId)
        if (sidecar === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown sidecar: ${sidecarId}`,
                reason: 'sidecar_not_found',
            })
            return
        }
        sidecar.status = 'stopped'
        sidecar.exitCode = 0
        sidecar.stoppedAt = FIXED_GENERATED_AT
        sidecar.health = {
            status: 'unknown',
            source: 'none',
            reason: 'sidecar_stopped',
        }
        sidecar.updatedAt = FIXED_GENERATED_AT
        const result = structuredClone(sidecar)
        this.storeMutationIdempotency(
            'sidecars.stop',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleSidecarLogs(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        url: URL,
        rawSidecarId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'sidecars.read',
                'sidecars'
            )
        )
            return
        const sidecarId = decodePathSegment(rawSidecarId)
        if (sidecarId === undefined || !isUuid(sidecarId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid sidecar id',
                'invalid_sidecar_id'
            )
            return
        }
        const parsedQuery = runtimeSidecarLogsQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsedQuery.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid sidecar logs query',
                'invalid_query'
            )
            return
        }
        if (!this.h04Sidecars.has(sidecarId)) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown sidecar: ${sidecarId}`,
                reason: 'sidecar_not_found',
            })
            return
        }
        const lines =
            parsedQuery.data.tail === 0
                ? []
                : [
                      {
                          id: 'slog_conformance_1',
                          sidecarId,
                          at: FIXED_GENERATED_AT,
                          stream: 'stdout',
                          level: 'info',
                          message: 'sidecar started [secret redacted]',
                      },
                  ]
        this.sendJson(response, 200, {
            sidecarId,
            lines,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleSidecarRemove(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawSidecarId: string
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'sidecars.manage',
                'sidecars'
            )
        )
            return
        const sidecarId = decodePathSegment(rawSidecarId)
        if (sidecarId === undefined || !isUuid(sidecarId)) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid sidecar id',
                'invalid_sidecar_id'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            operation: 'sidecars.remove',
            sidecarId,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'sidecars.remove',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const sidecar = this.h04Sidecars.get(sidecarId)
        if (sidecar === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown sidecar: ${sidecarId}`,
                reason: 'sidecar_not_found',
            })
            return
        }
        sidecar.status = 'removed'
        sidecar.removedAt = FIXED_GENERATED_AT
        sidecar.stoppedAt = sidecar.stoppedAt ?? FIXED_GENERATED_AT
        sidecar.updatedAt = FIXED_GENERATED_AT
        const result = { removed: true }
        this.storeMutationIdempotency(
            'sidecars.remove',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleAccessLogSources(
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (
            !this.requireRoute(
                response,
                requestId,
                principal,
                'access_log.read',
                'access_log'
            )
        )
            return
        this.sendJson(response, 200, {
            sources: accessLogSourceFixtures(),
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private async handleLogsTail(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        await Promise.resolve()
        const parsed = runtimeLogTailQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid log tail query',
                'invalid_query'
            )
            return
        }
        const query = parsed.data
        const rawCursor =
            query.after ?? headerValue(request.headers, 'last-event-id')
        let afterIndex: number | undefined
        if (rawCursor !== undefined) {
            const match = /^tail_([0-9]+)$/.exec(rawCursor)
            if (match === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid log tail cursor',
                    'invalid_cursor'
                )
                return
            }
            const numeric = Number.parseInt(match[1] ?? '', 10)
            if (numeric < 1) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message: 'Log tail cursor is beyond retention',
                    reason: 'cursor_expired',
                    retryable: false,
                    details: { retainedAfter: 'tail_1' },
                })
                return
            }
            afterIndex = numeric
        }
        let rows = LOG_LINES.map((line, index) => ({
            line,
            index: index + 1,
        }))
        if (afterIndex !== undefined) {
            const after = afterIndex
            rows = rows.filter((row) => row.index > after)
        }
        if (query.level !== undefined) {
            rows = rows.filter((row) => row.line.level === query.level)
        }
        if (query.stream !== undefined) {
            rows = rows.filter((row) => row.line.stream === query.stream)
        }
        if (query.text !== undefined) {
            const text = query.text
            rows = rows.filter((row) => row.line.text.includes(text))
        }
        if (query.since !== undefined) {
            const since = query.since.getTime()
            rows = rows.filter((row) => Date.parse(row.line.at) >= since)
        }
        if (query.until !== undefined) {
            const until = query.until.getTime()
            rows = rows.filter((row) => Date.parse(row.line.at) <= until)
        }
        if (query.fields !== undefined) {
            const selectors = query.fields.split(',').map((part) => part.trim())
            rows = rows.filter((row) =>
                selectors.every((selector) =>
                    tailFieldSelectorMatches(tailFields(row.line), selector)
                )
            )
        }
        if (query.tail === 0) rows = []
        else rows = rows.slice(-query.tail)
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        startSse(response)
        if (testCase === 'stream-error') {
            const first = rows[0]
            if (first !== undefined) {
                const payload = tailLinePayload(
                    first.line,
                    first.index,
                    query.mode
                )
                writeSseFrame(response, {
                    event: 'message',
                    id: String(payload.cursor),
                    data: { type: 'line', line: payload },
                })
            }
            writeSseFrame(response, {
                event: 'message',
                data: {
                    type: 'error',
                    code: 'log_stream_failed',
                    message: 'Log source stream failed mid-tail',
                    reason: 'source_stream_failed',
                    retryable: true,
                },
            })
            writeSseClose(response, 'end')
            return
        }
        let lastCursor: string | null = null
        for (const row of rows) {
            const payload = tailLinePayload(row.line, row.index, query.mode)
            lastCursor = String(payload.cursor)
            writeSseFrame(response, {
                event: 'message',
                id: lastCursor,
                data: { type: 'line', line: payload },
            })
        }
        writeSseFrame(response, {
            event: 'message',
            data: {
                type: 'end',
                cursor: lastCursor,
                reason:
                    query.until !== undefined ? 'until_reached' : 'completed',
                at: FIXED_GENERATED_AT,
            },
        })
        writeSseClose(response, 'end')
    }

    private async handleMetricsEmit(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'metrics.write'))
            return
        if (!this.requireFeature(response, requestId, 'metrics')) return
        const result = await this.readBody(request)
        if (!result.ok) {
            await this.sendBodyReadFailure(requestId, response, result)
            return
        }
        if (result.body.byteLength > RUNTIME_METRIC_EMIT_MAX_BYTES) {
            this.sendPayloadTooLarge(
                response,
                requestId,
                `Metric emit batch must be at most ${String(RUNTIME_METRIC_EMIT_MAX_BYTES)} bytes`
            )
            return
        }
        let parsedBody: unknown
        try {
            parsedBody = JSON.parse(result.body.toString('utf8')) as unknown
        } catch {
            this.sendInvalid(
                response,
                requestId,
                'Request body must be valid JSON',
                'invalid_json'
            )
            return
        }
        const parsed = runtimeMetricEmitInputSchema.safeParse(parsedBody)
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid metric emit request',
                'invalid_metric_emit_input'
            )
            return
        }
        const points = parsed.data.points
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'metrics.emit',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const responseBody = {
            accepted: points.length,
            duplicates: 0,
            rejected: 0,
            firstAt: points[0]?.at ?? FIXED_GENERATED_AT,
            lastAt: points[points.length - 1]?.at ?? FIXED_GENERATED_AT,
            receivedAt: FIXED_GENERATED_AT,
            sampleIds: points.map((_, index) => `ms_emit_${String(index + 1)}`),
        }
        this.storeMutationIdempotency(
            'metrics.emit',
            idempotencyKey,
            bodyHash,
            responseBody
        )
        this.sendJson(response, 200, responseBody)
    }

    private async handleMetricsStream(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        await Promise.resolve()
        const parsed = runtimeMetricStreamQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid metric stream query',
                'invalid_query'
            )
            return
        }
        const query = parsed.data
        const rawCursor =
            query.after ?? headerValue(request.headers, 'last-event-id')
        let afterId: string | undefined
        if (rawCursor !== undefined) {
            const decoded = decodeRuntimeMetricCursor(rawCursor)
            if (decoded === null) {
                this.sendInvalid(
                    response,
                    requestId,
                    'Invalid metric stream cursor',
                    'invalid_cursor'
                )
                return
            }
            afterId = decoded.id
        }
        let samples: {
            id: string
            metric: string
            kind: string
            value: number
            labels: Record<string, string>
            at: string
        }[] = METRIC_STREAM_SAMPLES.map((sample) => ({
            id: sample.id,
            metric: sample.metric,
            kind: sample.kind,
            value: sample.value,
            labels: sample.labels,
            at: sample.at,
        }))
        if (afterId !== undefined) {
            const index = samples.findIndex((sample) => sample.id === afterId)
            if (index === -1) {
                this.sendError(response, requestId, {
                    status: 412,
                    code: 'FAILED_PRECONDITION',
                    message: 'Metric stream cursor is beyond retention',
                    reason: 'cursor_expired',
                    retryable: false,
                })
                return
            }
            samples = samples.slice(index + 1)
        }
        if (query.metric !== undefined) {
            const metric = query.metric
            samples = samples.filter((sample) => sample.metric === metric)
        }
        if (query.labels !== undefined) {
            const labels = parseJsonObject(query.labels)
            if (labels === undefined) {
                this.sendInvalid(
                    response,
                    requestId,
                    'labels must be a JSON object',
                    'invalid_labels'
                )
                return
            }
            const entries = Object.entries(labels)
            samples = samples.filter((sample) =>
                entries.every(([key, value]) => sample.labels[key] === value)
            )
        }
        if (query.since !== undefined) {
            const since = query.since.getTime()
            samples = samples.filter((sample) => Date.parse(sample.at) >= since)
        }
        if (query.until !== undefined) {
            const until = query.until.getTime()
            samples = samples.filter((sample) => Date.parse(sample.at) <= until)
        }
        if (query.tail === 0) samples = []
        else samples = samples.slice(-query.tail)
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        startSse(response)
        let lastCursor: string | undefined
        for (const sample of samples) {
            const cursor = encodeRuntimeMetricCursor({
                at: sample.at,
                id: sample.id,
            })
            lastCursor = cursor
            const event: Record<string, unknown> = {
                type: 'sample',
                sample: { ...sample, cursor },
                cursor,
            }
            if (query.mode === 'histogram') {
                event.histogram = {
                    bucketStart: sample.at,
                    min: sample.value,
                    max: sample.value,
                    avg: sample.value,
                    sum: sample.value,
                    count: 1,
                }
            }
            writeSseFrame(response, {
                event: 'message',
                id: cursor,
                data: event,
            })
            if (testCase === 'stream-error') {
                writeSseFrame(response, {
                    event: 'message',
                    data: {
                        type: 'error',
                        code: 'metrics_stream_failed',
                        message: 'Metric stream failed mid-stream',
                        reason: 'source_stream_failed',
                        retryable: true,
                    },
                })
                writeSseClose(response, 'end')
                return
            }
        }
        const endCursor =
            lastCursor ??
            encodeRuntimeMetricCursor({
                at: FIXED_GENERATED_AT,
                id: 'end',
            })
        writeSseFrame(response, {
            event: 'message',
            data: {
                type: 'end',
                cursor: endCursor,
                reason: 'completed',
                at: FIXED_GENERATED_AT,
            },
        })
        writeSseClose(response, 'end')
    }

    private async handleMetricsScrapeConfigSet(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'metrics.write'))
            return
        if (!this.requireFeature(response, requestId, 'metrics')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeMetricScrapeConfigSetInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid metrics scrape config request',
                'invalid_scrape_config_input'
            )
            return
        }
        const input = parsed.data
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'metrics.scrapeConfig.set',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const currentVersion =
            typeof this.scrapeConfig.version === 'number'
                ? this.scrapeConfig.version
                : 0
        if (
            input.expectedVersion !== undefined &&
            input.expectedVersion !== currentVersion
        ) {
            this.sendError(response, requestId, {
                status: 409,
                code: 'CONFLICT',
                message: `Scrape config version conflict: expected ${String(input.expectedVersion)}, current ${String(currentVersion)}`,
                reason: 'version_conflict',
                retryable: false,
            })
            return
        }
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        const secretConfigured =
            input.authSecretRef !== undefined &&
            input.authSecretRef !== null &&
            input.authSecretRef !== ''
        const next: Record<string, unknown> = {
            configured: true,
            enabled: input.enabled,
            path: input.path,
            port: input.port,
            scheme: input.scheme,
            intervalSeconds: input.intervalSeconds,
            timeoutMs: input.timeoutMs,
            labels: input.labels ?? {},
            authSecretConfigured: secretConfigured,
            authSecretRefMasked: secretConfigured ? '***' : null,
            version: currentVersion + 1,
            updatedAt: FIXED_GENERATED_AT,
            source: 'runtime-app',
            applied: false,
            provider: scrapeConfigProvider(testCase),
        }
        this.scrapeConfig = next
        const result = structuredClone(next)
        this.storeMutationIdempotency(
            'metrics.scrapeConfig.set',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleMetricsScrapeConfigDelete(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): void {
        if (!this.requireScope(response, requestId, principal, 'metrics.write'))
            return
        if (!this.requireFeature(response, requestId, 'metrics')) return
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({})
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'metrics.scrapeConfig.delete',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const testCase = headerValue(request.headers, 'x-deployer-test-case')
        this.scrapeConfig = {
            ...defaultScrapeConfig(),
            provider: scrapeConfigProvider(testCase),
        }
        const result = { deleted: true }
        this.storeMutationIdempotency(
            'metrics.scrapeConfig.delete',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private async handleMetricsCollectorRun(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        rawCollectorId: string
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'metrics.write'))
            return
        if (!this.requireFeature(response, requestId, 'metrics')) return
        const collectorId = decodePathSegment(rawCollectorId)
        if (collectorId === undefined) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid collector id',
                'invalid_collector_id'
            )
            return
        }
        const parsedParams = runtimeMetricCollectorParamsSchema.safeParse({
            collectorId,
        })
        if (!parsedParams.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid collector id',
                'invalid_collector_id'
            )
            return
        }
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsedInput = runtimeMetricCollectorRunInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsedInput.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid collector run request',
                'invalid_collector_run_input'
            )
            return
        }
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson({
            collectorId: parsedParams.data.collectorId,
            body: parsedBody.body,
        })
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'metrics.collectors.run',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const collector = conformanceCollectors().find(
            (candidate) => candidate.id === parsedParams.data.collectorId
        )
        if (collector === undefined) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: `Unknown collector: ${parsedParams.data.collectorId}`,
                reason: 'collector_not_found',
                retryable: false,
            })
            return
        }
        const available = collector.availability === 'available'
        const lastRun = collector.lastRun as Record<string, unknown>
        const counts = lastRun.counts
        const startedAt = parsedInput.data.at ?? FIXED_GENERATED_AT
        const refusalReason = available
            ? null
            : (collector.refusalReason ?? 'collector_dependency_missing')
        const dependency = available ? null : (collector.dependency ?? null)
        const run = {
            id: COLLECTOR_RUN_IDS[String(collector.id)],
            status: available ? 'succeeded' : 'refused',
            startedAt,
            finishedAt: FIXED_GENERATED_AT,
            counts,
            error: null,
            refusalReason,
            dependency,
        }
        const updatedCollector = {
            ...collector,
            lastRun: {
                status: run.status,
                startedAt,
                finishedAt: FIXED_GENERATED_AT,
                counts,
                error: null,
                refusalReason,
                dependency,
            },
            state: {
                ...((collector.state as Record<string, unknown> | undefined) ??
                    {}),
                lastSuccessAt: available ? FIXED_GENERATED_AT : null,
                lastError: null,
            },
        }
        const result = { run, collector: updatedCollector }
        this.storeMutationIdempotency(
            'metrics.collectors.run',
            idempotencyKey,
            bodyHash,
            result
        )
        this.sendJson(response, 200, result)
    }

    private handleConfigHistory(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeConfigHistoryQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid config history query',
                'invalid_query'
            )
            return
        }
        const cursor = parseWatchCursor(
            parsed.data.after,
            'wcur_config_',
            CONFIG_HISTORY_EVENTS.length
        )
        if (cursor.kind === 'invalid') {
            this.sendInvalid(
                response,
                requestId,
                'Invalid watch cursor',
                'invalid_cursor'
            )
            return
        }
        if (cursor.kind === 'expired') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Watch cursor is expired or unknown',
                reason: 'cursor_expired',
                retryable: false,
            })
            return
        }
        const offset = cursor.kind === 'ok' ? cursor.index : 0
        const remaining = CONFIG_HISTORY_EVENTS.filter(
            (event) => event.sequence > offset
        )
        const pageEvents = remaining.slice(0, parsed.data.limit)
        const hasMore = remaining.length > pageEvents.length
        const last = pageEvents[pageEvents.length - 1]
        this.sendJson(response, 200, {
            events: pageEvents.map((event) => structuredClone(event)),
            nextCursor: hasMore && last !== undefined ? last.cursor : null,
            hasMore,
            retentionFrom: FIXED_RETENTION_FROM,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleConfigWatchPoll(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeConfigWatchPollQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid config watch poll query',
                'invalid_query'
            )
            return
        }
        const query = parsed.data
        const cursor = parseWatchCursor(
            query.after,
            'wcur_config_',
            CONFIG_HISTORY_EVENTS.length
        )
        if (cursor.kind === 'invalid') {
            this.sendInvalid(
                response,
                requestId,
                'Invalid watch cursor',
                'invalid_cursor'
            )
            return
        }
        if (cursor.kind === 'expired') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Watch cursor is expired or unknown',
                reason: 'cursor_expired',
                retryable: false,
            })
            return
        }
        const ifNoneMatch =
            headerValue(request.headers, RUNTIME_IF_NONE_MATCH_HEADER) ??
            query.ifNoneMatch
        const ifModifiedSince =
            headerValue(request.headers, RUNTIME_IF_MODIFIED_SINCE_HEADER) ??
            query.ifModifiedSince
        response.setHeader(RUNTIME_ETAG_HEADER, CONFIG_SNAPSHOT.etag)
        response.setHeader(
            RUNTIME_LAST_MODIFIED_HEADER,
            new Date(CONFIG_SNAPSHOT.updatedAt).toUTCString()
        )
        const base = {
            cursor: 'wcur_config_0002',
            revision: CONFIG_SNAPSHOT.revision,
            etag: CONFIG_SNAPSHOT.etag,
            lastModified: CONFIG_SNAPSHOT.updatedAt,
        }
        const notModified =
            evaluateConditionalNotModified({
                etag: CONFIG_SNAPSHOT.etag,
                lastModified: CONFIG_SNAPSHOT.updatedAt,
                ifNoneMatch,
                ifModifiedSince,
            }) ||
            (cursor.kind === 'ok' &&
                cursor.index >= CONFIG_HISTORY_EVENTS.length)
        if (notModified) {
            this.sendJson(response, 200, {
                httpStatus: 304,
                notModified: true,
                timedOut: query.waitMs > 0,
                ...base,
            })
            return
        }
        const event = CONFIG_HISTORY_EVENTS[CONFIG_HISTORY_EVENTS.length - 1]
        this.sendJson(response, 200, {
            httpStatus: 200,
            notModified: false,
            timedOut: false,
            ...base,
            event: event === undefined ? undefined : structuredClone(event),
            snapshot: structuredClone(CONFIG_SNAPSHOT),
            changedKeys: event === undefined ? [] : [...event.changedKeys],
        })
    }

    private handleFlagsHistory(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeFlagHistoryQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid flags history query',
                'invalid_query'
            )
            return
        }
        const cursor = parseWatchCursor(
            parsed.data.after,
            'wcur_flags_',
            FLAG_HISTORY_EVENTS.length
        )
        if (cursor.kind === 'invalid') {
            this.sendInvalid(
                response,
                requestId,
                'Invalid watch cursor',
                'invalid_cursor'
            )
            return
        }
        if (cursor.kind === 'expired') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Watch cursor is expired or unknown',
                reason: 'cursor_expired',
                retryable: false,
            })
            return
        }
        const subjectId =
            parsed.data.subjectId ??
            headerValue(request.headers, 'x-deployer-subject-id') ??
            null
        const offset = cursor.kind === 'ok' ? cursor.index : 0
        const remaining = FLAG_HISTORY_EVENTS.filter(
            (event) => event.sequence > offset
        )
        const pageEvents = remaining.slice(0, parsed.data.limit)
        const hasMore = remaining.length > pageEvents.length
        const last = pageEvents[pageEvents.length - 1]
        this.sendJson(response, 200, {
            events: pageEvents.map((event) => ({
                ...structuredClone(event),
                subjectId,
            })),
            nextCursor: hasMore && last !== undefined ? last.cursor : null,
            hasMore,
            retentionFrom: FIXED_RETENTION_FROM,
            generatedAt: FIXED_GENERATED_AT,
        })
    }

    private handleFlagsWatchPoll(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const parsed = runtimeFlagWatchPollQuerySchema.safeParse(
            Object.fromEntries(url.searchParams)
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid flags watch poll query',
                'invalid_query'
            )
            return
        }
        const query = parsed.data
        const cursor = parseWatchCursor(
            query.after,
            'wcur_flags_',
            FLAG_HISTORY_EVENTS.length
        )
        if (cursor.kind === 'invalid') {
            this.sendInvalid(
                response,
                requestId,
                'Invalid watch cursor',
                'invalid_cursor'
            )
            return
        }
        if (cursor.kind === 'expired') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Watch cursor is expired or unknown',
                reason: 'cursor_expired',
                retryable: false,
            })
            return
        }
        const subjectId =
            query.subjectId ??
            headerValue(request.headers, 'x-deployer-subject-id') ??
            null
        const ifNoneMatch =
            headerValue(request.headers, RUNTIME_IF_NONE_MATCH_HEADER) ??
            query.ifNoneMatch
        const ifModifiedSince =
            headerValue(request.headers, RUNTIME_IF_MODIFIED_SINCE_HEADER) ??
            query.ifModifiedSince
        response.setHeader(RUNTIME_ETAG_HEADER, FLAG_SNAPSHOT.etag)
        response.setHeader(
            RUNTIME_LAST_MODIFIED_HEADER,
            new Date(FLAG_SNAPSHOT.generatedAt).toUTCString()
        )
        const base = {
            cursor: 'wcur_flags_0002',
            version: FLAG_SNAPSHOT.version,
            etag: FLAG_SNAPSHOT.etag,
            lastModified: FLAG_SNAPSHOT.generatedAt,
        }
        const notModified =
            evaluateConditionalNotModified({
                etag: FLAG_SNAPSHOT.etag,
                lastModified: FLAG_SNAPSHOT.generatedAt,
                ifNoneMatch,
                ifModifiedSince,
            }) ||
            (cursor.kind === 'ok' && cursor.index >= FLAG_HISTORY_EVENTS.length)
        if (notModified) {
            this.sendJson(response, 200, {
                httpStatus: 304,
                notModified: true,
                timedOut: query.waitMs > 0,
                ...base,
            })
            return
        }
        const event = FLAG_HISTORY_EVENTS[FLAG_HISTORY_EVENTS.length - 1]
        this.sendJson(response, 200, {
            httpStatus: 200,
            notModified: false,
            timedOut: false,
            ...base,
            ...(event === undefined
                ? {}
                : { event: { ...structuredClone(event), subjectId } }),
            snapshot: { ...structuredClone(FLAG_SNAPSHOT), subjectId },
            changedKeys: event === undefined ? [] : [...event.changedKeys],
        })
    }

    private async handleFlagsEvaluateBatch(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        principal: Principal
    ): Promise<void> {
        if (!this.requireScope(response, requestId, principal, 'flags.read'))
            return
        if (!this.requireFeature(response, requestId, 'flags')) return
        const parsedBody = await this.parseJsonBody(
            request,
            response,
            requestId
        )
        if (!parsedBody.ok) return
        const parsed = runtimeFlagEvaluateBatchInputSchema.safeParse(
            parsedBody.body
        )
        if (!parsed.success) {
            this.sendInvalid(
                response,
                requestId,
                'Invalid flag batch evaluation request',
                'invalid_evaluate_batch_input'
            )
            return
        }
        const input = parsed.data
        const idempotencyKey = headerValue(
            request.headers,
            'idempotency-key'
        )?.trim()
        const bodyHash = hashJson(parsedBody.body)
        if (
            this.handleMutationIdempotency(
                response,
                requestId,
                'flags.evaluateBatch',
                idempotencyKey,
                bodyHash
            )
        )
            return
        const headerSubject = headerValue(
            request.headers,
            'x-deployer-subject-id'
        )
        const subjectId = input.subjectId ?? headerSubject ?? null
        const results = input.items.map((item, index) => {
            if (!runtimeFlagKeySchema.safeParse(item.key).success) {
                return {
                    index,
                    key: item.key,
                    ok: false,
                    error: {
                        code: 'INVALID_ARGUMENT',
                        reason: 'invalid_flag_key',
                        message: `Invalid flag key: ${item.key}`,
                    },
                }
            }
            return {
                index,
                key: item.key,
                ok: true,
                evaluation: evaluateFlagFixture({
                    key: item.key,
                    fallback: item.fallback,
                    subjectId: item.subjectId ?? subjectId ?? undefined,
                }),
            }
        })
        const output = {
            etag: FLAG_SNAPSHOT.etag,
            version: FLAG_SNAPSHOT.version,
            generatedAt: FIXED_GENERATED_AT,
            subjectId,
            results,
        }
        this.storeMutationIdempotency(
            'flags.evaluateBatch',
            idempotencyKey,
            bodyHash,
            output
        )
        this.sendJson(response, 200, output)
    }

    private sendJson(
        response: ServerResponse,
        status: number,
        body: unknown
    ): void {
        if (response.headersSent) return
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(body))
    }

    private sendError(
        response: ServerResponse,
        requestId: string,
        error: ErrorPayload
    ): void {
        if (response.headersSent) {
            if (!response.writableEnded) response.end()
            return
        }
        if (error.headers !== undefined) {
            for (const [name, value] of Object.entries(error.headers)) {
                response.setHeader(name, value)
            }
            if (error.headers.connection?.toLowerCase() === 'close') {
                response.shouldKeepAlive = false
            }
        }
        const body: Record<string, unknown> = {
            code: error.code,
            message: error.message,
            requestId,
        }
        if (error.reason !== undefined) body.reason = error.reason
        if (error.retryable !== undefined) body.retryable = error.retryable
        if (error.retryAfterMs !== undefined)
            body.retryAfterMs = error.retryAfterMs
        if (error.minVersion !== undefined) body.minVersion = error.minVersion
        if (error.maxVersion !== undefined) body.maxVersion = error.maxVersion
        if (error.actualVersion !== undefined)
            body.actualVersion = error.actualVersion
        if (error.details !== undefined) body.details = error.details
        this.sendJson(response, error.status, body)
    }
}

export { LOG_LINES, PAGE_ITEMS, SERVICES }
