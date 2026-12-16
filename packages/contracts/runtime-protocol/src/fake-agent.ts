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
    RUNTIME_EVENT_PAYLOAD_MAX_BYTES,
    RUNTIME_HEALTH_REPORT_MAX_BYTES,
    RUNTIME_HEALTH_SUPPORTED_RUNNERS,
    RUNTIME_JOB_PAYLOAD_MAX_BYTES,
    RUNTIME_LOG_EMIT_MAX_BYTES,
    RUNTIME_LOG_FIELDS_MAX_BYTES,
    RUNTIME_LOG_MESSAGE_MAX_BYTES,
    accessLogQuerySchema,
    compareRuntimeEventCursors,
    decodeRuntimeEventCursor,
    encodeRuntimeEventCursor,
    peerAssertionMintInputSchema,
    peerAssertionVerifyInputSchema,
    runtimeDatabaseBranchCreateInputSchema,
    runtimeDatabaseBranchesListQuerySchema,
    runtimeDatabaseConnectionHelperQuerySchema,
    runtimeDatabaseRotateInputSchema,
    runtimeEventPublishInputSchema,
    runtimeFlagEvaluateInputSchema,
    runtimeHealthReportInputSchema,
    runtimeJobsListQuerySchema,
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeLifecycleStreamQuerySchema,
    runtimeLogEmitInputSchema,
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessTaskInputSchema,
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleUpdateInputSchema,
    runtimeSecretReadInputSchema,
    runtimeSecretRotateInputSchema,
    runtimeSecretsListQuerySchema,
    runtimeStorageCredentialRedeemInputSchema,
    runtimeStoragePresignInputSchema,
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
        const events = [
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
        this.sendJson(response, 200, {
            serviceId: principal.serviceId,
            window: query.window,
            from,
            to: FIXED_GENERATED_AT,
            generatedAt: FIXED_GENERATED_AT,
            totalRequests: events.length,
            sampleCount: events.length,
            truncated: false,
            nextCursor: null,
            statusClasses: {
                '1xx': 0,
                '2xx': 1,
                '3xx': 0,
                '4xx': 0,
                '5xx': 0,
            },
            hostnames: [{ hostname: 'api.example.com', requests: 1 }],
            paths: [{ path: '/api/orders', requests: 1 }],
            latency: {
                count: 1,
                avgMs: 12,
                p50Ms: 12,
                p95Ms: 12,
                maxMs: 12,
                buckets: latencyBuckets,
            },
            events: events.slice(0, query.limit),
        })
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
        action: 'stop' | 'restart'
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
        } else {
            process.status = 'running'
            process.stoppedAt = null
            process.exitCode = null
            process.lastError = null
            process.restartCount = Number(process.restartCount ?? 0) + 1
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
        const baseQuota = {
            source: 'runtime_defaults' as const,
            requestWindowMs: 60_000,
            requestMax: 120,
            mutationWindowMs: 60_000,
            mutationMax: 30,
            maxConcurrency: 8,
            maxStreams: 2,
        }
        if (
            headerValue(request.headers, 'x-deployer-test-case') ===
            'no-samples'
        ) {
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
                used: { requests: 5, mutations: 1 },
                remaining: { requests: 115, mutations: 29 },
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
