import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import {
    createServer,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { OpenAPIHandler } from '@orpc/openapi/node'
import { implement, withEventMeta } from '@orpc/server'

import {
    RUNTIME_EVENT_PAYLOAD_MAX_BYTES,
    RUNTIME_ETAG_HEADER,
    RUNTIME_HEALTH_REPORT_MAX_BYTES,
    RUNTIME_HEALTH_SUPPORTED_RUNNERS,
    RUNTIME_IF_MODIFIED_SINCE_HEADER,
    RUNTIME_IF_NONE_MATCH_HEADER,
    RUNTIME_JOB_PAYLOAD_MAX_BYTES,
    RUNTIME_LAST_MODIFIED_HEADER,
    RUNTIME_LOG_EMIT_MAX_BYTES,
    RUNTIME_LOG_FIELDS_MAX_BYTES,
    RUNTIME_LOG_MESSAGE_MAX_BYTES,
    RUNTIME_METRIC_EMIT_MAX_BYTES,
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_SERVED_FEATURES,
    RUNTIME_USAGE_QUOTA_DEFAULTS,
    ACCESS_LOG_WINDOW_MS,
    accessLogQuerySchema,
    compareRuntimeEventCursors,
    decodeRuntimeMetricCursor,
    encodeRuntimeMetricCursor,
    evaluateConditionalNotModified,
    isOpaqueWatchCursorId,
    peerAssertionMintInputSchema,
    peerAssertionVerifyInputSchema,
    runtimeAccessLogRouterContract,
    runtimePeerContract,
    decodeRuntimeEventCursor,
    encodeRuntimeEventCursor,
    runtimeConfigContract,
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
    runtimeMetricsCollectorsContract,
    runtimeDatabaseBranchCreateInputSchema,
    runtimeDatabaseConnectionDeliveryQuerySchema,
    runtimeDatabaseCredentialLeaseInputSchema,
    runtimeDatabaseCredentialRedeemInputSchema,
    runtimeDatabaseCredentialRevokeInputSchema,
    runtimeDatabaseCredentialsListQuerySchema,
    runtimeDatabasesContract,
    runtimeDiscoveryContract,
    runtimeEventsContract,
    runtimeEventPublishInputSchema,
    runtimeFlagsContract,
    runtimeHealthContract,
    runtimeHealthReportInputSchema,
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeJobsContract,
    runtimeJobsListQuerySchema,
    runtimeLifecycleStreamQuerySchema,
    runtimeLogEmitInputSchema,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
    runtimePlatformSecretBindingsContract,
    runtimePlatformSecretBindingsListQuerySchema,
    runtimeProcessesContract,
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessPolicyUpdateInputSchema,
    runtimeProcessSignalSchema,
    runtimeProcessTaskInputSchema,
    runtimeAppHostnameAddInputSchema,
    runtimeAppHostnameParamsSchema,
    runtimeAppPortAllocateInputSchema,
    runtimeAppPortExposeInputSchema,
    runtimeAppPortPublicationParamsSchema,
    runtimeCdnContract,
    runtimeCdnPurgeCreateInputSchema,
    runtimeCdnPurgeListQuerySchema,
    runtimeCdnPurgeParamsSchema,
    runtimeGatewayContract,
    runtimeGatewayRevokeInputSchema,
    runtimeGatewayTokenExchangeInputSchema,
    runtimeNetworkContract,
    runtimeSidecarsContract,
    runtimeSidecarCreateInputSchema,
    runtimeSidecarLogsQuerySchema,
    runtimeSidecarParamsSchema,
    runtimeWebhooksContract,
    runtimeWebhookEndpointCreateInputSchema,
    runtimeWebhookEndpointParamsSchema,
    runtimeWebhookEndpointRotateSecretInputSchema,
    runtimeWebhookInboundDeliveriesQuerySchema,
    runtimeWebhookOutboundDeliveriesQuerySchema,
    runtimeWebhookSubscriptionCreateInputSchema,
    runtimeWebhookSubscriptionParamsSchema,
    runtimeSchedulesContract,
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleUpdateInputSchema,
    runtimeSecretBindingResolveInputSchema,
    runtimeSecretBindInputSchema,
    runtimeSecretReadInputSchema,
    runtimeSecretRevokeInputSchema,
    runtimeSecretRotateInputSchema,
    runtimeSecretWriteInputSchema,
    runtimeSecretsContract,
    runtimeStepUpIssueInputSchema,
    runtimeStorageContract,
    runtimeStorageCredentialRedeemInputSchema,
    runtimeStorageFreeSpaceQuerySchema,
    runtimeStoragePresignInputSchema,
    runtimeUsageContract,
    runtimeVolumeBackupCreateInputSchema,
    runtimeVolumeBackupIdParamsSchema,
    runtimeVolumeBackupListQuerySchema,
    runtimeVolumeBackupRestoreInputSchema,
    runtimeVolumeBackupsContract,
    runtimeVolumeSnapshotBackupInputSchema,
    runtimeVolumeSnapshotOperationIdParamsSchema,
    runtimeVolumeSnapshotRestoreInputSchema,
    runtimeVolumeSnapshotsContract,
    runtimeVolumeSnapshotsListQuerySchema,
} from '@deployer/runtime-app-contracts'

import { runtimeAppContract } from '../contract'

import type {
    RuntimeConfigSnapshot,
    RuntimeConfigWatchEvent,
    RuntimeDeployment,
    RuntimeEffectivePolicySummary,
    RuntimeFeature,
    RuntimeFlagEvaluation,
    RuntimeFlagEvaluateInput,
    RuntimeFlagKind,
    RuntimeFlagSnapshot,
    RuntimeFlagSnapshotEntry,
    RuntimeFlagWatchEvent,
    RuntimeLogLine,
    RuntimeLogTailLine,
    RuntimeLogsPage,
    RuntimeQuotaSummary,
    RuntimeSecretMetadata,
} from '../public-types'

type FakeWhoami = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly node: string
    readonly scopes: string[]
    readonly protocolVersion: 1
    readonly organizationId?: string
    readonly environmentId?: string
    readonly gen?: number
    readonly exp?: number
    readonly jti?: string
    readonly aud?: 'deployer-runtime'
    readonly nodes?: string[]
    readonly features?: RuntimeFeature[]
    readonly effectivePolicy?: RuntimeEffectivePolicySummary
    readonly quota?: RuntimeQuotaSummary
}

type FakeInfo = {
    readonly protocolVersion: 1
    readonly minProtocolVersion: 1
    readonly maxProtocolVersion: 1
    readonly features: RuntimeFeature[]
}

type FakeService = {
    readonly name: string
    readonly endpoint: string
    readonly healthy: boolean
    readonly replicas: number
    readonly deploymentId: string | null
}

const DEFAULT_TOKEN = 'test-token'

const CANONICAL_STATUS: Record<string, number> = {
    INVALID_ARGUMENT: 400,
    UNAUTHENTICATED: 401,
    PERMISSION_DENIED: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    FAILED_PRECONDITION: 412,
    RESOURCE_EXHAUSTED: 429,
    UNAVAILABLE: 503,
    DEADLINE_EXCEEDED: 504,
    INTERNAL: 500,
    ABORTED: 408,
}

const ERROR_STATUS_MAP: Record<string, number> = {
    ...CANONICAL_STATUS,
    BAD_REQUEST: 400,
    VALIDATION_ERROR: 400,
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    PRECONDITION_FAILED: 412,
    TOO_MANY_REQUESTS: 429,
    PAYLOAD_TOO_LARGE: 413,
    BAD_GATEWAY: 503,
    SERVICE_UNAVAILABLE: 503,
    GATEWAY_TIMEOUT: 504,
    REQUEST_TIMEOUT: 504,
    INTERNAL_SERVER_ERROR: 500,
    CLIENT_CLOSED_REQUEST: 408,
}

const WIRE_CODE: Record<string, string> = {
    BAD_REQUEST: 'INVALID_ARGUMENT',
    VALIDATION_ERROR: 'INVALID_ARGUMENT',
    UNAUTHORIZED: 'UNAUTHENTICATED',
    FORBIDDEN: 'PERMISSION_DENIED',
    PRECONDITION_FAILED: 'FAILED_PRECONDITION',
    TOO_MANY_REQUESTS: 'RESOURCE_EXHAUSTED',
    PAYLOAD_TOO_LARGE: 'RESOURCE_EXHAUSTED',
    BAD_GATEWAY: 'UNAVAILABLE',
    SERVICE_UNAVAILABLE: 'UNAVAILABLE',
    GATEWAY_TIMEOUT: 'DEADLINE_EXCEEDED',
    REQUEST_TIMEOUT: 'DEADLINE_EXCEEDED',
    INTERNAL_SERVER_ERROR: 'INTERNAL',
    CLIENT_CLOSED_REQUEST: 'ABORTED',
}

const DEFAULT_ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const DEFAULT_ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000002'

const CONFORMANCE_RUNTIME_POLICY_QUOTA: RuntimeQuotaSummary = {
    source: 'runtime_policy',
    requestWindowMs: 60_000,
    requestMax: 10,
    mutationWindowMs: 60_000,
    mutationMax: 5,
    maxConcurrency: 3,
    maxStreams: 1,
    policyId: 'policy_conformance_1',
    scopeKind: 'workload',
    scopeRef: 'wl_conformance',
    revision: 2,
    fetchedAt: '2026-01-01T00:00:00.000Z',
    leaseRetryAfterMs: 500,
}

// Defaults mirror the frozen conformance fixtures so protocol vectors can
// run against this fake agent without special-casing their expected payloads.
const DEFAULT_WHOAMI: FakeWhoami = {
    workloadId: 'wl_conformance',
    serviceId: 'svc_conformance',
    deploymentId: 'dep_conformance',
    projectId: 'prj_conformance',
    environment: 'test',
    node: 'node_conformance',
    scopes: ['identity', 'discovery', 'logs.read'],
    protocolVersion: 1,
    organizationId: DEFAULT_ORGANIZATION_ID,
    environmentId: DEFAULT_ENVIRONMENT_ID,
    gen: 1,
    exp: 1_900_000_000,
    jti: 'cred_conformance_1',
    aud: 'deployer-runtime',
    nodes: ['node_conformance'],
    features: [...RUNTIME_SERVED_FEATURES],
    effectivePolicy: {
        allowedFeatures: [...RUNTIME_SERVED_FEATURES],
        deniedProcedures: [],
        allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
        scopeKind: 'workload',
        scopeRef: 'wl_conformance',
        revision: 1,
    },
    quota: { ...RUNTIME_USAGE_QUOTA_DEFAULTS },
}

const DEFAULT_CONFIG_SNAPSHOT: RuntimeConfigSnapshot = {
    revision: 'rev_conformance_1',
    etag: 'cfg_conformance_1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    env: { DEPLOYER_ENV: 'test' },
    settings: { logLevel: 'info' },
    redactedKeys: ['DATABASE_URL'],
}

const DEFAULT_CONFIG_WATCH_EVENT: RuntimeConfigWatchEvent = {
    revision: DEFAULT_CONFIG_SNAPSHOT.revision,
    etag: DEFAULT_CONFIG_SNAPSHOT.etag,
    updatedAt: DEFAULT_CONFIG_SNAPSHOT.updatedAt,
    changedKeys: ['logLevel'],
    env: DEFAULT_CONFIG_SNAPSHOT.env,
    settings: DEFAULT_CONFIG_SNAPSHOT.settings,
    redactedKeys: DEFAULT_CONFIG_SNAPSHOT.redactedKeys,
}

const DEFAULT_FLAGS: RuntimeFlagSnapshotEntry[] = [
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

const DEFAULT_FLAG_SNAPSHOT: RuntimeFlagSnapshot = {
    version: 'flags_conformance_1',
    etag: 'flags_conformance_1',
    generatedAt: '2026-01-01T00:00:00.000Z',
    subjectId: null,
    flags: DEFAULT_FLAGS,
}

const DEFAULT_FLAG_WATCH_EVENT: RuntimeFlagWatchEvent = {
    version: DEFAULT_FLAG_SNAPSHOT.version,
    etag: DEFAULT_FLAG_SNAPSHOT.etag,
    generatedAt: DEFAULT_FLAG_SNAPSHOT.generatedAt,
    subjectId: DEFAULT_FLAG_SNAPSHOT.subjectId,
    changedKeys: ['checkout.new'],
    flags: DEFAULT_FLAGS,
}

function flagKindOf(value: unknown): RuntimeFlagKind | null {
    if (typeof value === 'boolean') return 'boolean'
    if (typeof value === 'string') return 'string'
    if (typeof value === 'number' && Number.isFinite(value)) return 'number'
    if (Array.isArray(value)) return 'json'
    if (typeof value === 'object' && value !== null) return 'json'
    return null
}

function evaluateFlag(
    flags: readonly RuntimeFlagSnapshotEntry[],
    input: RuntimeFlagEvaluateInput,
    headerSubjectId: string | undefined
): RuntimeFlagEvaluation {
    const fallbackKind = flagKindOf(input.fallback) ?? 'string'
    const flag = flags.find((candidate) => candidate.key === input.key)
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
        const subjectId = input.subjectId ?? headerSubjectId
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

const DEFAULT_SERVICES: readonly FakeService[] = [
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
]

const DEFAULT_LOG_LINES: readonly RuntimeLogLine[] = [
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
]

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

function headerValue(
    headers: IncomingHttpHeaders,
    name: string
): string | undefined {
    const raw = headers[name]
    if (Array.isArray(raw)) return raw[0]
    return raw
}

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

function tailFields(line: {
    readonly containerId: string
    readonly containerName: string
}): Record<string, unknown> {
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
    line: RuntimeLogLine,
    index: number,
    mode: RuntimeLogTailLine['format']
): RuntimeLogTailLine {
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

const CONFORMANCE_DATABASE_ID = '00000000-0000-4000-8000-0000000000d1'
const CONFORMANCE_BRANCH_SEED_ID = '00000000-0000-4000-8000-0000000000b1'
const CONFORMANCE_STORAGE_BUCKET_ID = 'bkt_conformance'
const CONFORMANCE_STORAGE_OBJECT_ENDPOINT = 'https://s3.example.test'
const CONFORMANCE_STORAGE_CREDENTIAL_REF = 'storage-bucket:bkt_conformance'
const CONFORMANCE_PLATFORM_SECRET_REF = 'platform-secret:BILLING_KEY'

const CONFORMANCE_SECRET_METADATA: readonly RuntimeSecretMetadata[] = [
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
] as const

function conformanceDatabaseBinding(
    principal: FakeWhoami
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
    principal: FakeWhoami,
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

const CONFORMANCE_PROCESS_ID = '00000000-0000-4000-8000-0000000000f1'
const CONFORMANCE_TASK_ID = '00000000-0000-4000-8000-0000000000f2'
const CONFORMANCE_JOB_ID = '00000000-0000-4000-8000-0000000000f3'
const CONFORMANCE_SCHEDULE_ID = '00000000-0000-4000-8000-0000000000f4'
const CONFORMANCE_SCHEDULE_RUN_ID = '00000000-0000-4000-8000-0000000000f5'
const CONFORMANCE_QUEUED_JOB_ID = '00000000-0000-4000-8000-0000000000f7'
const CONFORMANCE_DELETABLE_SCHEDULE_ID = '00000000-0000-4000-8000-0000000000f8'
const CONFORMANCE_IMAGE_DIGEST = `sha256:${'a'.repeat(64)}`
const CONFORMANCE_IMAGE = `ghcr.io/deployer/conformance@${CONFORMANCE_IMAGE_DIGEST}`
const CONFORMANCE_LOG_CONFIG = {
    driver: 'json-file',
    maxSize: '10m',
    maxFile: 5,
} as const
const UUID_PATTERN =
    /^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/u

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

function hashJson(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function conformanceProcess(
    principal: FakeWhoami,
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
            'deployer.managed-by': 'runtime',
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

const CONFORMANCE_HARDENING_MANUAL_PATH =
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
    principal: FakeWhoami,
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
    principal: FakeWhoami,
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
    principal: FakeWhoami,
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
    principal: FakeWhoami,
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

function seedLifecycleEvents(principal: FakeWhoami): Record<string, unknown>[] {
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

type LogHistoryLine = {
    readonly id: string
    readonly at: string
    readonly receivedAt: string
    readonly level: 'debug' | 'info' | 'warn' | 'error'
    readonly stream: 'stdout' | 'stderr'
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

const HISTORY_LINES: readonly LogHistoryLine[] = [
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
]

const LIVE_LINE: LogHistoryLine = {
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
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
    try {
        const parsed: unknown = JSON.parse(raw)
        return isRecord(parsed) ? parsed : undefined
    } catch {
        return undefined
    }
}

function jsonFieldEqual(left: unknown, right: unknown): boolean {
    return JSON.stringify(left) === JSON.stringify(right)
}

function bodyHash(raw: string): string {
    return createHash('sha256').update(raw).digest('hex')
}

async function readRequestBody(request: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = []
    for await (const chunk of request as AsyncIterable<Buffer | string>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks).toString('utf8')
}

function healthSeedReport(principal: FakeWhoami): Record<string, unknown> {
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

type BuiltinToken =
    | {
          readonly kind: 'principal'
          readonly scopes: readonly string[]
          readonly organizationId?: string
          readonly environmentId?: string
      }
    | { readonly kind: 'reject'; readonly reason: string }

const FULL_APP_SCOPES = [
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
] as const

const BUILTIN_TOKENS: Readonly<Record<string, BuiltinToken>> = {
    'test-token': {
        kind: 'principal',
        scopes: ['identity', 'discovery', 'logs.read'],
    },
    tok_valid: {
        kind: 'principal',
        scopes: ['identity', 'discovery', 'logs.read'],
    },
    tok_limited: { kind: 'principal', scopes: ['identity'] },
    tok_app_full: {
        kind: 'principal',
        scopes: FULL_APP_SCOPES,
        organizationId: DEFAULT_ORGANIZATION_ID,
        environmentId: DEFAULT_ENVIRONMENT_ID,
    },
    tok_g01: {
        kind: 'principal',
        scopes: FULL_APP_SCOPES,
        organizationId: DEFAULT_ORGANIZATION_ID,
        environmentId: DEFAULT_ENVIRONMENT_ID,
    },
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

export type FakeStreamFault = {
    /** Never send any frame; keep the connection open until aborted. */
    readonly silent?: boolean
    /** Send this many matching lines, then destroy the connection. */
    readonly dropAfterEvents?: number
}

export type FakeRuntimeAgentOptions = {
    /** Explicit socket path; its parent directory must exist. */
    readonly socketPath?: string
    /** Expected bearer token; `null` disables the auth check. */
    readonly token?: string | null
    /** Features advertised by `meta.info` (default identity, discovery, logs). */
    readonly features?: readonly RuntimeFeature[]
    /** Feature names whose procedures answer 412 FAILED_PRECONDITION. */
    readonly rejectFeatures?: readonly string[]
    /** Version range enforced by the transport; defaults to 1..1. */
    readonly protocol?: {
        readonly minVersion?: number
        readonly maxVersion?: number
        readonly enforce?: boolean
    }
    readonly whoami?: Partial<FakeWhoami>
    readonly services?: readonly FakeService[]
    readonly logLines?: readonly RuntimeLogLine[]
    /** Body-size limit in bytes; defaults to the protocol's 16 MiB. */
    readonly bodyLimitBytes?: number
    /** Per stream connection fault script, indexed by stream attempt. */
    readonly streamFaults?: readonly FakeStreamFault[]
    /** Simulated extra latency for every request handler (milliseconds). */
    readonly delayMs?: number
    readonly deployment?: Partial<RuntimeDeployment>
    readonly configSnapshot?: RuntimeConfigSnapshot
    readonly configWatchEvents?: readonly RuntimeConfigWatchEvent[]
    readonly flagSnapshot?: RuntimeFlagSnapshot
    readonly flagWatchEvents?: readonly RuntimeFlagWatchEvent[]
}

export type FakeAgentRequest = {
    readonly method: string
    readonly url: string
    readonly headers: IncomingHttpHeaders
}

export class FakeAgentUnavailableError extends Error {
    readonly code = 'FAKE_AGENT_UNAVAILABLE'
    readonly socketPath: string

    constructor(socketPath: string, message?: string) {
        super(
            message ??
                `The fake runtime agent cannot bind "${socketPath}": its parent directory does not exist.`
        )
        this.name = 'FakeAgentUnavailableError'
        this.socketPath = socketPath
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function canonicalCode(raw: string): string {
    if (raw in CANONICAL_STATUS) return raw
    return WIRE_CODE[raw] ?? raw
}

function encodeCanonicalError(error: {
    readonly code: unknown
    readonly message: string
    readonly data?: unknown
}): Record<string, unknown> {
    const rawCode = String(error.code)
    const code = canonicalCode(rawCode)
    const data = isRecord(error.data) ? error.data : undefined
    const details = isRecord(data?.details) ? data.details : undefined
    const detailsRecord = isRecord(data) ? data : undefined
    return {
        code,
        message: error.message,
        ...(typeof data?.requestId === 'string'
            ? { requestId: data.requestId }
            : detailsRecord?.requestId !== undefined &&
                typeof detailsRecord.requestId === 'string'
              ? { requestId: detailsRecord.requestId }
              : {}),
        ...(data?.reason !== undefined && typeof data.reason === 'string'
            ? { reason: data.reason }
            : {}),
        ...(typeof data?.retryable === 'boolean'
            ? { retryable: data.retryable }
            : {}),
        ...(typeof data?.retryAfterMs === 'number'
            ? { retryAfterMs: data.retryAfterMs }
            : {}),
        ...(details === undefined ? {} : { details }),
        ...(error.data === undefined ? {} : { data: error.data }),
    }
}

function waitForAbort(signal: AbortSignal | undefined): Promise<void> {
    if (signal === undefined) return new Promise<void>(() => undefined)
    if (signal.aborted) return Promise.resolve()
    return new Promise<void>((resolve) => {
        signal.addEventListener(
            'abort',
            () => {
                resolve()
            },
            { once: true }
        )
    })
}

function writeJson(
    response: import('node:http').ServerResponse,
    status: number,
    body: unknown
): void {
    const text = JSON.stringify(body)
    response.writeHead(status, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(text, 'utf8')),
    })
    response.end(text)
}

/**
 * A fake runtime agent that is real on the wire: a `node:http` server on a
 * Unix socket serving the real `runtimeAppContract` through `OpenAPIHandler`.
 *
 * The fake implements the protocol v1 transport rules itself (version header
 * and 426, bearer auth, body limit, canonical error envelope, SSE stream with
 * cursor/`Last-Event-ID` resume) so SDK tests exercise sockets and framing, not
 * a mocked fetch.
 */
export class FakeRuntimeAgent {
    readonly socketPath: string
    readonly token: string | null
    readonly requests: FakeAgentRequest[]
    private readonly server: Server
    private readonly directory: string | undefined
    private closed = false
    private closePromise: Promise<void> | undefined

    private constructor(
        socketPath: string,
        token: string | null,
        server: Server,
        directory: string | undefined,
        requests: FakeAgentRequest[]
    ) {
        this.socketPath = socketPath
        this.token = token
        this.server = server
        this.directory = directory
        this.requests = requests
    }

    static async start(
        options: FakeRuntimeAgentOptions = {}
    ): Promise<FakeRuntimeAgent> {
        let directory: string | undefined
        let socketPath: string
        if (options.socketPath !== undefined) {
            socketPath = options.socketPath
            if (!existsSync(dirname(socketPath))) {
                throw new FakeAgentUnavailableError(socketPath)
            }
            if (existsSync(socketPath)) {
                rmSync(socketPath, { force: true })
            }
        } else {
            directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-agent-'))
            socketPath = join(directory, 'runtime.sock')
        }

        const token =
            options.token === undefined ? DEFAULT_TOKEN : options.token
        const allowBuiltinTokens = options.token === undefined
        const features: readonly RuntimeFeature[] = options.features ?? [
            ...RUNTIME_SERVED_FEATURES,
        ]
        const rejectFeatures = new Set(options.rejectFeatures ?? [])
        const protocol = {
            minVersion: options.protocol?.minVersion ?? 1,
            maxVersion: options.protocol?.maxVersion ?? 1,
            enforce: options.protocol?.enforce ?? true,
        }
        const whoami: FakeWhoami = {
            ...DEFAULT_WHOAMI,
            ...options.whoami,
            features: options.whoami?.features ?? [...features],
            effectivePolicy: options.whoami?.effectivePolicy ?? {
                allowedFeatures: [...features],
                deniedProcedures: [],
                allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
                scopeKind: 'workload',
                scopeRef:
                    options.whoami?.workloadId ?? DEFAULT_WHOAMI.workloadId,
                revision: 1,
            },
            quota: options.whoami?.quota ?? {
                ...RUNTIME_USAGE_QUOTA_DEFAULTS,
            },
            protocolVersion: 1,
        }
        const quotaSummaryFor = (
            testCase: string | undefined
        ): RuntimeQuotaSummary =>
            testCase === 'runtime-policy'
                ? CONFORMANCE_RUNTIME_POLICY_QUOTA
                : (whoami.quota ?? { ...RUNTIME_USAGE_QUOTA_DEFAULTS })
        const services = options.services ?? DEFAULT_SERVICES
        const logLines = options.logLines ?? DEFAULT_LOG_LINES
        const configSnapshot = options.configSnapshot ?? DEFAULT_CONFIG_SNAPSHOT
        const configWatchEvents = options.configWatchEvents ?? [
            DEFAULT_CONFIG_WATCH_EVENT,
        ]
        const flagSnapshot = options.flagSnapshot ?? DEFAULT_FLAG_SNAPSHOT
        const flagWatchEvents = options.flagWatchEvents ?? [
            DEFAULT_FLAG_WATCH_EVENT,
        ]
        let scrapeConfig = defaultScrapeConfig()
        const collectorsState = conformanceCollectors()
        const lastConfigEvent =
            configWatchEvents[configWatchEvents.length - 1] ??
            DEFAULT_CONFIG_WATCH_EVENT
        const configHistoryEvents = [
            {
                revision: 'rev_conformance_0',
                etag: 'cfg_conformance_0',
                updatedAt: '2025-12-31T00:00:00.000Z',
                changedKeys: ['LOG_LEVEL'],
                env: { ...configSnapshot.env },
                settings: { ...configSnapshot.settings },
                redactedKeys: [...configSnapshot.redactedKeys],
                sequence: 1,
                cursor: 'wcur_config_0001',
                lastModified: '2025-12-31T00:00:00.000Z',
            },
            {
                ...lastConfigEvent,
                sequence: 2,
                cursor: 'wcur_config_0002',
                lastModified: configSnapshot.updatedAt,
            },
        ]
        const lastFlagEvent =
            flagWatchEvents[flagWatchEvents.length - 1] ??
            DEFAULT_FLAG_WATCH_EVENT
        const flagHistoryEvents = [
            {
                ...DEFAULT_FLAG_WATCH_EVENT,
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
                ...lastFlagEvent,
                sequence: 2,
                cursor: 'wcur_flags_0002',
                lastModified: flagSnapshot.generatedAt,
            },
        ]
        const bodyLimitBytes = options.bodyLimitBytes ?? 16 * 1024 * 1024
        const delayMs = options.delayMs ?? 0
        let streamConnections = 0
        let emittedLogCounter = 0
        const emittedLogs: LogHistoryLine[] = []
        const logsEmitIdempotency = new Map<
            string,
            { readonly hash: string; readonly response: unknown }
        >()
        const healthReports: Record<string, unknown>[] = []
        let healthCounter = 1
        const healthReportIdempotency = new Map<
            string,
            { readonly hash: string; readonly response: unknown }
        >()
        const processes = new Map<string, Record<string, unknown>>()
        let processPolicy = conformanceProcessPolicy()
        let processSequence = 0x110
        let execSequence = 0x610
        const tasks = new Map<string, Record<string, unknown>>()
        let taskSequence = 0x210
        const jobs = new Map<string, Record<string, unknown>>()
        let jobSequence = 0x310
        const schedules = new Map<string, Record<string, unknown>>()
        let scheduleSequence = 0x410
        const scheduleRuns = new Map<string, Record<string, unknown>[]>()
        let runSequence = 0x510
        const eventsById = new Map<
            string,
            {
                readonly fingerprint: string
                readonly response: Record<string, unknown>
                readonly lifecycle: Record<string, unknown>
            }
        >()
        const lifecycleEvents: Record<string, unknown>[] = []
        let eventSequence = 0
        const mutationIdempotency = new Map<
            string,
            {
                readonly hash: string
                readonly response: Record<string, unknown>
            }
        >()
        const gatewaySessions = new Map<string, Record<string, unknown>>()
        const h04Hostnames = new Map<string, Record<string, unknown>>()
        let h04HostnameSequence = 0x912
        const h04Publications = new Map<string, Record<string, unknown>>()
        let h04PublicationSequence = 0x922
        const h04WebhookEndpoints = new Map<string, Record<string, unknown>>()
        let h04WebhookEndpointSequence = 0x933
        const h04WebhookSubscriptions = new Map<
            string,
            Record<string, unknown>
        >()
        let h04WebhookSubscriptionSequence = 0x942
        const h04CdnPurges = new Map<string, Record<string, unknown>>()
        let h04CdnPurgeSequence = 0x980
        const h04Sidecars = new Map<string, Record<string, unknown>>()
        let h04SidecarSequence = 0x9a3
        const nextUuid = (sequence: number): string =>
            `00000000-0000-4000-8000-${sequence.toString(16).padStart(12, '0')}`
        const seedProcess = conformanceProcess(whoami, {
            id: CONFORMANCE_PROCESS_ID,
            name: 'web',
            image: CONFORMANCE_IMAGE,
            imageDigest: CONFORMANCE_IMAGE_DIGEST,
            command: ['node', 'server.js'],
            ttlSeconds: 3600,
        })
        processes.set(CONFORMANCE_PROCESS_ID, seedProcess)
        tasks.set(
            CONFORMANCE_TASK_ID,
            conformanceTask(whoami, {
                taskId: CONFORMANCE_TASK_ID,
                command: ['node', 'task.js'],
                timeoutMs: 10_000,
                ttlSeconds: 600,
                maxOutputBytes: 65_536,
            })
        )
        jobs.set(
            CONFORMANCE_JOB_ID,
            conformanceJob(whoami, {
                id: CONFORMANCE_JOB_ID,
                name: 'conformance-job',
                status: 'completed',
                payload: { ok: true },
                result: { ok: true },
                completedAt: FIXED_GENERATED_AT,
            })
        )
        jobs.set(
            CONFORMANCE_QUEUED_JOB_ID,
            conformanceJob(whoami, {
                id: CONFORMANCE_QUEUED_JOB_ID,
                name: 'queued-job',
                status: 'queued',
                payload: { queued: true },
            })
        )
        schedules.set(
            CONFORMANCE_SCHEDULE_ID,
            conformanceSchedule(whoami, {
                id: CONFORMANCE_SCHEDULE_ID,
                name: 'conformance-nightly',
                description: 'Conformance schedule fixture',
                command: ['node', 'job.js'],
                lastRunAt: FIXED_GENERATED_AT,
                runCount: 1,
            })
        )
        schedules.set(
            CONFORMANCE_DELETABLE_SCHEDULE_ID,
            conformanceSchedule(whoami, {
                id: CONFORMANCE_DELETABLE_SCHEDULE_ID,
                name: 'conformance-deletable',
                command: ['true'],
            })
        )
        scheduleRuns.set(CONFORMANCE_SCHEDULE_ID, [
            conformanceScheduleRun(whoami, {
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
        const seededEvents = seedLifecycleEvents(whoami)
        for (const lifecycle of seededEvents) {
            lifecycleEvents.push(lifecycle)
            const eventId = String(lifecycle.eventId)
            const response = {
                eventId,
                type: String(lifecycle.type),
                category: String(lifecycle.category),
                accepted: true,
                replayed: false,
                publishedAt: String(lifecycle.publishedAt),
            }
            eventsById.set(eventId, {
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
        eventSequence = seededEvents.length
        const h04Principal = {
            ...whoami,
            scopes: [...FULL_APP_SCOPES],
            organizationId: whoami.organizationId ?? DEFAULT_ORGANIZATION_ID,
            environmentId: whoami.environmentId ?? DEFAULT_ENVIRONMENT_ID,
        }
        gatewaySessions.set(H04_GATEWAY_SESSION_ID, {
            sessionId: H04_GATEWAY_SESSION_ID,
            principalKind: 'workload',
            workloadId: h04Principal.workloadId,
            serviceId: h04Principal.serviceId,
            deploymentId: h04Principal.deploymentId,
            appInstanceId: null,
            appInstanceLabel: null,
            organizationId: h04Principal.organizationId,
            nodeId: h04Principal.node,
            audience: 'runtime-gateway',
            scopes: [...h04Principal.scopes],
            issuedAt: FIXED_GENERATED_AT,
            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, 900),
            jti: 'jti_conformance_session',
            revokedAt: null,
        })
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
        h04Hostnames.set(
            H04_HOSTNAME_SEED_PENDING_ID,
            hostnameRequest(
                H04_HOSTNAME_SEED_PENDING_ID,
                'app.conformance.example',
                'deployer-verify-conformance-token'
            )
        )
        h04Hostnames.set(
            H04_HOSTNAME_SEED_REMOVE_ID,
            hostnameRequest(
                H04_HOSTNAME_SEED_REMOVE_ID,
                'remove.conformance.example',
                'deployer-verify-conformance-remove'
            )
        )
        h04Publications.set(H04_PORT_SEED_PUBLICATION_ID, {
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
        })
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
        h04WebhookEndpoints.set(
            H04_WEBHOOK_SEED_ENDPOINT_ID,
            webhookEndpoint(
                H04_WEBHOOK_SEED_ENDPOINT_ID,
                'conformance-inbound',
                'whpub_conformance_inbound'
            )
        )
        h04WebhookEndpoints.set(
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
        h04WebhookSubscriptions.set(
            H04_WEBHOOK_SEED_SUBSCRIPTION_ID,
            webhookSubscription(
                H04_WEBHOOK_SEED_SUBSCRIPTION_ID,
                'conformance-outbound'
            )
        )
        h04WebhookSubscriptions.set(
            H04_WEBHOOK_SEED_DELETE_SUBSCRIPTION_ID,
            webhookSubscription(
                H04_WEBHOOK_SEED_DELETE_SUBSCRIPTION_ID,
                'conformance-outbound-deletable'
            )
        )
        h04CdnPurges.set(H04_CDN_SEED_PURGE_ID, {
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
        })
        const h04OwnershipLabels = {
            'deployer.managed-by': 'runtime',
            'deployer.service-id': h04Principal.serviceId,
            'deployer.deployment-id': h04Principal.deploymentId,
            'deployer.environment': h04Principal.environment,
            'deployer.workload-id': h04Principal.workloadId,
        }
        const sidecarSeed = (
            id: string,
            name: string,
            status: 'running' | 'stopped'
        ): Record<string, unknown> => ({
            id,
            serviceId: h04Principal.serviceId,
            deploymentId: h04Principal.deploymentId,
            environment: h04Principal.environment,
            workloadId: h04Principal.workloadId,
            nodeId: h04Principal.node,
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
            ownershipLabels: h04OwnershipLabels,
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
        h04Sidecars.set(
            H04_SIDECAR_SEED_ID,
            sidecarSeed(H04_SIDECAR_SEED_ID, 'conformance-sidecar', 'running')
        )
        h04Sidecars.set(
            H04_SIDECAR_SEED_REMOVE_ID,
            sidecarSeed(
                H04_SIDECAR_SEED_REMOVE_ID,
                'conformance-sidecar-remove',
                'stopped'
            )
        )
        const databaseBranches = new Map<string, Record<string, unknown>[]>()
        let branchSequence = 0xb1
        const branchStateKey = (context: unknown): string => {
            const token = (context as { readonly authToken?: string }).authToken
            return token ?? 'default'
        }
        const branchesFor = (
            context: unknown,
            principal: FakeWhoami
        ): Record<string, unknown>[] => {
            const key = branchStateKey(context)
            let branches = databaseBranches.get(key)
            if (branches === undefined) {
                branches = [
                    conformanceBranch(principal, {
                        id: CONFORMANCE_BRANCH_SEED_ID,
                        name: 'feature-seed',
                        expiresAt: '2026-01-03T00:00:00.000Z',
                    }),
                ]
                databaseBranches.set(key, branches)
            }
            return branches
        }
        const nextBranchId = (): string => {
            branchSequence += 1
            return `00000000-0000-4000-8000-${branchSequence.toString(16).padStart(12, '0')}`
        }
        const testCaseOf = (context: unknown): string | undefined =>
            (context as { readonly testCase?: string }).testCase
        const bodyOfInput = (input: unknown): Record<string, unknown> => {
            if (isRecord(input) && isRecord(input.body)) return input.body
            return isRecord(input) ? input : {}
        }
        const paramsOfInput = (input: unknown): Record<string, unknown> => {
            if (isRecord(input) && isRecord(input.params)) return input.params
            return isRecord(input) ? input : {}
        }
        const idempotencyKeyOf = (context: unknown): string | undefined => {
            const raw = (context as { readonly idempotencyKey?: unknown })
                .idempotencyKey
            return typeof raw === 'string' && raw.trim() !== ''
                ? raw.trim()
                : undefined
        }
        const requestIdOf = (context: unknown): string | undefined => {
            const raw = (context as { readonly requestId?: unknown }).requestId
            return typeof raw === 'string' && raw !== '' ? raw : undefined
        }
        const errorData = (
            context: unknown,
            statusCode: number,
            code: string,
            message: string,
            extra: Record<string, unknown> = {}
        ): Record<string, unknown> => {
            const requestId = requestIdOf(context)
            return {
                statusCode,
                code,
                message,
                orpcCode: code,
                ...(requestId === undefined ? {} : { requestId }),
                ...extra,
            }
        }
        const assertScope = (
            errors: {
                PERMISSION_DENIED(input: {
                    message: string
                    data: unknown
                }): Error
            },
            context: unknown,
            required: string
        ): void => {
            const scopes = (context as { readonly scopes?: readonly string[] })
                .scopes
            if (scopes === undefined || scopes.includes(required)) return
            const message = `Workload token lacks required scope: ${required}`
            throw errors.PERMISSION_DENIED({
                message,
                data: errorData(context, 403, 'PERMISSION_DENIED', message),
            })
        }

        const featureRefusal = (
            feature: RuntimeFeature
        ): {
            statusCode: number
            code: 'FAILED_PRECONDITION'
            message: string
            orpcCode: 'FAILED_PRECONDITION'
            details: {
                feature: RuntimeFeature
                supportedFeatures: readonly RuntimeFeature[]
            }
        } => ({
            statusCode: 412,
            code: 'FAILED_PRECONDITION',
            message: `Runtime feature "${feature}" is not available on this agent.`,
            orpcCode: 'FAILED_PRECONDITION',
            details: { feature, supportedFeatures: features },
        })

        const assertFeature = (
            errors: {
                FAILED_PRECONDITION(input: {
                    message: string
                    data: unknown
                }): Error
            },
            feature: RuntimeFeature
        ): void => {
            if (!rejectFeatures.has(feature)) return
            const data = featureRefusal(feature)
            throw errors.FAILED_PRECONDITION({
                message: data.message,
                data,
            })
        }
        type FailureErrors<K extends string> = Record<
            K,
            (input: { message: string; data: unknown }) => Error
        >
        function failWith<K extends string>(
            errors: FailureErrors<K>,
            code: K,
            context: unknown,
            statusCode: number,
            wireCode: string,
            message: string,
            reason: string,
            extra: Record<string, unknown> = {}
        ): never {
            throw errors[code]({
                message,
                data: errorData(context, statusCode, wireCode, message, {
                    reason,
                    ...extra,
                }),
            })
        }
        function failInvalid(
            errors: unknown,
            context: unknown,
            message: string,
            reason: string
        ): never {
            return failWith(
                errors as FailureErrors<'INVALID_ARGUMENT'>,
                'INVALID_ARGUMENT',
                context,
                400,
                'INVALID_ARGUMENT',
                message,
                reason
            )
        }
        function failNotFound(
            errors: unknown,
            context: unknown,
            message: string,
            reason: string
        ): never {
            return failWith(
                errors as FailureErrors<'NOT_FOUND'>,
                'NOT_FOUND',
                context,
                404,
                'NOT_FOUND',
                message,
                reason
            )
        }
        const queryOfInput = (input: unknown): Record<string, unknown> =>
            isRecord(input) && isRecord(input.query) ? input.query : {}
        const requestHeadersOf = (context: unknown): IncomingHttpHeaders =>
            (context as { readonly requestHeaders?: IncomingHttpHeaders })
                .requestHeaders ?? {}
        const contextSubjectId = (context: unknown): string | undefined => {
            const raw = (context as { readonly subjectId?: unknown }).subjectId
            return typeof raw === 'string' && raw.trim() !== ''
                ? raw.trim()
                : undefined
        }
        const setResponseHeader = (
            context: unknown,
            name: string,
            value: string
        ): void => {
            const response = (context as { readonly response?: ServerResponse })
                .response
            response?.setHeader(name, value)
        }
        const replayMutation = (
            errors: FailureErrors<'CONFLICT'>,
            context: unknown,
            namespace: string,
            hash: string
        ): Record<string, unknown> | undefined => {
            const key = idempotencyKeyOf(context)
            if (key === undefined) return undefined
            const existing = mutationIdempotency.get(`${namespace}:${key}`)
            if (existing === undefined) return undefined
            if (existing.hash !== hash) {
                failWith(
                    errors,
                    'CONFLICT',
                    context,
                    409,
                    'CONFLICT',
                    'Idempotency-Key was already used with a different request body',
                    'idempotency_conflict',
                    { retryable: false }
                )
            }
            return structuredClone(existing.response)
        }
        const rememberMutation = (
            context: unknown,
            namespace: string,
            hash: string,
            response: Record<string, unknown>
        ): void => {
            const key = idempotencyKeyOf(context)
            if (key === undefined) return
            mutationIdempotency.set(`${namespace}:${key}`, {
                hash,
                response: structuredClone(response),
            })
            while (mutationIdempotency.size > 256) {
                const oldest = mutationIdempotency.keys().next().value
                if (oldest === undefined) break
                mutationIdempotency.delete(oldest)
            }
        }
        function failPayloadTooLarge(
            errors: unknown,
            context: unknown,
            message: string
        ): never {
            return failWith(
                errors as FailureErrors<'PAYLOAD_TOO_LARGE'>,
                'PAYLOAD_TOO_LARGE',
                context,
                413,
                'RESOURCE_EXHAUSTED',
                message,
                'payload_too_large',
                { retryable: false }
            )
        }
        const sendError = (
            response: ServerResponse,
            requestId: string,
            status: number,
            code: string,
            message: string,
            reason?: string,
            extra: Record<string, unknown> = {}
        ): void => {
            writeJson(response, status, {
                code,
                message,
                requestId,
                ...(reason === undefined ? {} : { reason }),
                ...extra,
            })
        }
        const currentPrincipal = (
            principal: FakeWhoami | undefined
        ): FakeWhoami => principal ?? whoami

        const actionBodyOf = (input: unknown): Record<string, unknown> =>
            isRecord(input) && isRecord(input.body) ? input.body : {}

        const handleScheduleAction = (
            action: 'update' | 'pause' | 'resume' | 'runNow',
            input: unknown,
            rawErrors: unknown,
            context: unknown
        ): Record<string, unknown> => {
            const errors = rawErrors as FailureErrors<
                | 'INVALID_ARGUMENT'
                | 'NOT_FOUND'
                | 'CONFLICT'
                | 'FAILED_PRECONDITION'
                | 'RESOURCE_EXHAUSTED'
                | 'UNAVAILABLE'
            >
            const params = paramsOfInput(input)
            const rawId = params.scheduleId
            const scheduleId = decodePathSegment(
                typeof rawId === 'string'
                    ? rawId
                    : typeof rawId === 'number'
                      ? String(rawId)
                      : ''
            )
            if (scheduleId === undefined || !isUuid(scheduleId)) {
                failWith(
                    errors,
                    'INVALID_ARGUMENT',
                    context,
                    400,
                    'INVALID_ARGUMENT',
                    'Invalid schedule id',
                    'invalid_schedule_id'
                )
            }
            const body = actionBodyOf(input)
            const parsed =
                action === 'update'
                    ? runtimeScheduleUpdateInputSchema.safeParse(body)
                    : runtimeScheduleActionInputSchema.safeParse(body)
            if (!parsed.success) {
                failWith(
                    errors,
                    'INVALID_ARGUMENT',
                    context,
                    400,
                    'INVALID_ARGUMENT',
                    'Invalid schedule request',
                    'invalid_schedule_input'
                )
            }
            const hash = hashJson({ scheduleId, body: parsed.data })
            const namespace =
                action === 'update'
                    ? 'schedules.update'
                    : action === 'pause'
                      ? 'schedules.pause'
                      : action === 'resume'
                        ? 'schedules.resume'
                        : 'schedules.runNow'
            const replay = replayMutation(errors, context, namespace, hash)
            if (replay !== undefined) return replay
            const schedule = schedules.get(scheduleId)
            if (schedule === undefined) {
                failWith(
                    errors,
                    'NOT_FOUND',
                    context,
                    404,
                    'NOT_FOUND',
                    `Unknown schedule: ${scheduleId}`,
                    'schedule_not_found'
                )
            }
            const testCase = testCaseOf(context)
            if (testCase === 'row-version') {
                failWith(
                    errors,
                    'CONFLICT',
                    context,
                    409,
                    'CONFLICT',
                    'Schedule row version conflict',
                    'row_version_conflict',
                    {
                        retryable: false,
                        details: { currentRowVersion: schedule.rowVersion },
                    }
                )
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
                failWith(
                    errors,
                    'CONFLICT',
                    context,
                    409,
                    'CONFLICT',
                    'Schedule row version conflict',
                    'row_version_conflict',
                    {
                        retryable: false,
                        details: { currentRowVersion: schedule.rowVersion },
                    }
                )
            }
            if (
                actionInput.placement !== undefined &&
                actionInput.placement !== 'docker'
            ) {
                failWith(
                    errors,
                    'FAILED_PRECONDITION',
                    context,
                    412,
                    'FAILED_PRECONDITION',
                    `Schedule placement '${actionInput.placement}' is not supported by this runtime`,
                    'placement_unsupported',
                    {
                        retryable: false,
                        details: {
                            placement: actionInput.placement,
                            supportedPlacements: ['docker'],
                        },
                    }
                )
            }
            if (action === 'update') {
                if (actionInput.name !== undefined)
                    schedule.name = actionInput.name
                if (actionInput.description !== undefined)
                    schedule.description = actionInput.description
                if (actionInput.kind !== undefined)
                    schedule.kind = actionInput.kind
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
                rememberMutation(context, namespace, hash, schedule)
                return structuredClone(schedule)
            }
            if (action === 'pause') {
                schedule.enabled = false
                schedule.pausedAt = FIXED_GENERATED_AT
                schedule.rowVersion = Number(schedule.rowVersion) + 1
                schedule.updatedAt = FIXED_GENERATED_AT
                rememberMutation(context, namespace, hash, schedule)
                return structuredClone(schedule)
            }
            if (action === 'resume') {
                schedule.enabled = true
                schedule.pausedAt = null
                schedule.rowVersion = Number(schedule.rowVersion) + 1
                schedule.updatedAt = FIXED_GENERATED_AT
                rememberMutation(context, namespace, hash, schedule)
                return structuredClone(schedule)
            }
            const principal = currentPrincipal(
                (context as { readonly whoami?: FakeWhoami }).whoami
            )
            runSequence += 1
            const run = conformanceScheduleRun(principal, {
                id: nextUuid(runSequence),
                scheduleId,
                trigger: 'manual',
                actorType: 'workload',
                actorId: principal.workloadId,
                status: 'enqueued',
                scheduledFor: FIXED_GENERATED_AT,
            })
            const runs = scheduleRuns.get(scheduleId) ?? []
            runs.push(run)
            scheduleRuns.set(scheduleId, runs)
            schedule.runCount = Number(schedule.runCount ?? 0) + 1
            schedule.lastRunAt = FIXED_GENERATED_AT
            schedule.rowVersion = Number(schedule.rowVersion) + 1
            schedule.updatedAt = FIXED_GENERATED_AT
            rememberMutation(context, namespace, hash, run)
            return structuredClone(run)
        }

        const storagePresign = (
            method: 'GET' | 'PUT',
            input: unknown,
            errors: {
                INVALID_ARGUMENT(input: {
                    message: string
                    data: unknown
                }): Error
                UNAVAILABLE(input: { message: string; data: unknown }): Error
            },
            context: unknown
        ): {
            readonly url: string
            readonly method: 'GET' | 'PUT'
            readonly key: string
            readonly ttlSeconds: number
            readonly expiresAt: string
        } => {
            const parsed = runtimeStoragePresignInputSchema.safeParse(
                bodyOfInput(input)
            )
            if (!parsed.success) {
                const message = 'Invalid storage presign request'
                throw errors.INVALID_ARGUMENT({
                    message,
                    data: errorData(context, 400, 'INVALID_ARGUMENT', message, {
                        reason: 'invalid_presign_input',
                    }),
                })
            }
            const testCase = testCaseOf(context)
            if (testCase === 'unpaired' || testCase === 'outside-prefix') {
                const message =
                    'Storage key is outside the bound object-store prefix'
                throw errors.INVALID_ARGUMENT({
                    message,
                    data: errorData(context, 400, 'INVALID_ARGUMENT', message, {
                        reason: 'invalid_key',
                    }),
                })
            }
            if (testCase === 'unavailable') {
                const message = 'Object storage is not configured'
                throw errors.UNAVAILABLE({
                    message,
                    data: errorData(context, 503, 'UNAVAILABLE', message, {
                        reason: 'not_configured',
                        retryable: true,
                    }),
                })
            }
            const inputData = parsed.data
            const ttlSeconds = inputData.expiresSeconds
            const expiresAt = new Date(
                Date.parse(FIXED_GENERATED_AT) + ttlSeconds * 1000
            ).toISOString()
            return {
                url: `https://objects.example.test/bucket/${inputData.key}?X-Amz-Expires=${String(ttlSeconds)}`,
                method,
                key: inputData.key,
                ttlSeconds,
                expiresAt,
            }
        }

        const g04Config = { disableInputValidation: true } as never
        const router = implement(runtimeAppContract).router({
            meta: {
                info: implement(runtimeMetaContract.info).handler(async () => {
                    if (delayMs > 0) {
                        await new Promise((resolve) =>
                            setTimeout(resolve, delayMs)
                        )
                    }
                    const info: FakeInfo = {
                        protocolVersion: 1,
                        minProtocolVersion: 1,
                        maxProtocolVersion: 1,
                        features: [...features],
                    }
                    return info
                }),
                whoami: implement(runtimeMetaContract.whoami).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'identity')
                        const principal = (
                            context as { readonly whoami?: FakeWhoami }
                        ).whoami
                        return principal ?? whoami
                    }
                ),
                deployment: implement(runtimeMetaContract.deployment).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'identity')
                        assertScope(errors, context, 'identity')
                        const principal = (
                            context as { readonly whoami?: FakeWhoami }
                        ).whoami
                        const base: RuntimeDeployment = {
                            organizationId:
                                principal?.organizationId ??
                                DEFAULT_ORGANIZATION_ID,
                            projectId: principal?.projectId ?? whoami.projectId,
                            environmentId:
                                principal?.environmentId ??
                                DEFAULT_ENVIRONMENT_ID,
                            environment:
                                principal?.environment ?? whoami.environment,
                            deploymentId:
                                principal?.deploymentId ?? whoami.deploymentId,
                            serviceId: principal?.serviceId ?? whoami.serviceId,
                            node: principal?.node ?? whoami.node,
                            release: '2026.12.15-conformance',
                            image: 'ghcr.io/deployer/conformance:1',
                            replicas: 1,
                            startedAt: '2026-01-01T00:00:00.000Z',
                        }
                        return { ...base, ...options.deployment }
                    }
                ),
            },
            discovery: {
                resolve: implement(runtimeDiscoveryContract.resolve).handler(
                    ({ input, errors, context }) => {
                        const requestId = (context as { requestId?: string })
                            .requestId
                        assertFeature(errors, 'discovery')
                        const scopes = (
                            context as { readonly scopes?: readonly string[] }
                        ).scopes
                        if (
                            scopes !== undefined &&
                            !scopes.includes('discovery')
                        ) {
                            const message =
                                'Workload token lacks required scope: discovery'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                    ...(requestId === undefined
                                        ? {}
                                        : { requestId }),
                                },
                            })
                        }
                        const found = services.find(
                            (service) => service.name === input.params.name
                        )
                        if (found === undefined) {
                            const message = `Unknown service: '${input.params.name}'`
                            throw errors.NOT_FOUND({
                                message,
                                data: {
                                    statusCode: 404,
                                    code: 'NOT_FOUND',
                                    message,
                                    orpcCode: 'NOT_FOUND',
                                    ...(requestId === undefined
                                        ? {}
                                        : { requestId }),
                                },
                            })
                        }
                        return found
                    }
                ),
                list: implement(runtimeDiscoveryContract.list).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'discovery')
                        const scopes = (
                            context as { readonly scopes?: readonly string[] }
                        ).scopes
                        if (
                            scopes !== undefined &&
                            !scopes.includes('discovery')
                        ) {
                            const message =
                                'Workload token lacks required scope: discovery'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                },
                            })
                        }
                        return { services: [...services] }
                    }
                ),
                wait: implement(runtimeDiscoveryContract.wait).handler(
                    async ({ input, errors, context }) => {
                        assertFeature(errors, 'discovery')
                        assertScope(errors, context, 'discovery')
                        const found = services.find(
                            (service) => service.name === input.params.name
                        )
                        if (found !== undefined) return found
                        const timeoutMs = input.query?.timeoutMs ?? 0
                        if (timeoutMs > 0) {
                            await new Promise((resolve) =>
                                setTimeout(resolve, Math.min(timeoutMs, 100))
                            )
                        }
                        const message = `Service ${input.params.name} was not found before the deadline`
                        throw errors.DEADLINE_EXCEEDED({
                            message,
                            data: errorData(
                                context,
                                504,
                                'DEADLINE_EXCEEDED',
                                message
                            ),
                        })
                    }
                ),
            },
            config: {
                get: implement(runtimeConfigContract.get).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'config')
                        assertScope(errors, context, 'config.read')
                        return configSnapshot
                    }
                ),
                watch: implement(runtimeConfigContract.watch).handler(
                    async function* ({ errors, context }) {
                        assertFeature(errors, 'config')
                        assertScope(errors, context, 'config.read')
                        await Promise.resolve()
                        for (const event of configWatchEvents) {
                            yield withEventMeta(event, { id: event.revision })
                        }
                    }
                ),
                history: implement(
                    runtimeConfigContract.history,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'config')
                    assertScope(errors, context, 'config.read')
                    const parsed = runtimeConfigHistoryQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid config history query',
                            'invalid_query'
                        )
                    }
                    const cursor = parseWatchCursor(
                        parsed.data.after,
                        'wcur_config_',
                        configHistoryEvents.length
                    )
                    if (cursor.kind === 'invalid') {
                        failInvalid(
                            errors,
                            context,
                            'Invalid watch cursor',
                            'invalid_cursor'
                        )
                    }
                    if (cursor.kind === 'expired') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Watch cursor is expired or unknown',
                            'cursor_expired',
                            { retryable: false }
                        )
                    }
                    const offset = cursor.kind === 'ok' ? cursor.index : 0
                    const remaining = configHistoryEvents.filter(
                        (event) => event.sequence > offset
                    )
                    const pageEvents = remaining.slice(0, parsed.data.limit)
                    const hasMore = remaining.length > pageEvents.length
                    const last = pageEvents[pageEvents.length - 1]
                    return {
                        events: pageEvents.map((event) =>
                            structuredClone(event)
                        ),
                        nextCursor:
                            hasMore && last !== undefined ? last.cursor : null,
                        hasMore,
                        retentionFrom: FIXED_RETENTION_FROM,
                        generatedAt: FIXED_GENERATED_AT,
                    }
                }),
                watchPoll: implement(
                    runtimeConfigContract.watchPoll,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'config')
                    assertScope(errors, context, 'config.read')
                    const parsed = runtimeConfigWatchPollQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid config watch poll query',
                            'invalid_query'
                        )
                    }
                    const query = parsed.data
                    const cursor = parseWatchCursor(
                        query.after,
                        'wcur_config_',
                        configHistoryEvents.length
                    )
                    if (cursor.kind === 'invalid') {
                        failInvalid(
                            errors,
                            context,
                            'Invalid watch cursor',
                            'invalid_cursor'
                        )
                    }
                    if (cursor.kind === 'expired') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Watch cursor is expired or unknown',
                            'cursor_expired',
                            { retryable: false }
                        )
                    }
                    const headers = requestHeadersOf(context)
                    const ifNoneMatch =
                        headerValue(headers, RUNTIME_IF_NONE_MATCH_HEADER) ??
                        query.ifNoneMatch
                    const ifModifiedSince =
                        headerValue(
                            headers,
                            RUNTIME_IF_MODIFIED_SINCE_HEADER
                        ) ?? query.ifModifiedSince
                    setResponseHeader(
                        context,
                        RUNTIME_ETAG_HEADER,
                        configSnapshot.etag
                    )
                    setResponseHeader(
                        context,
                        RUNTIME_LAST_MODIFIED_HEADER,
                        new Date(configSnapshot.updatedAt).toUTCString()
                    )
                    const base = {
                        cursor: 'wcur_config_0002',
                        revision: configSnapshot.revision,
                        etag: configSnapshot.etag,
                        lastModified: configSnapshot.updatedAt,
                    }
                    const notModified =
                        evaluateConditionalNotModified({
                            etag: configSnapshot.etag,
                            lastModified: configSnapshot.updatedAt,
                            ifNoneMatch,
                            ifModifiedSince,
                        }) ||
                        (cursor.kind === 'ok' &&
                            cursor.index >= configHistoryEvents.length)
                    if (notModified) {
                        return {
                            httpStatus: 304,
                            notModified: true,
                            timedOut: query.waitMs > 0,
                            ...base,
                        } as never
                    }
                    const event =
                        configHistoryEvents[configHistoryEvents.length - 1]
                    return {
                        httpStatus: 200,
                        notModified: false,
                        timedOut: false,
                        ...base,
                        ...(event === undefined
                            ? {}
                            : { event: structuredClone(event) }),
                        snapshot: structuredClone(configSnapshot),
                        changedKeys:
                            event === undefined ? [] : [...event.changedKeys],
                    } as never
                }),
            },
            flags: {
                snapshot: implement(runtimeFlagsContract.snapshot).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'flags')
                        assertScope(errors, context, 'flags.read')
                        const subjectId =
                            (
                                context as {
                                    readonly subjectId?: string
                                }
                            ).subjectId ?? null
                        return {
                            ...flagSnapshot,
                            subjectId,
                            flags: [...flagSnapshot.flags],
                        }
                    }
                ),
                evaluate: implement(runtimeFlagsContract.evaluate).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'flags')
                        assertScope(errors, context, 'flags.read')
                        const raw = input as unknown as Record<string, unknown>
                        const body = ('key' in raw
                            ? raw
                            : isRecord(raw.body)
                              ? raw.body
                              : raw) as unknown as RuntimeFlagEvaluateInput
                        const headerSubjectId = (
                            context as { readonly subjectId?: string }
                        ).subjectId
                        return evaluateFlag(
                            flagSnapshot.flags,
                            body,
                            headerSubjectId
                        )
                    }
                ),
                watch: implement(runtimeFlagsContract.watch).handler(
                    async function* ({ errors, context }) {
                        assertFeature(errors, 'flags')
                        assertScope(errors, context, 'flags.read')
                        await Promise.resolve()
                        const subjectId =
                            (
                                context as {
                                    readonly subjectId?: string
                                }
                            ).subjectId ?? null
                        const events =
                            options.flagWatchEvents ??
                            flagWatchEvents.map((event) => ({
                                ...event,
                                subjectId,
                                flags: [...event.flags],
                            }))
                        for (const event of events) {
                            yield withEventMeta(event, { id: event.version })
                        }
                    }
                ),
                history: implement(
                    runtimeFlagsContract.history,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'flags')
                    assertScope(errors, context, 'flags.read')
                    const parsed = runtimeFlagHistoryQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid flags history query',
                            'invalid_query'
                        )
                    }
                    const cursor = parseWatchCursor(
                        parsed.data.after,
                        'wcur_flags_',
                        flagHistoryEvents.length
                    )
                    if (cursor.kind === 'invalid') {
                        failInvalid(
                            errors,
                            context,
                            'Invalid watch cursor',
                            'invalid_cursor'
                        )
                    }
                    if (cursor.kind === 'expired') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Watch cursor is expired or unknown',
                            'cursor_expired',
                            { retryable: false }
                        )
                    }
                    const subjectId =
                        parsed.data.subjectId ??
                        contextSubjectId(context) ??
                        null
                    const offset = cursor.kind === 'ok' ? cursor.index : 0
                    const remaining = flagHistoryEvents.filter(
                        (event) => event.sequence > offset
                    )
                    const pageEvents = remaining.slice(0, parsed.data.limit)
                    const hasMore = remaining.length > pageEvents.length
                    const last = pageEvents[pageEvents.length - 1]
                    return {
                        events: pageEvents.map((event) => ({
                            ...structuredClone(event),
                            subjectId,
                        })),
                        nextCursor:
                            hasMore && last !== undefined ? last.cursor : null,
                        hasMore,
                        retentionFrom: FIXED_RETENTION_FROM,
                        generatedAt: FIXED_GENERATED_AT,
                    }
                }),
                watchPoll: implement(
                    runtimeFlagsContract.watchPoll,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'flags')
                    assertScope(errors, context, 'flags.read')
                    const parsed = runtimeFlagWatchPollQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid flags watch poll query',
                            'invalid_query'
                        )
                    }
                    const query = parsed.data
                    const cursor = parseWatchCursor(
                        query.after,
                        'wcur_flags_',
                        flagHistoryEvents.length
                    )
                    if (cursor.kind === 'invalid') {
                        failInvalid(
                            errors,
                            context,
                            'Invalid watch cursor',
                            'invalid_cursor'
                        )
                    }
                    if (cursor.kind === 'expired') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Watch cursor is expired or unknown',
                            'cursor_expired',
                            { retryable: false }
                        )
                    }
                    const headers = requestHeadersOf(context)
                    const subjectId =
                        query.subjectId ??
                        contextSubjectId(context) ??
                        headerValue(headers, 'x-deployer-subject-id') ??
                        null
                    const ifNoneMatch =
                        headerValue(headers, RUNTIME_IF_NONE_MATCH_HEADER) ??
                        query.ifNoneMatch
                    const ifModifiedSince =
                        headerValue(
                            headers,
                            RUNTIME_IF_MODIFIED_SINCE_HEADER
                        ) ?? query.ifModifiedSince
                    setResponseHeader(
                        context,
                        RUNTIME_ETAG_HEADER,
                        flagSnapshot.etag
                    )
                    setResponseHeader(
                        context,
                        RUNTIME_LAST_MODIFIED_HEADER,
                        new Date(flagSnapshot.generatedAt).toUTCString()
                    )
                    const base = {
                        cursor: 'wcur_flags_0002',
                        version: flagSnapshot.version,
                        etag: flagSnapshot.etag,
                        lastModified: flagSnapshot.generatedAt,
                    }
                    const notModified =
                        evaluateConditionalNotModified({
                            etag: flagSnapshot.etag,
                            lastModified: flagSnapshot.generatedAt,
                            ifNoneMatch,
                            ifModifiedSince,
                        }) ||
                        (cursor.kind === 'ok' &&
                            cursor.index >= flagHistoryEvents.length)
                    if (notModified) {
                        return {
                            httpStatus: 304,
                            notModified: true,
                            timedOut: query.waitMs > 0,
                            ...base,
                        } as never
                    }
                    const event =
                        flagHistoryEvents[flagHistoryEvents.length - 1]
                    return {
                        httpStatus: 200,
                        notModified: false,
                        timedOut: false,
                        ...base,
                        ...(event === undefined
                            ? {}
                            : {
                                  event: {
                                      ...structuredClone(event),
                                      subjectId,
                                  },
                              }),
                        snapshot: {
                            ...structuredClone(flagSnapshot),
                            subjectId,
                        },
                        changedKeys:
                            event === undefined ? [] : [...event.changedKeys],
                    } as never
                }),
                evaluateBatch: implement(
                    runtimeFlagsContract.evaluateBatch,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'flags')
                    assertScope(errors, context, 'flags.read')
                    const parsed =
                        runtimeFlagEvaluateBatchInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid flag batch evaluation request',
                            'invalid_evaluate_batch_input'
                        )
                    }
                    const batch = parsed.data
                    const hash = hashJson(batch)
                    const replay = replayMutation(
                        errors,
                        context,
                        'flags.evaluateBatch',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const subjectId =
                        batch.subjectId ?? contextSubjectId(context) ?? null
                    const results = batch.items.map((item, index) => {
                        if (!runtimeFlagKeySchema.safeParse(item.key).success) {
                            return {
                                index,
                                key: item.key,
                                ok: false as const,
                                error: {
                                    code: 'INVALID_ARGUMENT' as const,
                                    reason: 'invalid_flag_key' as const,
                                    message: `Invalid flag key: ${item.key}`,
                                },
                            }
                        }
                        return {
                            index,
                            key: item.key,
                            ok: true as const,
                            evaluation: evaluateFlag(
                                flagSnapshot.flags,
                                {
                                    key: item.key,
                                    fallback: item.fallback,
                                    subjectId:
                                        item.subjectId ??
                                        subjectId ??
                                        undefined,
                                },
                                undefined
                            ),
                        }
                    })
                    const output = {
                        etag: flagSnapshot.etag,
                        version: flagSnapshot.version,
                        generatedAt: FIXED_GENERATED_AT,
                        subjectId,
                        results,
                    }
                    rememberMutation(
                        context,
                        'flags.evaluateBatch',
                        hash,
                        output
                    )
                    return output
                }),
            },
            logs: {
                query: implement(runtimeLogsContract.query).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'logs')
                        const scopes = (
                            context as { readonly scopes?: readonly string[] }
                        ).scopes
                        if (
                            scopes !== undefined &&
                            !scopes.includes('logs.read')
                        ) {
                            const message =
                                'Workload token lacks required scope: logs.read'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                },
                            })
                        }
                        const query =
                            (
                                input as {
                                    query?: {
                                        limit?: number
                                        since?: Date
                                    }
                                }
                            ).query ?? {}
                        const limit = query.limit ?? 300
                        const since =
                            query.since instanceof Date
                                ? query.since.getTime()
                                : undefined
                        const filtered = logLines.filter(
                            (line) =>
                                since === undefined ||
                                Date.parse(line.at) >= since
                        )
                        const page: RuntimeLogsPage = {
                            lines: filtered.slice(0, limit),
                            truncated: false,
                        }
                        return page
                    }
                ),
                stream: implement(runtimeLogsContract.stream).handler(
                    async function* ({
                        input,
                        errors,
                        lastEventId,
                        signal,
                        context,
                    }) {
                        assertFeature(errors, 'logs')
                        const rawContext = context as {
                            readonly streamIndex?: number
                            readonly url?: string
                            readonly scopes?: readonly string[]
                        }
                        if (
                            rawContext.scopes !== undefined &&
                            !rawContext.scopes.includes('logs.read')
                        ) {
                            const message =
                                'Workload token lacks required scope: logs.read'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                },
                            })
                        }
                        const connection = rawContext.streamIndex ?? 0
                        const fault = options.streamFaults?.[connection]
                        if (fault?.silent === true) {
                            await waitForAbort(signal)
                            return
                        }
                        const query =
                            (
                                input as {
                                    query?: {
                                        level?: RuntimeLogLine['level']
                                        stream?: RuntimeLogLine['stream']
                                        after?: string
                                        tail?: number
                                        follow?: boolean
                                    }
                                }
                            ).query ?? {}
                        // z.coerce.boolean("false") is true in Zod, so read the
                        // wire query directly to honor the frozen follow=false.
                        const rawFollow =
                            rawContext.url === undefined
                                ? null
                                : new URL(
                                      rawContext.url,
                                      'http://deployer'
                                  ).searchParams.get('follow')
                        const follow =
                            rawFollow === null
                                ? (query.follow ?? true)
                                : !(rawFollow === 'false' || rawFollow === '0')
                        let lines = [...logLines]
                        if (query.level !== undefined) {
                            lines = lines.filter(
                                (line) => line.level === query.level
                            )
                        }
                        if (query.stream !== undefined) {
                            lines = lines.filter(
                                (line) => line.stream === query.stream
                            )
                        }
                        const cursor =
                            query.after !== undefined && query.after !== ''
                                ? query.after
                                : lastEventId
                        let start = 0
                        if (cursor !== undefined && cursor !== '') {
                            const match = /^cur_([0-9]+)$/u.exec(cursor)
                            if (match === null) {
                                const message = 'Invalid log stream cursor'
                                throw errors.INVALID_ARGUMENT({
                                    message,
                                    data: {
                                        statusCode: 400,
                                        code: 'INVALID_ARGUMENT',
                                        message,
                                        orpcCode: 'INVALID_ARGUMENT',
                                        reason: 'invalid_cursor',
                                    },
                                })
                            }
                            const numeric = Number.parseInt(match[1] ?? '', 10)
                            if (!Number.isSafeInteger(numeric) || numeric < 1) {
                                const message =
                                    'The log stream cursor is beyond retention'
                                throw errors.FAILED_PRECONDITION({
                                    message,
                                    data: {
                                        statusCode: 412,
                                        code: 'FAILED_PRECONDITION',
                                        message,
                                        orpcCode: 'FAILED_PRECONDITION',
                                        reason: 'cursor_expired',
                                    },
                                })
                            }
                            const index = lines.findIndex(
                                (line) => line.id === cursor
                            )
                            start = index >= 0 ? index + 1 : 0
                        } else if (
                            query.tail !== undefined &&
                            query.tail >= 0 &&
                            query.tail < lines.length
                        ) {
                            start = lines.length - query.tail
                        }
                        const cutoff =
                            fault?.dropAfterEvents === undefined
                                ? lines.length
                                : Math.min(
                                      lines.length,
                                      start + fault.dropAfterEvents
                                  )
                        for (let index = start; index < cutoff; index++) {
                            const line = lines[index]
                            if (line === undefined) continue
                            yield withEventMeta(line, { id: line.id })
                        }
                        if (fault?.dropAfterEvents !== undefined) {
                            await waitForAbort(signal)
                            return
                        }
                        if (!follow) return
                        await waitForAbort(signal)
                    }
                ),
                emit: implement(runtimeLogsContract.emit).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'logs')
                        assertScope(errors, context, 'logs.write')
                        const raw = input as unknown as Record<string, unknown>
                        const body = (
                            'lines' in raw
                                ? raw
                                : isRecord(raw.body)
                                  ? raw.body
                                  : raw
                        ) as { lines?: unknown[] }
                        const parsed = runtimeLogEmitInputSchema.safeParse(
                            'lines' in raw
                                ? raw
                                : isRecord(raw.body)
                                  ? raw.body
                                  : raw
                        )
                        if (!parsed.success) {
                            const message = 'Invalid log emit request'
                            throw errors.INVALID_ARGUMENT({
                                message,
                                data: errorData(
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    message,
                                    { reason: 'invalid_emit_input' }
                                ),
                            })
                        }
                        const accepted = Array.isArray(body.lines)
                            ? parsed.data.lines.length
                            : 0
                        const first = emittedLogCounter + 1
                        emittedLogCounter += accepted
                        return {
                            accepted,
                            duplicates: 0,
                            firstId:
                                accepted > 0
                                    ? `emitted_${String(first)}`
                                    : null,
                            lastId:
                                accepted > 0
                                    ? `emitted_${String(emittedLogCounter)}`
                                    : null,
                            receivedAt: FIXED_GENERATED_AT,
                        }
                    }
                ),
                history: implement(runtimeLogsContract.history).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'logs')
                        assertScope(errors, context, 'logs.read')
                        const query =
                            (
                                input as {
                                    query?: {
                                        cursor?: string
                                        limit?: number
                                    }
                                }
                            ).query ?? {}
                        if (query.cursor !== undefined) {
                            const match = /^hist_([0-9]+)$/u.exec(query.cursor)
                            if (match === null) {
                                const message = 'Invalid log history cursor'
                                throw errors.INVALID_ARGUMENT({
                                    message,
                                    data: errorData(
                                        context,
                                        400,
                                        'INVALID_ARGUMENT',
                                        message,
                                        { reason: 'invalid_cursor' }
                                    ),
                                })
                            }
                            const cursor = Number.parseInt(match[1] ?? '', 10)
                            if (
                                cursor < 1 ||
                                cursor - 1 > HISTORY_LINES.length
                            ) {
                                const message =
                                    'Log history cursor is beyond retention'
                                throw errors.FAILED_PRECONDITION({
                                    message,
                                    data: errorData(
                                        context,
                                        412,
                                        'FAILED_PRECONDITION',
                                        message,
                                        { reason: 'cursor_expired' }
                                    ),
                                })
                            }
                        }
                        const limit = query.limit ?? 100
                        const offset =
                            query.cursor === undefined
                                ? 0
                                : Number.parseInt(query.cursor.slice(5), 10) - 1
                        const lines = [...HISTORY_LINES, ...emittedLogs]
                        const page = lines.slice(offset, offset + limit)
                        const nextOffset = offset + page.length
                        const truncated = nextOffset < lines.length
                        return {
                            lines: page,
                            nextCursor: truncated
                                ? `hist_${String(nextOffset + 1)}`
                                : null,
                            truncated,
                            retentionFrom: FIXED_RETENTION_FROM,
                            generatedAt: FIXED_GENERATED_AT,
                        }
                    }
                ),
                historyStream: implement(
                    runtimeLogsContract.historyStream
                ).handler(async function* ({ errors, context }) {
                    assertFeature(errors, 'logs')
                    assertScope(errors, context, 'logs.read')
                    await Promise.resolve()
                    for (const line of HISTORY_LINES) {
                        yield withEventMeta(line, { id: line.id })
                    }
                }),
                tail: implement(runtimeLogsContract.tail, g04Config).handler(
                    async function* ({ input, errors, context, lastEventId }) {
                        assertFeature(errors, 'logs')
                        assertScope(errors, context, 'logs.read')
                        await Promise.resolve()
                        const parsed = runtimeLogTailQuerySchema.safeParse(
                            queryOfInput(input)
                        )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid log tail query',
                                'invalid_query'
                            )
                        }
                        const query = parsed.data
                        const headers = requestHeadersOf(context)
                        const rawCursor =
                            query.after ??
                            lastEventId ??
                            headerValue(headers, 'last-event-id')
                        let afterIndex: number | undefined
                        if (rawCursor !== undefined && rawCursor !== '') {
                            const match = /^tail_([0-9]+)$/u.exec(rawCursor)
                            if (match === null) {
                                failInvalid(
                                    errors,
                                    context,
                                    'Invalid log tail cursor',
                                    'invalid_cursor'
                                )
                            }
                            const numeric = Number.parseInt(match[1] ?? '', 10)
                            if (!Number.isSafeInteger(numeric) || numeric < 1) {
                                failWith(
                                    errors,
                                    'FAILED_PRECONDITION',
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    'Log tail cursor is beyond retention',
                                    'cursor_expired',
                                    {
                                        retryable: false,
                                        details: { retainedAfter: 'tail_1' },
                                    }
                                )
                            }
                            afterIndex = numeric
                        }
                        let rows = logLines.map((line, index) => ({
                            line,
                            index: index + 1,
                        }))
                        if (afterIndex !== undefined) {
                            const after = afterIndex
                            rows = rows.filter((row) => row.index > after)
                        }
                        if (query.level !== undefined) {
                            rows = rows.filter(
                                (row) =>
                                    (row.line.level as string) === query.level
                            )
                        }
                        if (query.stream !== undefined) {
                            rows = rows.filter(
                                (row) => row.line.stream === query.stream
                            )
                        }
                        if (query.text !== undefined) {
                            const text = query.text
                            rows = rows.filter((row) =>
                                row.line.text.includes(text)
                            )
                        }
                        if (query.since !== undefined) {
                            const since = query.since.getTime()
                            rows = rows.filter(
                                (row) => Date.parse(row.line.at) >= since
                            )
                        }
                        if (query.until !== undefined) {
                            const until = query.until.getTime()
                            rows = rows.filter(
                                (row) => Date.parse(row.line.at) <= until
                            )
                        }
                        if (query.fields !== undefined) {
                            const selectors = query.fields
                                .split(',')
                                .map((part) => part.trim())
                            rows = rows.filter((row) =>
                                selectors.every((selector) =>
                                    tailFieldSelectorMatches(
                                        tailFields(row.line),
                                        selector
                                    )
                                )
                            )
                        }
                        if (query.tail === 0) rows = []
                        else rows = rows.slice(-query.tail)
                        if (testCaseOf(context) === 'stream-error') {
                            const first = rows[0]
                            if (first !== undefined) {
                                const payload = tailLinePayload(
                                    first.line,
                                    first.index,
                                    query.mode
                                )
                                yield withEventMeta(
                                    { type: 'line' as const, line: payload },
                                    { id: payload.cursor }
                                )
                            }
                            yield {
                                type: 'error' as const,
                                code: 'log_stream_failed' as const,
                                message: 'Log source stream failed mid-tail',
                                reason: 'source_stream_failed',
                                retryable: true,
                            }
                            return
                        }
                        let lastCursor: string | null = null
                        for (const row of rows) {
                            const payload = tailLinePayload(
                                row.line,
                                row.index,
                                query.mode
                            )
                            lastCursor = payload.cursor
                            yield withEventMeta(
                                { type: 'line' as const, line: payload },
                                { id: lastCursor }
                            )
                        }
                        yield {
                            type: 'end' as const,
                            cursor: lastCursor,
                            reason:
                                query.until !== undefined
                                    ? ('until_reached' as const)
                                    : ('completed' as const),
                            at: FIXED_GENERATED_AT,
                        }
                    }
                ),
            },
            metrics: {
                catalog: implement(runtimeMetricsContract.catalog).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'metrics')
                        assertScope(errors, context, 'metrics.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            metrics: [
                                {
                                    name: 'container.cpu',
                                    kind: 'gauge' as const,
                                    seriesCount: 1,
                                    oldestAt: '2026-01-01T00:00:00.000Z',
                                    newestAt: '2026-01-01T00:10:00.000Z',
                                },
                                {
                                    name: 'container.memory',
                                    kind: 'gauge' as const,
                                    seriesCount: 1,
                                    oldestAt: '2026-01-01T00:00:00.000Z',
                                    newestAt: '2026-01-01T00:10:00.000Z',
                                },
                            ],
                            generatedAt: FIXED_GENERATED_AT,
                        }
                    }
                ),
                series: implement(runtimeMetricsContract.series).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'metrics')
                        assertScope(errors, context, 'metrics.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const query =
                            (
                                input as {
                                    query?: {
                                        metric?: string
                                        labels?: string
                                        from?: Date
                                        to?: Date
                                        stepSeconds?: number
                                    }
                                }
                            ).query ?? {}
                        const metric = query.metric ?? 'container.cpu'
                        if (
                            metric !== 'container.cpu' &&
                            metric !== 'container.memory'
                        ) {
                            const message = `Unknown metric: ${metric}`
                            throw errors.NOT_FOUND({
                                message,
                                data: errorData(
                                    context,
                                    404,
                                    'NOT_FOUND',
                                    message,
                                    { reason: 'unknown_metric' }
                                ),
                            })
                        }
                        const labels =
                            query.labels === undefined
                                ? undefined
                                : parseJsonObject(query.labels)
                        if (
                            query.labels !== undefined &&
                            labels === undefined
                        ) {
                            const message = 'labels must be a JSON object'
                            throw errors.INVALID_ARGUMENT({
                                message,
                                data: errorData(
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    message,
                                    { reason: 'invalid_labels' }
                                ),
                            })
                        }
                        const empty = labels?.empty === '1'
                        const points = empty
                            ? []
                            : [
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
                        return {
                            metric,
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            from: (
                                query.from ??
                                new Date('2026-01-01T00:00:00.000Z')
                            ).toISOString(),
                            to: (
                                query.to ?? new Date('2026-01-01T00:10:00.000Z')
                            ).toISOString(),
                            stepSeconds: query.stepSeconds ?? 60,
                            aggregation: 'avg' as const,
                            source: empty
                                ? ('none' as const)
                                : ('raw' as const),
                            coverage: empty
                                ? ('none' as const)
                                : ('full' as const),
                            sampleCount: empty ? 0 : 6,
                            points,
                            retentionFrom: FIXED_RETENTION_FROM,
                            generatedAt: FIXED_GENERATED_AT,
                        }
                    }
                ),
                scrape: implement(runtimeMetricsContract.scrape).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'metrics')
                        assertScope(errors, context, 'metrics.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            configured: true as const,
                            source: 'service' as const,
                            descriptor: {
                                enabled: true,
                                path: '/metrics',
                                port: 9090,
                                scheme: 'http' as const,
                                intervalSeconds: 15,
                                labels: {
                                    service: principal.serviceId,
                                    service_id: principal.serviceId,
                                    project_id: principal.projectId,
                                    environment: principal.environment,
                                },
                            },
                            generatedAt: FIXED_GENERATED_AT,
                        }
                    }
                ),
                emit: implement(runtimeMetricsContract.emit, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'metrics')
                        assertScope(errors, context, 'metrics.write')
                        const parsed = runtimeMetricEmitInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid metric emit request',
                                'invalid_metric_emit_input'
                            )
                        }
                        if (
                            Buffer.byteLength(
                                JSON.stringify(parsed.data),
                                'utf8'
                            ) > RUNTIME_METRIC_EMIT_MAX_BYTES
                        ) {
                            failPayloadTooLarge(
                                errors,
                                context,
                                `Metric emit batch must be at most ${String(RUNTIME_METRIC_EMIT_MAX_BYTES)} bytes`
                            )
                        }
                        const points = parsed.data.points
                        const hash = hashJson(parsed.data)
                        const replay = replayMutation(
                            errors,
                            context,
                            'metrics.emit',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const responseBody = {
                            accepted: points.length,
                            duplicates: 0,
                            rejected: 0,
                            firstAt: points[0]?.at ?? FIXED_GENERATED_AT,
                            lastAt:
                                points[points.length - 1]?.at ??
                                FIXED_GENERATED_AT,
                            receivedAt: FIXED_GENERATED_AT,
                            sampleIds: points.map(
                                (_, index) => `ms_emit_${String(index + 1)}`
                            ),
                        }
                        rememberMutation(
                            context,
                            'metrics.emit',
                            hash,
                            responseBody
                        )
                        return responseBody
                    }
                ),
                stream: implement(
                    runtimeMetricsContract.stream,
                    g04Config
                ).handler(async function* ({
                    input,
                    errors,
                    context,
                    lastEventId,
                }) {
                    assertFeature(errors, 'metrics')
                    assertScope(errors, context, 'metrics.read')
                    await Promise.resolve()
                    const parsed = runtimeMetricStreamQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid metric stream query',
                            'invalid_query'
                        )
                    }
                    const query = parsed.data
                    const headers = requestHeadersOf(context)
                    const rawCursor =
                        query.after ??
                        lastEventId ??
                        headerValue(headers, 'last-event-id')
                    let afterId: string | undefined
                    if (rawCursor !== undefined && rawCursor !== '') {
                        const decoded = decodeRuntimeMetricCursor(rawCursor)
                        if (decoded === null) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid metric stream cursor',
                                'invalid_cursor'
                            )
                        }
                        afterId = decoded.id
                    }
                    let samples = METRIC_STREAM_SAMPLES.map((sample) => {
                        const labels: Record<string, string> = {
                            ...sample.labels,
                        }
                        return {
                            id: sample.id,
                            metric: sample.metric,
                            kind: sample.kind,
                            value: sample.value,
                            labels,
                            at: sample.at,
                        }
                    })
                    if (afterId !== undefined) {
                        const index = samples.findIndex(
                            (sample) => sample.id === afterId
                        )
                        if (index === -1) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Metric stream cursor is beyond retention',
                                'cursor_expired',
                                { retryable: false }
                            )
                        }
                        samples = samples.slice(index + 1)
                    }
                    if (query.metric !== undefined) {
                        const metric = query.metric
                        samples = samples.filter(
                            (sample) => sample.metric === metric
                        )
                    }
                    if (query.labels !== undefined) {
                        const labels = parseJsonObject(query.labels)
                        if (labels === undefined) {
                            failInvalid(
                                errors,
                                context,
                                'labels must be a JSON object',
                                'invalid_labels'
                            )
                        }
                        const entries = Object.entries(labels)
                        samples = samples.filter((sample) =>
                            entries.every(
                                ([key, value]) => sample.labels[key] === value
                            )
                        )
                    }
                    if (query.since !== undefined) {
                        const since = query.since.getTime()
                        samples = samples.filter(
                            (sample) => Date.parse(sample.at) >= since
                        )
                    }
                    if (query.until !== undefined) {
                        const until = query.until.getTime()
                        samples = samples.filter(
                            (sample) => Date.parse(sample.at) <= until
                        )
                    }
                    if (query.tail === 0) samples = []
                    else samples = samples.slice(-query.tail)
                    const testCase = testCaseOf(context)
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
                        yield event as never
                        if (testCase === 'stream-error') {
                            yield {
                                type: 'error',
                                code: 'metrics_stream_failed',
                                message: 'Metric stream failed mid-stream',
                                reason: 'source_stream_failed',
                                retryable: true,
                            } as never
                            return
                        }
                    }
                    const endCursor =
                        lastCursor ??
                        encodeRuntimeMetricCursor({
                            at: FIXED_GENERATED_AT,
                            id: 'end',
                        })
                    yield {
                        type: 'end',
                        cursor: endCursor,
                        reason: 'completed',
                        at: FIXED_GENERATED_AT,
                    } as never
                }),
                scrapeConfig: {
                    get: implement(
                        runtimeMetricsContract.scrapeConfig.get,
                        g04Config
                    ).handler(({ errors, context }) => {
                        assertFeature(errors, 'metrics')
                        assertScope(errors, context, 'metrics.read')
                        return {
                            ...structuredClone(scrapeConfig),
                            provider: scrapeConfigProvider(testCaseOf(context)),
                        } as never
                    }),
                    set: implement(
                        runtimeMetricsContract.scrapeConfig.set,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'metrics')
                        assertScope(errors, context, 'metrics.write')
                        const parsed =
                            runtimeMetricScrapeConfigSetInputSchema.safeParse(
                                bodyOfInput(input)
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid metrics scrape config request',
                                'invalid_scrape_config_input'
                            )
                        }
                        const configInput = parsed.data
                        const hash = hashJson(configInput)
                        const replay = replayMutation(
                            errors,
                            context,
                            'metrics.scrapeConfig.set',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const currentVersion =
                            typeof scrapeConfig.version === 'number'
                                ? scrapeConfig.version
                                : 0
                        if (
                            configInput.expectedVersion !== undefined &&
                            configInput.expectedVersion !== currentVersion
                        ) {
                            failWith(
                                errors,
                                'CONFLICT',
                                context,
                                409,
                                'CONFLICT',
                                `Scrape config version conflict: expected ${String(configInput.expectedVersion)}, current ${String(currentVersion)}`,
                                'version_conflict',
                                { retryable: false }
                            )
                        }
                        const secretConfigured =
                            configInput.authSecretRef !== undefined &&
                            configInput.authSecretRef !== null &&
                            configInput.authSecretRef !== ''
                        const next: Record<string, unknown> = {
                            configured: true,
                            enabled: configInput.enabled,
                            path: configInput.path,
                            port: configInput.port,
                            scheme: configInput.scheme,
                            intervalSeconds: configInput.intervalSeconds,
                            timeoutMs: configInput.timeoutMs,
                            labels: configInput.labels ?? {},
                            authSecretConfigured: secretConfigured,
                            authSecretRefMasked: secretConfigured
                                ? '***'
                                : null,
                            version: currentVersion + 1,
                            updatedAt: FIXED_GENERATED_AT,
                            source: 'runtime-app',
                            applied: false,
                            provider: scrapeConfigProvider(testCaseOf(context)),
                        }
                        scrapeConfig = next
                        const result = structuredClone(next)
                        rememberMutation(
                            context,
                            'metrics.scrapeConfig.set',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    delete: implement(
                        runtimeMetricsContract.scrapeConfig.delete,
                        g04Config
                    ).handler(({ errors, context }) => {
                        assertFeature(errors, 'metrics')
                        assertScope(errors, context, 'metrics.write')
                        const hash = hashJson({})
                        const replay = replayMutation(
                            errors,
                            context,
                            'metrics.scrapeConfig.delete',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        scrapeConfig = {
                            ...defaultScrapeConfig(),
                            provider: scrapeConfigProvider(testCaseOf(context)),
                        }
                        const result = { deleted: true }
                        rememberMutation(
                            context,
                            'metrics.scrapeConfig.delete',
                            hash,
                            result
                        )
                        return result
                    }),
                },
            },
            metricsCollectors: {
                list: implement(
                    runtimeMetricsCollectorsContract.list,
                    g04Config
                ).handler(({ errors, context }) => {
                    assertFeature(errors, 'metrics')
                    assertScope(errors, context, 'metrics.read')
                    return {
                        collectors: structuredClone(collectorsState),
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                run: implement(
                    runtimeMetricsCollectorsContract.run,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'metrics')
                    assertScope(errors, context, 'metrics.write')
                    const parsedParams =
                        runtimeMetricCollectorParamsSchema.safeParse(
                            paramsOfInput(input)
                        )
                    if (!parsedParams.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid collector id',
                            'invalid_collector_id'
                        )
                    }
                    const parsedInput =
                        runtimeMetricCollectorRunInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                    if (!parsedInput.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid collector run request',
                            'invalid_collector_run_input'
                        )
                    }
                    const collectorId = parsedParams.data.collectorId
                    const hash = hashJson({
                        collectorId,
                        body: parsedInput.data,
                    })
                    const replay = replayMutation(
                        errors,
                        context,
                        'metrics.collectors.run',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const collectorIndex = collectorsState.findIndex(
                        (candidate) => candidate.id === collectorId
                    )
                    const collector =
                        collectorIndex === -1
                            ? undefined
                            : collectorsState[collectorIndex]
                    if (collector === undefined) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown collector: ${collectorId}`,
                            'collector_not_found'
                        )
                    }
                    const available = collector.availability === 'available'
                    const lastRun = collector.lastRun as Record<string, unknown>
                    const counts = lastRun.counts
                    const startedAt = parsedInput.data.at ?? FIXED_GENERATED_AT
                    const refusalReason = available
                        ? null
                        : (collector.refusalReason ??
                          'collector_dependency_missing')
                    const dependency = available
                        ? null
                        : (collector.dependency ?? null)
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
                            ...((collector.state as
                                Record<string, unknown> | undefined) ?? {}),
                            lastSuccessAt: available
                                ? FIXED_GENERATED_AT
                                : null,
                            lastError: null,
                        },
                    }
                    collectorsState[collectorIndex] = updatedCollector
                    const result = { run, collector: updatedCollector }
                    rememberMutation(
                        context,
                        'metrics.collectors.run',
                        hash,
                        result
                    )
                    return result as never
                }),
            },
            usage: {
                get: implement(runtimeUsageContract.get).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'usage')
                        assertScope(errors, context, 'usage.read')
                        const testCase = testCaseOf(context)
                        if (testCase === 'quota-policy-unavailable') {
                            const message =
                                'Runtime quota policy is unavailable'
                            throw errors.UNAVAILABLE({
                                message,
                                data: errorData(
                                    context,
                                    503,
                                    'UNAVAILABLE',
                                    message,
                                    {
                                        reason: 'quota_policy_unavailable',
                                        retryable: true,
                                    }
                                ),
                            })
                        }
                        const query =
                            (
                                input as {
                                    query?: {
                                        range?: '1h' | '24h' | '7d' | '30d'
                                    }
                                }
                            ).query ?? {}
                        return {
                            range: query.range ?? '24h',
                            bucketSeconds: 60 as const,
                            series: [],
                            totals: null,
                            sampleCount: 0,
                            generatedAt: FIXED_GENERATED_AT,
                            quota: {
                                ...quotaSummaryFor(testCase),
                                used: { requests: null, mutations: null },
                                remaining: { requests: null, mutations: null },
                            },
                        }
                    }
                ),
            },
            health: {
                get: implement(runtimeHealthContract.get).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'health')
                        assertScope(errors, context, 'health.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const seed = healthSeedReport(principal)
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            state: 'ready' as const,
                            source: 'report' as const,
                            latestReport: seed as never,
                            latestProbe: {
                                status: 'healthy' as const,
                                checkedAt: '2026-01-01T00:00:00.000Z',
                                source: 'probe' as const,
                            },
                            reports: [seed] as never,
                            nextCursor: null,
                            truncated: false,
                            generatedAt: FIXED_GENERATED_AT,
                        }
                    }
                ),
                report: implement(runtimeHealthContract.report).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'health')
                        assertScope(errors, context, 'health.report')
                        const raw = input as unknown as Record<string, unknown>
                        const body = (
                            'runner' in raw
                                ? raw
                                : isRecord(raw.body)
                                  ? raw.body
                                  : raw
                        ) as {
                            runner?: string
                            reportedAt?: string
                            components?: unknown[]
                            details?: Record<string, unknown>
                        }
                        if (
                            typeof body.runner !== 'string' ||
                            !(
                                RUNTIME_HEALTH_SUPPORTED_RUNNERS as readonly string[]
                            ).includes(body.runner)
                        ) {
                            const message = `Unsupported health report runner: ${String(body.runner)}`
                            throw errors.FAILED_PRECONDITION({
                                message,
                                data: errorData(
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    message,
                                    { reason: 'unsupported_runner' }
                                ),
                            })
                        }
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        healthCounter += 1
                        return {
                            id: `hrec_${String(healthCounter)}`,
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            environmentId: principal.environmentId ?? null,
                            runner: body.runner,
                            liveness: 'alive' as const,
                            readiness: 'ready' as const,
                            transition: 'changed' as const,
                            previousReadiness: 'ready' as const,
                            components: (body.components ?? []) as never,
                            dependencies: [],
                            details: body.details ?? null,
                            reportedAt: body.reportedAt ?? FIXED_GENERATED_AT,
                            receivedAt: FIXED_GENERATED_AT,
                        }
                    }
                ),
            },
            storage: {
                volumes: implement(runtimeStorageContract.volumes).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'storage')
                        assertScope(errors, context, 'storage.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            storageType: 's3' as const,
                            volumes: [
                                {
                                    name: 'data',
                                    storageType: 'volume' as const,
                                    mountPath: '/var/lib/app',
                                    readOnly: false,
                                    freeSpace: {
                                        status: 'known' as const,
                                        bytes: 1073741824,
                                        reason: null,
                                    },
                                },
                                {
                                    name: 'cache',
                                    storageType: 'local' as const,
                                    mountPath: '/tmp/cache',
                                    readOnly: false,
                                    freeSpace: {
                                        status: 'unknown' as const,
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
                        }
                    }
                ),
                presignGet: implement(
                    runtimeStorageContract.presignGet
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.read')
                    return storagePresign('GET', input, errors, context)
                }),
                presignPut: implement(
                    runtimeStorageContract.presignPut
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    return storagePresign('PUT', input, errors, context)
                }),
                credentialRedeem: implement(
                    runtimeStorageContract.credentialRedeem
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const parsed =
                        runtimeStorageCredentialRedeemInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                    if (!parsed.success) {
                        const message =
                            'Invalid storage credential redeem request'
                        throw errors.INVALID_ARGUMENT({
                            message,
                            data: errorData(
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                message,
                                { reason: 'invalid_redeem_input' }
                            ),
                        })
                    }
                    if (testCaseOf(context) === 'sts-unconfigured') {
                        const message =
                            'Storage credential exchange is not configured'
                        throw errors.FAILED_PRECONDITION({
                            message,
                            data: errorData(
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                message,
                                { reason: 'not_configured' }
                            ),
                        })
                    }
                    const inputData = parsed.data
                    if (inputData.ref !== CONFORMANCE_STORAGE_CREDENTIAL_REF) {
                        const message = `Unknown storage credential reference: ${inputData.ref}`
                        throw errors.NOT_FOUND({
                            message,
                            data: errorData(
                                context,
                                404,
                                'NOT_FOUND',
                                message,
                                { reason: 'credential_ref_not_found' }
                            ),
                        })
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const expiresAt = new Date(
                        Date.parse(FIXED_GENERATED_AT) +
                            inputData.ttlSeconds * 1000
                    ).toISOString()
                    return {
                        leaseId: '00000000-0000-4000-8000-0000000000e1',
                        ref: inputData.ref,
                        status: 'active' as const,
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
                    }
                }),
                freeSpace: implement(
                    runtimeStorageContract.freeSpace,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.read')
                    const parsed = runtimeStorageFreeSpaceQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid storage free-space query',
                            'invalid_query'
                        )
                    }
                    const query = parsed.data
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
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
                    return {
                        ...CONFORMANCE_STORAGE_VOLUME_STATS,
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        volumes,
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
            },
            databases: {
                list: implement(runtimeDatabasesContract.list).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            databases: [conformanceDatabaseBinding(principal)],
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }
                ),
                connectionHelper: implement(
                    runtimeDatabasesContract.connectionHelper
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'database')
                    assertScope(errors, context, 'database.read')
                    const query = input.query ?? {}
                    if (
                        query.databaseId !== undefined &&
                        query.databaseId !== CONFORMANCE_DATABASE_ID
                    ) {
                        const message = `Unknown database: ${query.databaseId}`
                        throw errors.NOT_FOUND({
                            message,
                            data: errorData(
                                context,
                                404,
                                'NOT_FOUND',
                                message,
                                { reason: 'database_not_found' }
                            ),
                        })
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const binding = conformanceDatabaseBinding(principal)
                    return {
                        databaseId: binding.databaseId,
                        name: binding.name,
                        engine: binding.engine,
                        credentialRef: binding.credentialRef,
                        source: 'managed_database_binding' as const,
                        helper: {
                            engine: 'postgres' as const,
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
                        },
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                rotateCredentials: implement(
                    runtimeDatabasesContract.rotateCredentials
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'database')
                    assertScope(errors, context, 'database.write')
                    const body = bodyOfInput(input) as {
                        databaseId?: string
                    }
                    const databaseId =
                        body.databaseId ?? CONFORMANCE_DATABASE_ID
                    if (databaseId !== CONFORMANCE_DATABASE_ID) {
                        const message = `Unknown database: ${databaseId}`
                        throw errors.NOT_FOUND({
                            message,
                            data: errorData(
                                context,
                                404,
                                'NOT_FOUND',
                                message,
                                { reason: 'database_not_found' }
                            ),
                        })
                    }
                    return {
                        databaseId,
                        engine: 'postgres' as const,
                        rotated: true as const,
                        operationId: 'op_rotate_conformance_1',
                        operationStatus: 'succeeded',
                        rotatedAt: FIXED_GENERATED_AT,
                    }
                }),
                credentials: {
                    list: implement(
                        runtimeDatabasesContract.credentials.list,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.read')
                        const parsed =
                            runtimeDatabaseCredentialsListQuerySchema.safeParse(
                                queryOfInput(input)
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid database credential lease list query',
                                'invalid_query'
                            )
                        }
                        return {
                            leases: [conformanceDatabaseCredentialLease()],
                            nextCursor: null,
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }),
                    lease: implement(
                        runtimeDatabasesContract.credentials.lease,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.write')
                        const parsed =
                            runtimeDatabaseCredentialLeaseInputSchema.safeParse(
                                bodyOfInput(input)
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid database credential lease request',
                                'invalid_lease_input'
                            )
                        }
                        const data = parsed.data
                        const databaseId =
                            data.databaseId ?? CONFORMANCE_DATABASE_ID
                        if (databaseId !== CONFORMANCE_DATABASE_ID) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown database: ${databaseId}`,
                                'database_not_found'
                            )
                        }
                        const ttlSeconds = data.ttlSeconds ?? 900
                        const overlapSeconds = data.overlapSeconds ?? 0
                        return conformanceDatabaseCredentialLease({
                            role: data.role ?? null,
                            expiresAt: isoSecondsAfter(
                                FIXED_GENERATED_AT,
                                ttlSeconds
                            ),
                            overlapExpiresAt:
                                overlapSeconds > 0
                                    ? isoSecondsAfter(
                                          FIXED_GENERATED_AT,
                                          ttlSeconds + overlapSeconds
                                      )
                                    : null,
                        }) as never
                    }),
                    redeem: implement(
                        runtimeDatabasesContract.credentials.redeem,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.read')
                        const parsed =
                            runtimeDatabaseCredentialRedeemInputSchema.safeParse(
                                bodyOfInput(input)
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid database credential redeem request',
                                'invalid_redeem_input'
                            )
                        }
                        const leaseId = parsed.data.leaseId
                        if (
                            leaseId !== CONFORMANCE_DATABASE_CREDENTIAL_LEASE_ID
                        ) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown database credential lease: ${leaseId}`,
                                'lease_not_found'
                            )
                        }
                        return {
                            leaseId,
                            databaseId: CONFORMANCE_DATABASE_ID,
                            engine: 'postgres' as const,
                            host: 'postgres.internal',
                            port: 5432,
                            databaseName: 'app',
                            username: 'app_user',
                            password: CONFORMANCE_DATABASE_PASSWORD,
                            url: `postgresql://app_user:${CONFORMANCE_DATABASE_PASSWORD}@postgres.internal:5432/app`,
                            generation: 1,
                            expiresAt: '2026-01-02T00:15:00.000Z',
                            status: 'active' as const,
                        }
                    }),
                    revoke: implement(
                        runtimeDatabasesContract.credentials.revoke,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.write')
                        const parsed =
                            runtimeDatabaseCredentialRevokeInputSchema.safeParse(
                                bodyOfInput(input)
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid database credential revoke request',
                                'invalid_revoke_input'
                            )
                        }
                        const leaseId = parsed.data.leaseId
                        if (
                            leaseId !== CONFORMANCE_DATABASE_CREDENTIAL_LEASE_ID
                        ) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown database credential lease: ${leaseId}`,
                                'lease_not_found'
                            )
                        }
                        return {
                            leaseId,
                            revoked: true as const,
                            revokedAt: FIXED_GENERATED_AT,
                        }
                    }),
                },
                connectionDelivery: implement(
                    runtimeDatabasesContract.connectionDelivery,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'database')
                    assertScope(errors, context, 'database.read')
                    const parsed =
                        runtimeDatabaseConnectionDeliveryQuerySchema.safeParse(
                            queryOfInput(input)
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid database connection delivery query',
                            'invalid_query'
                        )
                    }
                    if (
                        parsed.data.databaseId !== undefined &&
                        parsed.data.databaseId !== CONFORMANCE_DATABASE_ID
                    ) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown database: ${parsed.data.databaseId}`,
                            'database_not_found'
                        )
                    }
                    return conformanceDatabaseConnectionDelivery() as never
                }),
                branches: {
                    list: implement(
                        runtimeDatabasesContract.branches.list
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.read')
                        const query =
                            (
                                input as {
                                    query?: {
                                        sourceDatabaseId?: string
                                        status?: string
                                        limit?: number
                                    }
                                }
                            ).query ?? {}
                        if (
                            query.sourceDatabaseId !== undefined &&
                            query.sourceDatabaseId !== CONFORMANCE_DATABASE_ID
                        ) {
                            const message = `Unknown database: ${query.sourceDatabaseId}`
                            throw errors.NOT_FOUND({
                                message,
                                data: errorData(
                                    context,
                                    404,
                                    'NOT_FOUND',
                                    message,
                                    { reason: 'database_not_found' }
                                ),
                            })
                        }
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const branches = branchesFor(context, principal).filter(
                            (branch) =>
                                query.status === undefined ||
                                branch.status === query.status
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            sourceDatabaseId:
                                query.sourceDatabaseId ??
                                CONFORMANCE_DATABASE_ID,
                            branches: branches.slice(0, query.limit ?? 50),
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }),
                    create: implement(
                        runtimeDatabasesContract.branches.create
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.write')
                        const parsed =
                            runtimeDatabaseBranchCreateInputSchema.safeParse(
                                bodyOfInput(input)
                            )
                        if (!parsed.success) {
                            const message = 'Invalid database branch request'
                            throw errors.INVALID_ARGUMENT({
                                message,
                                data: errorData(
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    message,
                                    { reason: 'invalid_branch_input' }
                                ),
                            })
                        }
                        const testCase = testCaseOf(context)
                        if (testCase === 'engine-unsupported') {
                            const message =
                                'Database engine does not support branching'
                            throw errors.FAILED_PRECONDITION({
                                message,
                                data: errorData(
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    message,
                                    { reason: 'engine_unsupported' }
                                ),
                            })
                        }
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const branches = branchesFor(context, principal)
                        if (testCase === 'quota' || branches.length >= 5) {
                            const message = 'Database branch quota exceeded'
                            throw errors.RESOURCE_EXHAUSTED({
                                message,
                                data: errorData(
                                    context,
                                    429,
                                    'RESOURCE_EXHAUSTED',
                                    message,
                                    {
                                        reason: 'quota_exceeded',
                                        retryable: true,
                                    }
                                ),
                            })
                        }
                        const data = parsed.data
                        if (
                            data.sourceDatabaseId !== undefined &&
                            data.sourceDatabaseId !== CONFORMANCE_DATABASE_ID
                        ) {
                            const message = `Unknown database: ${data.sourceDatabaseId}`
                            throw errors.NOT_FOUND({
                                message,
                                data: errorData(
                                    context,
                                    404,
                                    'NOT_FOUND',
                                    message,
                                    { reason: 'database_not_found' }
                                ),
                            })
                        }
                        const id = nextBranchId()
                        const expiresAt =
                            data.ttlSeconds === undefined
                                ? null
                                : new Date(
                                      Date.parse(FIXED_GENERATED_AT) +
                                          data.ttlSeconds * 1000
                                  ).toISOString()
                        const branch = conformanceBranch(principal, {
                            id,
                            name: data.name,
                            mode: data.mode,
                            expiresAt,
                        })
                        branches.push(branch)
                        return branch as never
                    }),
                    delete: implement(
                        runtimeDatabasesContract.branches.delete
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'database')
                        assertScope(errors, context, 'database.write')
                        const raw = input as Record<string, unknown>
                        const params = isRecord(raw.params) ? raw.params : raw
                        const rawBranchId = params.branchId
                        const branchId =
                            typeof rawBranchId === 'string'
                                ? rawBranchId
                                : typeof rawBranchId === 'number'
                                  ? String(rawBranchId)
                                  : ''
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const branches = branchesFor(context, principal)
                        const index = branches.findIndex(
                            (branch) => branch.id === branchId
                        )
                        if (index < 0) {
                            const message = `Unknown database branch: ${branchId}`
                            throw errors.NOT_FOUND({
                                message,
                                data: errorData(
                                    context,
                                    404,
                                    'NOT_FOUND',
                                    message,
                                    { reason: 'branch_not_found' }
                                ),
                            })
                        }
                        branches.splice(index, 1)
                        return {
                            deleted: true as const,
                            branchId,
                            message: `Database branch ${branchId} deleted`,
                        }
                    }),
                },
            },
            secrets: {
                list: implement(runtimeSecretsContract.list).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'secrets')
                        assertScope(errors, context, 'secrets.metadata')
                        const query = input.query ?? {}
                        if (query.includeValues === true) {
                            const message =
                                'Listing secret values in bulk is forbidden; read secrets individually'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: errorData(
                                    context,
                                    403,
                                    'PERMISSION_DENIED',
                                    message,
                                    { reason: 'bulk_read_forbidden' }
                                ),
                            })
                        }
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            secrets: CONFORMANCE_SECRET_METADATA,
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }
                ),
                read: implement(runtimeSecretsContract.read).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'secrets')
                        assertScope(errors, context, 'secrets.read')
                        const parsed = runtimeSecretReadInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                        if (!parsed.success) {
                            const message = 'Invalid secret read request'
                            throw errors.INVALID_ARGUMENT({
                                message,
                                data: errorData(
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    message,
                                    { reason: 'invalid_secret_read_input' }
                                ),
                            })
                        }
                        const testCase = testCaseOf(context)
                        if (testCase === 'step-up-required') {
                            const message =
                                'Reading this secret requires a step-up grant'
                            throw errors.FAILED_PRECONDITION({
                                message,
                                data: errorData(
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    message,
                                    { reason: 'step_up_required' }
                                ),
                            })
                        }
                        if (testCase === 'provider-unavailable') {
                            const message = 'The secret provider is unavailable'
                            throw errors.UNAVAILABLE({
                                message,
                                data: errorData(
                                    context,
                                    503,
                                    'UNAVAILABLE',
                                    message,
                                    {
                                        reason: 'provider_unavailable',
                                        retryable: true,
                                    }
                                ),
                            })
                        }
                        const data = parsed.data
                        if (data.refs !== undefined && data.refs.length > 1) {
                            const message = 'Bulk secret reads are forbidden'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: errorData(
                                    context,
                                    403,
                                    'PERMISSION_DENIED',
                                    message,
                                    { reason: 'bulk_read_forbidden' }
                                ),
                            })
                        }
                        const ref = data.ref ?? data.refs?.[0]
                        if (ref === undefined) {
                            const message = 'A secret ref is required'
                            throw errors.INVALID_ARGUMENT({
                                message,
                                data: errorData(
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    message,
                                    { reason: 'secret_ref_required' }
                                ),
                            })
                        }
                        const metadata = CONFORMANCE_SECRET_METADATA.find(
                            (entry) => entry.ref === ref
                        )
                        if (metadata === undefined) {
                            const message = `Unknown secret reference: ${ref}`
                            throw errors.NOT_FOUND({
                                message,
                                data: errorData(
                                    context,
                                    404,
                                    'NOT_FOUND',
                                    message,
                                    { reason: 'secret_not_found' }
                                ),
                            })
                        }
                        if (!metadata.readable) {
                            const message =
                                'Secret is not readable through the runtime protocol'
                            throw errors.FAILED_PRECONDITION({
                                message,
                                data: errorData(
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    message,
                                    {
                                        reason:
                                            metadata.refusal?.code ??
                                            'secret_not_readable',
                                        ...(metadata.refusal?.dependency
                                            ? {
                                                  details: {
                                                      dependency:
                                                          metadata.refusal
                                                              .dependency,
                                                  },
                                              }
                                            : {}),
                                    }
                                ),
                            })
                        }
                        return {
                            ref,
                            kind: metadata.kind,
                            value: 'fixture-secret-value',
                            lease: conformanceSecretLease(
                                '00000000-0000-4000-8000-0000000000c1',
                                'read'
                            ),
                            revealedAt: FIXED_GENERATED_AT,
                        } as never
                    }
                ),
                rotate: implement(runtimeSecretsContract.rotate).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'secrets')
                        assertScope(errors, context, 'secrets.rotate')
                        const parsed = runtimeSecretRotateInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                        if (!parsed.success) {
                            const message = 'Invalid secret rotate request'
                            throw errors.INVALID_ARGUMENT({
                                message,
                                data: errorData(
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    message,
                                    { reason: 'invalid_secret_rotate_input' }
                                ),
                            })
                        }
                        const testCase = testCaseOf(context)
                        if (testCase === 'unsupported') {
                            const message =
                                'Secret rotation is not supported for this reference'
                            throw errors.FAILED_PRECONDITION({
                                message,
                                data: errorData(
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    message,
                                    { reason: 'unsupported' }
                                ),
                            })
                        }
                        if (testCase === 'platform-secret') {
                            const message =
                                'Platform-managed secrets cannot be rotated here'
                            throw errors.FAILED_PRECONDITION({
                                message,
                                data: errorData(
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    message,
                                    {
                                        reason: 'platform_secret_binding',
                                        details: {
                                            dependency: 'platform-secrets',
                                        },
                                    }
                                ),
                            })
                        }
                        const ref = parsed.data.ref
                        const metadata = CONFORMANCE_SECRET_METADATA.find(
                            (entry) => entry.ref === ref
                        )
                        if (metadata === undefined) {
                            const message = `Unknown secret reference: ${ref}`
                            throw errors.NOT_FOUND({
                                message,
                                data: errorData(
                                    context,
                                    404,
                                    'NOT_FOUND',
                                    message,
                                    { reason: 'secret_not_found' }
                                ),
                            })
                        }
                        if (!metadata.rotatable) {
                            const message =
                                'Secret is not rotatable through the runtime protocol'
                            throw errors.FAILED_PRECONDITION({
                                message,
                                data: errorData(
                                    context,
                                    412,
                                    'FAILED_PRECONDITION',
                                    message,
                                    {
                                        reason:
                                            metadata.refusal?.code ??
                                            'unsupported',
                                        ...(metadata.refusal?.dependency
                                            ? {
                                                  details: {
                                                      dependency:
                                                          metadata.refusal
                                                              .dependency,
                                                  },
                                              }
                                            : {}),
                                    }
                                ),
                            })
                        }
                        return {
                            ref,
                            kind: metadata.kind,
                            rotated: true as const,
                            secretVersion: 2,
                            rotatedAt: FIXED_GENERATED_AT,
                            lease: conformanceSecretLease(
                                '00000000-0000-4000-8000-0000000000c2',
                                'rotate'
                            ),
                            revokedLeaseIds: ['lease_conformance_prev'],
                        } as never
                    }
                ),
                write: implement(
                    runtimeSecretsContract.write,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'secrets')
                    assertScope(errors, context, 'secrets.write')
                    const parsed = runtimeSecretWriteInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid secret write request',
                            'invalid_secret_write_input'
                        )
                    }
                    const data = parsed.data
                    return {
                        ref: `app-secret:${data.name}`,
                        name: data.name,
                        version: 1,
                        sizeBytes: Buffer.byteLength(data.value, 'utf8'),
                        status: 'active' as const,
                        createdAt: FIXED_GENERATED_AT,
                        rotatedAt: null,
                    }
                }),
                bind: implement(runtimeSecretsContract.bind, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'secrets')
                        assertScope(errors, context, 'secrets.write')
                        const parsed = runtimeSecretBindInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid secret bind request',
                                'invalid_secret_bind_input'
                            )
                        }
                        const data = parsed.data
                        const expiresAt =
                            data.expiresSeconds === undefined
                                ? null
                                : isoSecondsAfter(
                                      FIXED_GENERATED_AT,
                                      data.expiresSeconds
                                  )
                        return {
                            binding: {
                                bindingId: CONFORMANCE_SECRET_BINDING_ID,
                                ref: `app-secret:${data.name}`,
                                name: data.name,
                                bindingName: data.bindingName ?? data.name,
                                secretVersion: 1,
                                status: 'active' as const,
                                expiresAt,
                                lease: conformanceSecretLease(
                                    CONFORMANCE_SECRET_BINDING_LEASE_ID,
                                    'read'
                                ),
                            },
                        } as never
                    }
                ),
                revoke: implement(
                    runtimeSecretsContract.revoke,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'secrets')
                    assertScope(errors, context, 'secrets.write')
                    const parsed = runtimeSecretRevokeInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid secret revoke request',
                            'invalid_secret_revoke_input'
                        )
                    }
                    const data = parsed.data
                    return {
                        revoked: true as const,
                        ref: `app-secret:${data.name}`,
                        revokedBindingIds:
                            data.bindingId === undefined
                                ? [CONFORMANCE_SECRET_BINDING_ID]
                                : [data.bindingId],
                        revokedLeaseIds: [CONFORMANCE_SECRET_BINDING_LEASE_ID],
                    }
                }),
            },
            volumeBackups: {
                list: implement(
                    runtimeVolumeBackupsContract.list,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.read')
                    const parsed = runtimeVolumeBackupListQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume backup list query',
                            'invalid_query'
                        )
                    }
                    const backup = conformanceVolumeBackup()
                    const backups =
                        parsed.data.volumeName === undefined ||
                        parsed.data.volumeName === backup.volumeName
                            ? [backup]
                            : []
                    return {
                        backups: backups.slice(0, parsed.data.limit),
                        nextCursor: null,
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                get: implement(
                    runtimeVolumeBackupsContract.get,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.read')
                    const rawId = paramsOfInput(input).backupId
                    const decoded = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    const parsedId =
                        decoded === undefined
                            ? undefined
                            : runtimeVolumeBackupIdParamsSchema.safeParse({
                                  backupId: decoded,
                              })
                    if (!parsedId?.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume backup id',
                            'invalid_backup_id'
                        )
                    }
                    const backupId = parsedId.data.backupId
                    if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown volume backup: ${backupId}`,
                            'backup_not_found'
                        )
                    }
                    return conformanceVolumeBackup() as never
                }),
                create: implement(
                    runtimeVolumeBackupsContract.create,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const parsed =
                        runtimeVolumeBackupCreateInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume backup create request',
                            'invalid_backup_input'
                        )
                    }
                    const data = parsed.data
                    const backup = conformanceVolumeBackup({
                        id: CONFORMANCE_VOLUME_BACKUP_ID,
                        volumeName: data.volumeName,
                        provider: data.provider,
                        destination: data.destination,
                        compression: data.compression,
                    })
                    return {
                        backup,
                        run: conformanceVolumeBackupRun(
                            CONFORMANCE_VOLUME_BACKUP_CREATE_RUN_ID,
                            CONFORMANCE_VOLUME_BACKUP_ID,
                            'backup'
                        ),
                    } as never
                }),
                restore: implement(
                    runtimeVolumeBackupsContract.restore,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const parsed =
                        runtimeVolumeBackupRestoreInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Volume backup restore requires confirm: true',
                            'invalid_restore_input'
                        )
                    }
                    const rawId = paramsOfInput(input).backupId
                    const decoded = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    const parsedId =
                        decoded === undefined
                            ? undefined
                            : runtimeVolumeBackupIdParamsSchema.safeParse({
                                  backupId: decoded,
                              })
                    if (!parsedId?.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume backup id',
                            'invalid_backup_id'
                        )
                    }
                    const backupId = parsedId.data.backupId
                    if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown volume backup: ${backupId}`,
                            'backup_not_found'
                        )
                    }
                    const volumeName = parsed.data.targetVolumeName ?? 'data'
                    return {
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
                    } as never
                }),
                drill: implement(
                    runtimeVolumeBackupsContract.drill,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const rawId = paramsOfInput(input).backupId
                    const decoded = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    const parsedId =
                        decoded === undefined
                            ? undefined
                            : runtimeVolumeBackupIdParamsSchema.safeParse({
                                  backupId: decoded,
                              })
                    if (!parsedId?.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume backup id',
                            'invalid_backup_id'
                        )
                    }
                    const backupId = parsedId.data.backupId
                    if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown volume backup: ${backupId}`,
                            'backup_not_found'
                        )
                    }
                    return {
                        backupId,
                        status: 'succeeded' as const,
                        checksumVerified: true,
                        manifestValid: true,
                        restoredFileCount: 3,
                        message: `Volume backup ${backupId} drill succeeded`,
                        run: conformanceVolumeBackupRun(
                            CONFORMANCE_VOLUME_BACKUP_DRILL_RUN_ID,
                            backupId,
                            'drill'
                        ),
                    } as never
                }),
                delete: implement(
                    runtimeVolumeBackupsContract.delete,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const rawId = paramsOfInput(input).backupId
                    const decoded = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    const parsedId =
                        decoded === undefined
                            ? undefined
                            : runtimeVolumeBackupIdParamsSchema.safeParse({
                                  backupId: decoded,
                              })
                    if (!parsedId?.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume backup id',
                            'invalid_backup_id'
                        )
                    }
                    const backupId = parsedId.data.backupId
                    if (backupId !== CONFORMANCE_VOLUME_BACKUP_ID) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown volume backup: ${backupId}`,
                            'backup_not_found'
                        )
                    }
                    return { deleted: true as const, backupId }
                }),
            },
            secretBindings: {
                bindings: {
                    list: implement(
                        runtimePlatformSecretBindingsContract.bindings.list,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'secrets')
                        assertScope(errors, context, 'secrets.metadata')
                        const parsed =
                            runtimePlatformSecretBindingsListQuerySchema.safeParse(
                                queryOfInput(input)
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid secret bindings list query',
                                'invalid_query'
                            )
                        }
                        const binding = conformancePlatformSecretBinding()
                        const bindings =
                            parsed.data.status === undefined ||
                            parsed.data.status === binding.status
                                ? [binding]
                                : []
                        return {
                            bindings: bindings.slice(0, parsed.data.limit),
                            nextCursor: null,
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }),
                    resolve: implement(
                        runtimePlatformSecretBindingsContract.bindings.resolve,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'secrets')
                        assertScope(errors, context, 'secrets.read')
                        const parsed =
                            runtimeSecretBindingResolveInputSchema.safeParse(
                                bodyOfInput(input)
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid secret binding resolve request',
                                'invalid_resolve_input'
                            )
                        }
                        const data = parsed.data
                        if (
                            data.bindingId !== undefined &&
                            data.bindingId !==
                                CONFORMANCE_PLATFORM_SECRET_BINDING_ID
                        ) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown secret binding: ${data.bindingId}`,
                                'binding_not_found'
                            )
                        }
                        const acceptedRefs = new Set([
                            'platform-secret:BILLING_KEY',
                            'BILLING_KEY',
                            `platform-secret:${CONFORMANCE_PLATFORM_SECRET_ID}:v1:BILLING_KEY`,
                        ])
                        if (
                            data.ref !== undefined &&
                            !acceptedRefs.has(data.ref)
                        ) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown secret binding: ${data.ref}`,
                                'binding_not_found'
                            )
                        }
                        return {
                            bindingId: CONFORMANCE_PLATFORM_SECRET_BINDING_ID,
                            ref: 'platform-secret:BILLING_KEY',
                            secretKind: 'secret' as const,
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
                        } as never
                    }),
                },
                stepUp: {
                    issue: implement(
                        runtimePlatformSecretBindingsContract.stepUp.issue,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'secrets')
                        assertScope(errors, context, 'secrets.read')
                        const parsed = runtimeStepUpIssueInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid step-up issue request',
                                'invalid_step_up_input'
                            )
                        }
                        const data = parsed.data
                        return {
                            proof: CONFORMANCE_STEP_UP_PROOF,
                            proofId: CONFORMANCE_STEP_UP_PROOF_ID,
                            nonce: 'conformance-nonce',
                            action: data.action,
                            resourceRef: data.resourceRef,
                            issuedAt: FIXED_GENERATED_AT,
                            expiresAt: isoSecondsAfter(FIXED_GENERATED_AT, 300),
                        }
                    }),
                },
            },
            volumeSnapshots: {
                list: implement(
                    runtimeVolumeSnapshotsContract.list,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.read')
                    const parsed =
                        runtimeVolumeSnapshotsListQuerySchema.safeParse(
                            queryOfInput(input)
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume snapshots list query',
                            'invalid_query'
                        )
                    }
                    return {
                        operations: [
                            conformanceVolumeSnapshotOperation(),
                        ].slice(0, parsed.data.limit),
                        nextCursor: null,
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                backup: implement(
                    runtimeVolumeSnapshotsContract.backup,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const parsed =
                        runtimeVolumeSnapshotBackupInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume snapshot backup request',
                            'invalid_backup_input'
                        )
                    }
                    const data = parsed.data
                    return {
                        operation: conformanceVolumeSnapshotOperation({
                            provider: data.provider,
                            volumeName: data.volumeName,
                            snapshotClass:
                                data.snapshotClass ?? 'csi-snapclass',
                        }),
                    } as never
                }),
                restore: implement(
                    runtimeVolumeSnapshotsContract.restore,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const parsed =
                        runtimeVolumeSnapshotRestoreInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Volume snapshot restore requires confirm: true',
                            'invalid_restore_input'
                        )
                    }
                    const rawId = paramsOfInput(input).operationId
                    const decoded = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    const parsedId =
                        decoded === undefined
                            ? undefined
                            : runtimeVolumeSnapshotOperationIdParamsSchema.safeParse(
                                  { operationId: decoded }
                              )
                    if (!parsedId?.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume snapshot operation id',
                            'invalid_operation_id'
                        )
                    }
                    const operationId = parsedId.data.operationId
                    if (
                        operationId !== CONFORMANCE_VOLUME_SNAPSHOT_OPERATION_ID
                    ) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown volume snapshot operation: ${operationId}`,
                            'operation_not_found'
                        )
                    }
                    return {
                        operation: conformanceVolumeSnapshotOperation({
                            kind: 'restore',
                            restoreTargetVolume:
                                parsed.data.targetVolumeName ?? 'data',
                        }),
                    } as never
                }),
                delete: implement(
                    runtimeVolumeSnapshotsContract.delete,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'storage')
                    assertScope(errors, context, 'storage.write')
                    const rawId = paramsOfInput(input).operationId
                    const decoded = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    const parsedId =
                        decoded === undefined
                            ? undefined
                            : runtimeVolumeSnapshotOperationIdParamsSchema.safeParse(
                                  { operationId: decoded }
                              )
                    if (!parsedId?.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid volume snapshot operation id',
                            'invalid_operation_id'
                        )
                    }
                    const operationId = parsedId.data.operationId
                    if (
                        operationId !== CONFORMANCE_VOLUME_SNAPSHOT_OPERATION_ID
                    ) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown volume snapshot operation: ${operationId}`,
                            'operation_not_found'
                        )
                    }
                    return {
                        deleted: true as const,
                        operation: conformanceVolumeSnapshotOperation({
                            kind: 'delete',
                        }),
                    } as never
                }),
            },
            processes: {
                list: implement(
                    runtimeProcessesContract.list,
                    g04Config
                ).handler(({ errors, context }) => {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.read')
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const list = [...processes.values()]
                        .filter(
                            (process) =>
                                process.serviceId === principal.serviceId &&
                                process.deploymentId ===
                                    principal.deploymentId &&
                                process.environment === principal.environment
                        )
                        .map((process) => structuredClone(process))
                    return {
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        processes: list,
                        quota: {
                            maxChildren: 8,
                            createRateLimitPerMinute: 10,
                            killSwitch: false,
                            execEnabled: true,
                            execRequiresApproval: false,
                        },
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                policy: {
                    get: implement(
                        runtimeProcessesContract.policy.get,
                        g04Config
                    ).handler(({ errors, context }) => {
                        assertFeature(errors, 'processes')
                        assertScope(errors, context, 'processes.read')
                        return structuredClone(processPolicy) as never
                    }),
                    update: implement(
                        runtimeProcessesContract.policy.update,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'processes')
                        assertScope(errors, context, 'processes.write')
                        const parsed =
                            runtimeProcessPolicyUpdateInputSchema.safeParse(
                                bodyOfInput(input)
                            )
                        if (!parsed.success) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid process policy update request',
                                'invalid_policy_input'
                            )
                        }
                        const body = parsed.data
                        const hash = hashJson(body)
                        const replay = replayMutation(
                            errors,
                            context,
                            'processes.policy.update',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const weaken = (field: string, message: string) => {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                message,
                                'hardening_policy_weakening_forbidden',
                                {
                                    retryable: false,
                                    details: {
                                        field,
                                        dependency: 'process-policy',
                                        manualPath:
                                            CONFORMANCE_HARDENING_MANUAL_PATH,
                                    },
                                }
                            )
                        }
                        if (body.runAsUid !== undefined && body.runAsUid <= 0)
                            weaken(
                                'runAsUid',
                                'Process policy cannot run as root'
                            )
                        if (body.runAsGid !== undefined && body.runAsGid <= 0)
                            weaken(
                                'runAsGid',
                                'Process policy cannot run as root'
                            )
                        if (body.privileged === true)
                            weaken(
                                'privileged',
                                'Process policy cannot enable privileged containers'
                            )
                        if (
                            body.capabilitiesAdd !== undefined &&
                            body.capabilitiesAdd.length > 0
                        )
                            weaken(
                                'capabilitiesAdd',
                                'Process policy cannot add capabilities'
                            )
                        if (body.readonlyRootfs === false)
                            weaken(
                                'readonlyRootfs',
                                'Process policy must keep the root filesystem read-only'
                            )
                        if (body.noNewPrivileges === false)
                            weaken(
                                'noNewPrivileges',
                                'Process policy must keep no-new-privileges enabled'
                            )
                        if (
                            body.seccompProfile !== undefined &&
                            body.seccompProfile !== 'RuntimeDefault'
                        )
                            weaken(
                                'seccompProfile',
                                'Process policy must keep the RuntimeDefault seccomp profile'
                            )
                        if (
                            body.capabilitiesDrop !== undefined &&
                            !body.capabilitiesDrop.includes('ALL')
                        ) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Process policy must drop ALL Linux capabilities',
                                'capabilities_drop_required',
                                {
                                    retryable: false,
                                    details: {
                                        field: 'capabilitiesDrop',
                                        dependency: 'process-policy',
                                        manualPath:
                                            CONFORMANCE_HARDENING_MANUAL_PATH,
                                    },
                                }
                            )
                        }
                        if (
                            body.revision !== undefined &&
                            body.revision !== Number(processPolicy.revision)
                        ) {
                            failWith(
                                errors,
                                'CONFLICT',
                                context,
                                409,
                                'CONFLICT',
                                'Process policy revision conflict',
                                'row_version_conflict',
                                {
                                    retryable: false,
                                    details: {
                                        currentRevision: processPolicy.revision,
                                    },
                                }
                            )
                        }
                        const { revision: _revision, ...patch } = body
                        processPolicy = {
                            ...processPolicy,
                            ...patch,
                            revision: Number(processPolicy.revision ?? 1) + 1,
                        }
                        rememberMutation(
                            context,
                            'processes.policy.update',
                            hash,
                            processPolicy
                        )
                        return structuredClone(processPolicy) as never
                    }),
                },
                start: implement(
                    runtimeProcessesContract.start,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.write')
                    const rawId = paramsOfInput(input).processId
                    const processId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (processId === undefined || !isUuid(processId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process id',
                            'invalid_process_id'
                        )
                    }
                    const hash = hashJson({ action: 'start', processId })
                    const replay = replayMutation(
                        errors,
                        context,
                        'processes.start',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const process = processes.get(processId)
                    if (process === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown process: ${processId}`,
                            'process_not_found'
                        )
                    }
                    if (testCaseOf(context) === 'engine') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'Container engine is unavailable',
                            'process_engine_unavailable',
                            { retryable: true }
                        )
                    }
                    process.status = 'running'
                    process.stoppedAt = null
                    process.lastError = null
                    process.updatedAt = FIXED_GENERATED_AT
                    rememberMutation(context, 'processes.start', hash, process)
                    return structuredClone(process) as never
                }),
                signal: implement(
                    runtimeProcessesContract.signal,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.write')
                    const rawId = paramsOfInput(input).processId
                    const processId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (processId === undefined || !isUuid(processId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process id',
                            'invalid_process_id'
                        )
                    }
                    const parsedSignal = runtimeProcessSignalSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsedSignal.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process signal request',
                            'invalid_signal'
                        )
                    }
                    const signal = parsedSignal.data.signal
                    const hash = hashJson({
                        action: 'signal',
                        processId,
                        signal,
                    })
                    const replay = replayMutation(
                        errors,
                        context,
                        'processes.signal',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const process = processes.get(processId)
                    if (process === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown process: ${processId}`,
                            'process_not_found'
                        )
                    }
                    if (process.status !== 'running') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Process is not running',
                            'process_not_running',
                            { retryable: false }
                        )
                    }
                    if (testCaseOf(context) === 'signal-unsupported') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            `Signal ${signal} is not supported by the process engine adapter`,
                            'signal_unsupported',
                            {
                                retryable: false,
                                details: {
                                    signal,
                                    dependency: 'docker-engine',
                                    manualPath:
                                        'Operator → Runtime → process engine (use SIGTERM or SIGKILL on the Docker engine adapter)',
                                },
                            }
                        )
                    }
                    process.updatedAt = FIXED_GENERATED_AT
                    rememberMutation(context, 'processes.signal', hash, process)
                    return structuredClone(process) as never
                }),
                get: implement(runtimeProcessesContract.get, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'processes')
                        assertScope(errors, context, 'processes.read')
                        const rawId = paramsOfInput(input).processId
                        const processId = decodePathSegment(
                            typeof rawId === 'string' ? rawId : ''
                        )
                        if (processId === undefined || !isUuid(processId)) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid process id',
                                'invalid_process_id'
                            )
                        }
                        const process = processes.get(processId)
                        if (process === undefined) {
                            failWith(
                                errors,
                                'NOT_FOUND',
                                context,
                                404,
                                'NOT_FOUND',
                                `Unknown process: ${processId}`,
                                'process_not_found'
                            )
                        }
                        return structuredClone(process) as never
                    }
                ),
                create: implement(
                    runtimeProcessesContract.create,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.write')
                    const parsed = runtimeProcessCreateInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process create request',
                            'invalid_process_input'
                        )
                    }
                    const hash = hashJson(parsed.data)
                    const replay = replayMutation(
                        errors,
                        context,
                        'processes.create',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const testCase = testCaseOf(context)
                    if (
                        testCase === 'cosign-unavailable' ||
                        testCase === 'cosign-enforce-unavailable'
                    ) {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Image signature enforcement is unavailable because cosign is not installed',
                            'cosign_enforce_unavailable',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'egress-unavailable') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Default-deny egress policy is unavailable',
                            'egress_default_deny_unavailable',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'kill-switch') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Child process creation is disabled by the kill switch',
                            'kill_switch_active',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'quota' || processes.size >= 8) {
                        failWith(
                            errors,
                            'RESOURCE_EXHAUSTED',
                            context,
                            429,
                            'RESOURCE_EXHAUSTED',
                            'Child process quota exceeded',
                            'quota_exceeded',
                            { retryable: true, retryAfterMs: 1000 }
                        )
                    }
                    if (testCase === 'engine') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'Container engine is unavailable',
                            'engine_unavailable',
                            { retryable: true }
                        )
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const inputData = parsed.data
                    processSequence += 1
                    const id = nextUuid(processSequence)
                    const created = conformanceProcess(principal, {
                        id,
                        name:
                            inputData.name ??
                            `child-${String(processSequence)}`,
                        image: inputData.image,
                        imageDigest: inputData.image.slice(
                            inputData.image.indexOf('@') + 1
                        ),
                        command: inputData.command,
                        ttlSeconds: inputData.ttlSeconds,
                    })
                    processes.set(id, created)
                    rememberMutation(context, 'processes.create', hash, created)
                    return structuredClone(created) as never
                }),
                stop: implement(
                    runtimeProcessesContract.stop,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.write')
                    const rawId = paramsOfInput(input).processId
                    const processId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (processId === undefined || !isUuid(processId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process id',
                            'invalid_process_id'
                        )
                    }
                    const hash = hashJson({ action: 'stop', processId })
                    const replay = replayMutation(
                        errors,
                        context,
                        'processes.stop',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const process = processes.get(processId)
                    if (process === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown process: ${processId}`,
                            'process_not_found'
                        )
                    }
                    process.status = 'stopped'
                    process.stoppedAt = FIXED_GENERATED_AT
                    process.exitCode = 0
                    process.updatedAt = FIXED_GENERATED_AT
                    rememberMutation(context, 'processes.stop', hash, process)
                    return structuredClone(process) as never
                }),
                restart: implement(
                    runtimeProcessesContract.restart,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.write')
                    const rawId = paramsOfInput(input).processId
                    const processId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (processId === undefined || !isUuid(processId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process id',
                            'invalid_process_id'
                        )
                    }
                    const hash = hashJson({ action: 'restart', processId })
                    const replay = replayMutation(
                        errors,
                        context,
                        'processes.restart',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const process = processes.get(processId)
                    if (process === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown process: ${processId}`,
                            'process_not_found'
                        )
                    }
                    process.status = 'running'
                    process.stoppedAt = null
                    process.exitCode = null
                    process.lastError = null
                    process.restartCount = Number(process.restartCount ?? 0) + 1
                    process.updatedAt = FIXED_GENERATED_AT
                    rememberMutation(
                        context,
                        'processes.restart',
                        hash,
                        process
                    )
                    return structuredClone(process) as never
                }),
                logs: implement(
                    runtimeProcessesContract.logs,
                    g04Config
                ).handler(async function* ({
                    input,
                    errors,
                    context,
                    lastEventId,
                }) {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.read')
                    await Promise.resolve()
                    const rawId = paramsOfInput(input).processId
                    const processId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (processId === undefined || !isUuid(processId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process id',
                            'invalid_process_id'
                        )
                    }
                    if (!processes.has(processId)) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown process: ${processId}`,
                            'process_not_found'
                        )
                    }
                    const rawQuery: Record<string, unknown> =
                        isRecord(input) && isRecord(input.query)
                            ? input.query
                            : {}
                    const parsedQuery =
                        runtimeProcessLogsQuerySchema.safeParse(rawQuery)
                    if (!parsedQuery.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process logs query',
                            'invalid_query'
                        )
                    }
                    if (testCaseOf(context) === 'cursor-expired') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Process log stream cursor is beyond retention',
                            'cursor_expired',
                            {
                                retryable: false,
                                details: { retainedAfter: 'plog_1' },
                            }
                        )
                    }
                    const afterQuery = parsedQuery.data.after
                    const rawCursor = afterQuery ?? lastEventId
                    let afterIndex: number | undefined
                    if (rawCursor !== undefined) {
                        if (rawCursor.length === 0 || rawCursor.length > 512) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid process log stream cursor',
                                'invalid_cursor'
                            )
                        }
                        const match = /^plog_([0-9]+)$/u.exec(rawCursor)
                        if (match === null) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid process log stream cursor',
                                'invalid_cursor'
                            )
                        }
                        const numeric = Number.parseInt(match[1] ?? '', 10)
                        if (numeric < 1) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Process log stream cursor is beyond retention',
                                'cursor_expired',
                                {
                                    retryable: false,
                                    details: { retainedAfter: 'plog_1' },
                                }
                            )
                        }
                        afterIndex = numeric
                    }
                    let lines = conformanceProcessLogs(processId).filter(
                        (line) => {
                            if (afterIndex === undefined) return true
                            const numeric = Number.parseInt(
                                String(line.id).slice('plog_'.length),
                                10
                            )
                            return numeric > afterIndex
                        }
                    )
                    const tail = parsedQuery.data.tail
                    if (tail === 0) lines = []
                    else lines = lines.slice(-tail)
                    lines = lines.slice(0, parsedQuery.data.limit)
                    for (const line of lines) {
                        yield withEventMeta(line, {
                            id: String(line.id),
                        }) as never
                    }
                }),
                exec: implement(
                    runtimeProcessesContract.exec,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'processes')
                    assertScope(errors, context, 'processes.exec')
                    const parsed = runtimeProcessExecInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid process exec request',
                            'invalid_exec_input'
                        )
                    }
                    const hash = hashJson(parsed.data)
                    const replay = replayMutation(
                        errors,
                        context,
                        'processes.exec',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const testCase = testCaseOf(context)
                    if (
                        testCase === 'approval' ||
                        testCase === 'exec-approval'
                    ) {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Process exec requires approval before it can run',
                            'exec_approval_required',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'egress-unavailable') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Default-deny egress policy is unavailable',
                            'egress_default_deny_unavailable',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'kill-switch') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Process exec is disabled by the kill switch',
                            'kill_switch_active',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'quota') {
                        failWith(
                            errors,
                            'RESOURCE_EXHAUSTED',
                            context,
                            429,
                            'RESOURCE_EXHAUSTED',
                            'Process exec quota exceeded',
                            'quota_exceeded',
                            { retryable: true, retryAfterMs: 1000 }
                        )
                    }
                    if (testCase === 'engine') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'Container engine is unavailable',
                            'engine_unavailable',
                            { retryable: true }
                        )
                    }
                    const inputData = parsed.data
                    const process = processes.get(inputData.processId)
                    if (process === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown process: ${inputData.processId}`,
                            'process_not_found'
                        )
                    }
                    if (process.status !== 'running') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Process is not running',
                            'process_not_running',
                            { retryable: false }
                        )
                    }
                    execSequence += 1
                    const exec = {
                        execId: nextUuid(execSequence),
                        processId: inputData.processId,
                        exitCode: 0,
                        output: 'conformance exec output\n',
                        outputTruncated: false,
                        timedOut: false,
                        durationMs: 12,
                        commandDigest: `sha256:${hashJson(inputData.command)}`,
                        auditId: 'audit_exec_conformance',
                        executedAt: FIXED_GENERATED_AT,
                    }
                    rememberMutation(context, 'processes.exec', hash, exec)
                    return exec
                }),
                tasks: {
                    run: implement(
                        runtimeProcessesContract.tasks.run,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'processes')
                        assertScope(errors, context, 'processes.write')
                        const parsed = runtimeProcessTaskInputSchema.safeParse(
                            bodyOfInput(input)
                        )
                        if (!parsed.success) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid process task request',
                                'invalid_task_input'
                            )
                        }
                        const hash = hashJson(parsed.data)
                        const replay = replayMutation(
                            errors,
                            context,
                            'processes.tasks.run',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const testCase = testCaseOf(context)
                        if (
                            testCase === 'cosign-unavailable' ||
                            testCase === 'cosign-enforce-unavailable'
                        ) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Image signature enforcement is unavailable because cosign is not installed',
                                'cosign_enforce_unavailable',
                                { retryable: false }
                            )
                        }
                        if (testCase === 'egress-unavailable') {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Default-deny egress policy is unavailable',
                                'egress_default_deny_unavailable',
                                { retryable: false }
                            )
                        }
                        if (testCase === 'kill-switch') {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Process task execution is disabled by the kill switch',
                                'kill_switch_active',
                                { retryable: false }
                            )
                        }
                        if (testCase === 'quota') {
                            failWith(
                                errors,
                                'RESOURCE_EXHAUSTED',
                                context,
                                429,
                                'RESOURCE_EXHAUSTED',
                                'Process task quota exceeded',
                                'quota_exceeded',
                                { retryable: true, retryAfterMs: 1000 }
                            )
                        }
                        if (testCase === 'engine') {
                            failWith(
                                errors,
                                'UNAVAILABLE',
                                context,
                                503,
                                'UNAVAILABLE',
                                'Container engine is unavailable',
                                'engine_unavailable',
                                { retryable: true }
                            )
                        }
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const inputData = parsed.data
                        taskSequence += 1
                        const task = conformanceTask(principal, {
                            taskId: nextUuid(taskSequence),
                            command: inputData.command,
                            timeoutMs: inputData.timeoutMs,
                            ttlSeconds: inputData.ttlSeconds,
                            maxOutputBytes: inputData.maxOutputBytes,
                        })
                        tasks.set(String(task.taskId), task)
                        rememberMutation(
                            context,
                            'processes.tasks.run',
                            hash,
                            task
                        )
                        return structuredClone(task) as never
                    }),
                    get: implement(
                        runtimeProcessesContract.tasks.get,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'processes')
                        assertScope(errors, context, 'processes.read')
                        const rawId = paramsOfInput(input).taskId
                        const taskId = decodePathSegment(
                            typeof rawId === 'string' ? rawId : ''
                        )
                        if (taskId === undefined || !isUuid(taskId)) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid task id',
                                'invalid_task_id'
                            )
                        }
                        const task = tasks.get(taskId)
                        if (task === undefined) {
                            failWith(
                                errors,
                                'NOT_FOUND',
                                context,
                                404,
                                'NOT_FOUND',
                                `Unknown process task: ${taskId}`,
                                'task_not_found'
                            )
                        }
                        return structuredClone(task) as never
                    }),
                },
            },
            jobs: {
                list: implement(runtimeJobsContract.list, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'jobs')
                        assertScope(errors, context, 'jobs.read')
                        const rawQuery =
                            isRecord(input) && isRecord(input.query)
                                ? input.query
                                : {}
                        const parsedQuery =
                            runtimeJobsListQuerySchema.safeParse(rawQuery)
                        if (!parsedQuery.success) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid jobs list query',
                                'invalid_query'
                            )
                        }
                        if (testCaseOf(context) === 'cursor-expired') {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Jobs cursor is beyond retention',
                                'cursor_expired',
                                { retryable: false }
                            )
                        }
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const query = parsedQuery.data
                        const filtered = [...jobs.values()].filter(
                            (job) =>
                                job.serviceId === principal.serviceId &&
                                job.deploymentId === principal.deploymentId &&
                                job.environment === principal.environment &&
                                (query.status === undefined ||
                                    job.status === query.status)
                        )
                        let offset = 0
                        if (query.cursor !== undefined) {
                            const match = /^jobc_([0-9]+)$/u.exec(query.cursor)
                            if (match === null) {
                                failWith(
                                    errors,
                                    'INVALID_ARGUMENT',
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    'Invalid jobs list cursor',
                                    'invalid_cursor'
                                )
                            }
                            offset = Number.parseInt(match[1] ?? '', 10)
                            if (offset > filtered.length) {
                                failWith(
                                    errors,
                                    'INVALID_ARGUMENT',
                                    context,
                                    400,
                                    'INVALID_ARGUMENT',
                                    'Invalid jobs list cursor',
                                    'invalid_cursor'
                                )
                            }
                        }
                        const page = filtered.slice(
                            offset,
                            offset + query.limit
                        )
                        const nextOffset = offset + page.length
                        const truncated = nextOffset < filtered.length
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            jobs: page.map((job) => structuredClone(job)),
                            nextCursor: truncated
                                ? `jobc_${String(nextOffset)}`
                                : null,
                            truncated,
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }
                ),
                get: implement(runtimeJobsContract.get, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'jobs')
                        assertScope(errors, context, 'jobs.read')
                        const rawId = paramsOfInput(input).jobId
                        const jobId = decodePathSegment(
                            typeof rawId === 'string' ? rawId : ''
                        )
                        if (jobId === undefined || !isUuid(jobId)) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid job id',
                                'invalid_job_id'
                            )
                        }
                        const job = jobs.get(jobId)
                        if (job === undefined) {
                            failWith(
                                errors,
                                'NOT_FOUND',
                                context,
                                404,
                                'NOT_FOUND',
                                `Unknown job: ${jobId}`,
                                'job_not_found'
                            )
                        }
                        return structuredClone(job) as never
                    }
                ),
                create: implement(
                    runtimeJobsContract.create,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'jobs')
                    assertScope(errors, context, 'jobs.write')
                    const parsed = runtimeJobEnqueueInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid job enqueue request',
                            'invalid_job_input'
                        )
                    }
                    const inputData = parsed.data
                    if (
                        Buffer.byteLength(
                            JSON.stringify(inputData.payload),
                            'utf8'
                        ) > RUNTIME_JOB_PAYLOAD_MAX_BYTES
                    ) {
                        failPayloadTooLarge(
                            errors,
                            context,
                            `Job payload must be at most ${String(RUNTIME_JOB_PAYLOAD_MAX_BYTES)} bytes`
                        )
                    }
                    if (testCaseOf(context) === 'payload-too-large') {
                        failPayloadTooLarge(
                            errors,
                            context,
                            `Job payload must be at most ${String(RUNTIME_JOB_PAYLOAD_MAX_BYTES)} bytes`
                        )
                    }
                    const hash = hashJson(inputData)
                    const replay = replayMutation(
                        errors,
                        context,
                        'jobs.create',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const testCase = testCaseOf(context)
                    if (testCase === 'quota') {
                        failWith(
                            errors,
                            'RESOURCE_EXHAUSTED',
                            context,
                            429,
                            'RESOURCE_EXHAUSTED',
                            'Job enqueue quota exceeded',
                            'quota_exceeded',
                            { retryable: true, retryAfterMs: 1000 }
                        )
                    }
                    if (testCase === 'kill-switch') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Job enqueue is disabled by the kill switch',
                            'kill_switch_active',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'engine') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'Job queue is unavailable',
                            'engine_unavailable',
                            { retryable: true }
                        )
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    jobSequence += 1
                    const job = conformanceJob(principal, {
                        id: nextUuid(jobSequence),
                        name: inputData.name,
                        status: 'queued',
                        payload: inputData.payload,
                        maxAttempts: inputData.maxAttempts,
                        timeoutMs: inputData.timeoutMs,
                        ttlSeconds: inputData.ttlSeconds,
                    })
                    jobs.set(String(job.id), job)
                    rememberMutation(context, 'jobs.create', hash, job)
                    return structuredClone(job) as never
                }),
                await: implement(runtimeJobsContract.await, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'jobs')
                        assertScope(errors, context, 'jobs.read')
                        const rawId = paramsOfInput(input).jobId
                        const jobId = decodePathSegment(
                            typeof rawId === 'string' ? rawId : ''
                        )
                        if (jobId === undefined || !isUuid(jobId)) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid job id',
                                'invalid_job_id'
                            )
                        }
                        const parsed = runtimeJobAwaitInputSchema.safeParse(
                            actionBodyOf(input)
                        )
                        if (!parsed.success) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid job await request',
                                'invalid_await_input'
                            )
                        }
                        const job = jobs.get(jobId)
                        if (job === undefined) {
                            failWith(
                                errors,
                                'NOT_FOUND',
                                context,
                                404,
                                'NOT_FOUND',
                                `Unknown job: ${jobId}`,
                                'job_not_found'
                            )
                        }
                        const testCase = testCaseOf(context)
                        if (
                            testCase === 'conflict' ||
                            testCase === 'await-conflict' ||
                            testCase === 'job-conflict'
                        ) {
                            failWith(
                                errors,
                                'CONFLICT',
                                context,
                                409,
                                'CONFLICT',
                                'Job is not awaitable in its current state',
                                'job_conflict',
                                { retryable: false }
                            )
                        }
                        if (
                            testCase === 'timeout' ||
                            testCase === 'await-timeout' ||
                            testCase === 'job-timeout'
                        ) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Job did not reach a terminal state before the await timeout',
                                'await_timeout',
                                { retryable: false }
                            )
                        }
                        return structuredClone(job) as never
                    }
                ),
                cancel: implement(
                    runtimeJobsContract.cancel,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'jobs')
                    assertScope(errors, context, 'jobs.write')
                    const rawId = paramsOfInput(input).jobId
                    const jobId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (jobId === undefined || !isUuid(jobId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid job id',
                            'invalid_job_id'
                        )
                    }
                    const hash = hashJson({ jobId })
                    const replay = replayMutation(
                        errors,
                        context,
                        'jobs.cancel',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const job = jobs.get(jobId)
                    if (job === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown job: ${jobId}`,
                            'job_not_found'
                        )
                    }
                    if (job.status === 'completed' || job.status === 'failed') {
                        failWith(
                            errors,
                            'CONFLICT',
                            context,
                            409,
                            'CONFLICT',
                            `Job cannot be cancelled from status ${job.status}`,
                            'job_not_cancellable',
                            { retryable: false }
                        )
                    }
                    if (job.status !== 'cancelled') {
                        job.status = 'cancelled'
                        job.cancelledAt = FIXED_GENERATED_AT
                        job.updatedAt = FIXED_GENERATED_AT
                    }
                    rememberMutation(context, 'jobs.cancel', hash, job)
                    return structuredClone(job) as never
                }),
            },
            schedules: {
                list: implement(
                    runtimeSchedulesContract.list,
                    g04Config
                ).handler(({ errors, context }) => {
                    assertFeature(errors, 'schedules')
                    assertScope(errors, context, 'schedules.read')
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const list = [...schedules.values()]
                        .filter(
                            (schedule) =>
                                schedule.serviceId === principal.serviceId &&
                                schedule.deploymentId ===
                                    principal.deploymentId &&
                                schedule.environment === principal.environment
                        )
                        .map((schedule) => structuredClone(schedule))
                    return {
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        schedules: list,
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                get: implement(runtimeSchedulesContract.get, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'schedules')
                        assertScope(errors, context, 'schedules.read')
                        const rawId = paramsOfInput(input).scheduleId
                        const scheduleId = decodePathSegment(
                            typeof rawId === 'string' ? rawId : ''
                        )
                        if (scheduleId === undefined || !isUuid(scheduleId)) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid schedule id',
                                'invalid_schedule_id'
                            )
                        }
                        const schedule = schedules.get(scheduleId)
                        if (schedule === undefined) {
                            failWith(
                                errors,
                                'NOT_FOUND',
                                context,
                                404,
                                'NOT_FOUND',
                                `Unknown schedule: ${scheduleId}`,
                                'schedule_not_found'
                            )
                        }
                        return structuredClone(schedule) as never
                    }
                ),
                create: implement(
                    runtimeSchedulesContract.create,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'schedules')
                    assertScope(errors, context, 'schedules.manage')
                    const parsed = runtimeScheduleCreateInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid schedule create request',
                            'invalid_schedule_input'
                        )
                    }
                    const inputData = parsed.data
                    const hash = hashJson(inputData)
                    const replay = replayMutation(
                        errors,
                        context,
                        'schedules.create',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const testCase = testCaseOf(context)
                    if (
                        testCase === 'placement-unsupported' ||
                        inputData.placement !== 'docker'
                    ) {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            `Schedule placement '${inputData.placement}' is not supported by this runtime`,
                            'placement_unsupported',
                            {
                                retryable: false,
                                details: {
                                    placement: inputData.placement,
                                    supportedPlacements: ['docker'],
                                },
                            }
                        )
                    }
                    if (testCase === 'quota') {
                        failWith(
                            errors,
                            'RESOURCE_EXHAUSTED',
                            context,
                            429,
                            'RESOURCE_EXHAUSTED',
                            'Schedule quota exceeded',
                            'quota_exceeded',
                            { retryable: true, retryAfterMs: 1000 }
                        )
                    }
                    if (testCase === 'engine') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'Schedule scheduler is unavailable',
                            'engine_unavailable',
                            { retryable: true }
                        )
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    scheduleSequence += 1
                    const schedule = conformanceSchedule(principal, {
                        id: nextUuid(scheduleSequence),
                        name: inputData.name,
                        description: inputData.description ?? null,
                        kind: inputData.kind,
                        expression: inputData.expression,
                        timezone: inputData.timezone ?? null,
                        overlap: inputData.overlap,
                        command: inputData.command,
                        placement: inputData.placement,
                        nextRunAt:
                            inputData.kind === 'interval' &&
                            /^[0-9]+$/u.test(inputData.expression)
                                ? isoSecondsAfter(
                                      FIXED_GENERATED_AT,
                                      Number.parseInt(inputData.expression, 10)
                                  )
                                : '2026-01-02T02:00:00.000Z',
                    })
                    schedules.set(String(schedule.id), schedule)
                    scheduleRuns.set(String(schedule.id), [])
                    rememberMutation(
                        context,
                        'schedules.create',
                        hash,
                        schedule
                    )
                    return structuredClone(schedule) as never
                }),
                update: implement(
                    runtimeSchedulesContract.update,
                    g04Config
                ).handler(
                    ({ input, errors, context }) =>
                        handleScheduleAction(
                            'update',
                            input,
                            errors,
                            context
                        ) as never
                ),
                delete: implement(
                    runtimeSchedulesContract.delete,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'schedules')
                    assertScope(errors, context, 'schedules.manage')
                    const rawId = paramsOfInput(input).scheduleId
                    const scheduleId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (scheduleId === undefined || !isUuid(scheduleId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid schedule id',
                            'invalid_schedule_id'
                        )
                    }
                    const hash = hashJson({ scheduleId })
                    const replay = replayMutation(
                        errors,
                        context,
                        'schedules.delete',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const schedule = schedules.get(scheduleId)
                    if (schedule === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown schedule: ${scheduleId}`,
                            'schedule_not_found'
                        )
                    }
                    schedules.delete(scheduleId)
                    scheduleRuns.delete(scheduleId)
                    const deleted = structuredClone(schedule)
                    rememberMutation(
                        context,
                        'schedules.delete',
                        hash,
                        schedule
                    )
                    return deleted as never
                }),
                pause: implement(
                    runtimeSchedulesContract.pause,
                    g04Config
                ).handler(
                    ({ input, errors, context }) =>
                        handleScheduleAction(
                            'pause',
                            input,
                            errors,
                            context
                        ) as never
                ),
                resume: implement(
                    runtimeSchedulesContract.resume,
                    g04Config
                ).handler(
                    ({ input, errors, context }) =>
                        handleScheduleAction(
                            'resume',
                            input,
                            errors,
                            context
                        ) as never
                ),
                runNow: implement(
                    runtimeSchedulesContract.runNow,
                    g04Config
                ).handler(
                    ({ input, errors, context }) =>
                        handleScheduleAction(
                            'runNow',
                            input,
                            errors,
                            context
                        ) as never
                ),
                runs: implement(
                    runtimeSchedulesContract.runs,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'schedules')
                    assertScope(errors, context, 'schedules.read')
                    const rawId = paramsOfInput(input).scheduleId
                    const scheduleId = decodePathSegment(
                        typeof rawId === 'string' ? rawId : ''
                    )
                    if (scheduleId === undefined || !isUuid(scheduleId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid schedule id',
                            'invalid_schedule_id'
                        )
                    }
                    if (!schedules.has(scheduleId)) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown schedule: ${scheduleId}`,
                            'schedule_not_found'
                        )
                    }
                    const rawQuery: Record<string, unknown> =
                        isRecord(input) && isRecord(input.query)
                            ? input.query
                            : {}
                    const parsedQuery =
                        runtimeScheduleRunsListQuerySchema.safeParse(rawQuery)
                    if (!parsedQuery.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid schedule runs query',
                            'invalid_query'
                        )
                    }
                    if (testCaseOf(context) === 'cursor-expired') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Schedule runs cursor is beyond retention',
                            'cursor_expired',
                            { retryable: false }
                        )
                    }
                    const runs = scheduleRuns.get(scheduleId) ?? []
                    let offset = 0
                    const query = parsedQuery.data
                    if (query.cursor !== undefined) {
                        const match = /^srun_([0-9]+)$/u.exec(query.cursor)
                        if (match === null) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid schedule runs cursor',
                                'invalid_cursor'
                            )
                        }
                        offset = Number.parseInt(match[1] ?? '', 10)
                        if (offset > runs.length) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid schedule runs cursor',
                                'invalid_cursor'
                            )
                        }
                    }
                    const page = runs.slice(offset, offset + query.limit)
                    const nextOffset = offset + page.length
                    const truncated = nextOffset < runs.length
                    return {
                        scheduleId,
                        runs: page.map((run) => structuredClone(run)),
                        nextCursor: truncated
                            ? `srun_${String(nextOffset)}`
                            : null,
                        truncated,
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                getRun: implement(
                    runtimeSchedulesContract.getRun,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'schedules')
                    assertScope(errors, context, 'schedules.read')
                    const params = paramsOfInput(input)
                    const scheduleId = decodePathSegment(
                        typeof params.scheduleId === 'string'
                            ? params.scheduleId
                            : ''
                    )
                    const runId = decodePathSegment(
                        typeof params.runId === 'string' ? params.runId : ''
                    )
                    if (scheduleId === undefined || !isUuid(scheduleId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid schedule id',
                            'invalid_schedule_id'
                        )
                    }
                    if (runId === undefined || !isUuid(runId)) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid schedule run id',
                            'invalid_run_id'
                        )
                    }
                    if (!schedules.has(scheduleId)) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown schedule: ${scheduleId}`,
                            'schedule_not_found'
                        )
                    }
                    const run = (scheduleRuns.get(scheduleId) ?? []).find(
                        (candidate) => candidate.id === runId
                    )
                    if (run === undefined) {
                        failWith(
                            errors,
                            'NOT_FOUND',
                            context,
                            404,
                            'NOT_FOUND',
                            `Unknown schedule run: ${runId}`,
                            'run_not_found'
                        )
                    }
                    return structuredClone(run) as never
                }),
            },
            events: {
                publish: implement(
                    runtimeEventsContract.publish,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'events')
                    assertScope(errors, context, 'events.publish')
                    const parsed = runtimeEventPublishInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid event publish request',
                            'invalid_event_input'
                        )
                    }
                    const inputData = parsed.data
                    if (
                        Buffer.byteLength(
                            JSON.stringify(inputData.payload),
                            'utf8'
                        ) > RUNTIME_EVENT_PAYLOAD_MAX_BYTES
                    ) {
                        failPayloadTooLarge(
                            errors,
                            context,
                            `Event payload must be at most ${String(RUNTIME_EVENT_PAYLOAD_MAX_BYTES)} bytes`
                        )
                    }
                    const hash = hashJson(inputData)
                    const replay = replayMutation(
                        errors,
                        context,
                        'events.publish',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const testCase = testCaseOf(context)
                    if (testCase === 'payload-too-large') {
                        failPayloadTooLarge(
                            errors,
                            context,
                            `Event payload must be at most ${String(RUNTIME_EVENT_PAYLOAD_MAX_BYTES)} bytes`
                        )
                    }
                    if (testCase === 'quota') {
                        failWith(
                            errors,
                            'RESOURCE_EXHAUSTED',
                            context,
                            429,
                            'RESOURCE_EXHAUSTED',
                            'Event publish quota exceeded',
                            'quota_exceeded',
                            { retryable: true, retryAfterMs: 1000 }
                        )
                    }
                    if (testCase === 'event-conflict') {
                        failWith(
                            errors,
                            'CONFLICT',
                            context,
                            409,
                            'CONFLICT',
                            'eventId was already published with a different payload',
                            'event_conflict',
                            { retryable: false }
                        )
                    }
                    const fingerprint = eventFingerprint({
                        eventId: inputData.eventId,
                        type: inputData.type,
                        category: inputData.category,
                        payload: inputData.payload,
                    })
                    const existing = eventsById.get(inputData.eventId)
                    if (existing !== undefined) {
                        if (existing.fingerprint !== fingerprint) {
                            failWith(
                                errors,
                                'CONFLICT',
                                context,
                                409,
                                'CONFLICT',
                                'eventId was already published with a different payload',
                                'event_conflict',
                                { retryable: false }
                            )
                        }
                        const replayed = {
                            ...structuredClone(existing.response),
                            replayed: true,
                        }
                        rememberMutation(
                            context,
                            'events.publish',
                            hash,
                            replayed
                        )
                        return replayed as never
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    eventSequence += 1
                    const sequence = String(eventSequence)
                    const publishedAt =
                        inputData.occurredAt ?? FIXED_GENERATED_AT
                    const responseBody = {
                        eventId: inputData.eventId,
                        type: inputData.type,
                        category: inputData.category,
                        accepted: true,
                        replayed: false,
                        publishedAt,
                    }
                    const lifecycle = {
                        eventId: inputData.eventId,
                        sequence,
                        type: inputData.type,
                        category: inputData.category,
                        source: 'publish',
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        payload: inputData.payload,
                        publishedAt,
                    }
                    eventsById.set(inputData.eventId, {
                        fingerprint,
                        response: responseBody,
                        lifecycle,
                    })
                    lifecycleEvents.push(lifecycle)
                    rememberMutation(
                        context,
                        'events.publish',
                        hash,
                        responseBody
                    )
                    return responseBody as never
                }),
                lifecycle: implement(
                    runtimeEventsContract.lifecycle,
                    g04Config
                ).handler(async function* ({
                    input,
                    errors,
                    context,
                    lastEventId,
                }) {
                    assertFeature(errors, 'events')
                    assertScope(errors, context, 'events.read')
                    await Promise.resolve()
                    const rawQuery: Record<string, unknown> =
                        isRecord(input) && isRecord(input.query)
                            ? input.query
                            : {}
                    const parsedQuery =
                        runtimeLifecycleStreamQuerySchema.safeParse(rawQuery)
                    if (!parsedQuery.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid lifecycle stream query',
                            'invalid_query'
                        )
                    }
                    if (testCaseOf(context) === 'cursor-expired') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'Lifecycle event cursor is beyond retention',
                            'cursor_expired',
                            { retryable: false }
                        )
                    }
                    const afterQuery = parsedQuery.data.after
                    const rawCursor = afterQuery ?? lastEventId
                    const cursor =
                        rawCursor === undefined
                            ? undefined
                            : decodeRuntimeEventCursor(rawCursor)
                    if (rawCursor !== undefined && cursor === null) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid lifecycle stream cursor',
                            'invalid_cursor'
                        )
                    }
                    if (cursor !== undefined && cursor !== null) {
                        const numericSequence = /^[0-9]+$/u.test(
                            cursor.sequence
                        )
                            ? Number.parseInt(cursor.sequence, 10)
                            : Number.NaN
                        if (
                            cursor.publishedAtMs <
                                Date.parse(FIXED_RETENTION_FROM) ||
                            numericSequence === 0
                        ) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Lifecycle event cursor is beyond retention',
                                'cursor_expired',
                                { retryable: false }
                            )
                        }
                    }
                    let events = [...lifecycleEvents]
                    if (cursor !== undefined && cursor !== null) {
                        events = events.filter((event) => {
                            const publishedAtMs = Date.parse(
                                String(event.publishedAt)
                            )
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
                            (event) =>
                                event.category === parsedQuery.data.category
                        )
                    }
                    const tail = parsedQuery.data.tail
                    if (tail === 0) events = []
                    else events = events.slice(-tail)
                    for (const event of events) {
                        const id = encodeRuntimeEventCursor({
                            sequence: String(event.sequence),
                            publishedAt: String(event.publishedAt),
                        })
                        yield withEventMeta(event, { id }) as never
                    }
                }),
            },
            peer: {
                assertion: implement(
                    runtimePeerContract.assertion,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'auth')
                    assertScope(errors, context, 'auth.peer')
                    const parsed = peerAssertionMintInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid peer assertion request',
                            'invalid_peer_input'
                        )
                    }
                    const inputData = parsed.data
                    const hash = hashJson(inputData)
                    const replay = replayMutation(
                        errors,
                        context,
                        'auth.peerAssertion',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const testCase = testCaseOf(context)
                    if (testCase === 'unavailable') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'Platform secret ring is unavailable',
                            'platform_secret_unavailable',
                            { retryable: true }
                        )
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    if (inputData.targetServiceId === principal.serviceId) {
                        failWith(
                            errors,
                            'PERMISSION_DENIED',
                            context,
                            403,
                            'PERMISSION_DENIED',
                            'A service cannot mint a peer assertion for itself',
                            'source_target_conflict',
                            { retryable: false }
                        )
                    }
                    if (
                        testCase === 'grant-missing' ||
                        inputData.targetServiceId === 'svc_ungranted'
                    ) {
                        failWith(
                            errors,
                            'PERMISSION_DENIED',
                            context,
                            403,
                            'PERMISSION_DENIED',
                            'No peer grant permits this source and target service',
                            'grant_missing',
                            { retryable: false }
                        )
                    }
                    if (
                        testCase === 'wrong-audience' ||
                        inputData.audience !== 'peer'
                    ) {
                        failWith(
                            errors,
                            'PERMISSION_DENIED',
                            context,
                            403,
                            'PERMISSION_DENIED',
                            'The requested audience is not allowed by this peer grant',
                            'wrong_audience',
                            { retryable: false }
                        )
                    }
                    if (
                        inputData.scopes.some((scope) => scope !== 'peer.read')
                    ) {
                        failWith(
                            errors,
                            'PERMISSION_DENIED',
                            context,
                            403,
                            'PERMISSION_DENIED',
                            'A requested peer scope is not granted',
                            'scope_not_granted',
                            { retryable: false }
                        )
                    }
                    const result = {
                        assertion: CONFORMANCE_PEER_ASSERTION,
                        tokenType: 'Bearer' as const,
                        audience: inputData.audience,
                        sourceServiceId: principal.serviceId,
                        targetServiceId: inputData.targetServiceId,
                        expiresAt: isoSecondsAfter(
                            FIXED_GENERATED_AT,
                            inputData.ttlSeconds ?? 60
                        ),
                        keyId: 'pk_conformance_1',
                        keyGeneration: 1,
                    }
                    rememberMutation(
                        context,
                        'auth.peerAssertion',
                        hash,
                        result
                    )
                    return result
                }),
                verify: implement(
                    runtimePeerContract.verify,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'auth')
                    assertScope(errors, context, 'auth.verify')
                    const parsed = peerAssertionVerifyInputSchema.safeParse(
                        bodyOfInput(input)
                    )
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid peer verification request',
                            'invalid_peer_input'
                        )
                    }
                    const inputData = parsed.data
                    const hash = hashJson(inputData)
                    const replay = replayMutation(
                        errors,
                        context,
                        'auth.peerVerify',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const testCase = testCaseOf(context)
                    const parts = inputData.assertion.split('.')
                    if (
                        testCase === 'malformed' ||
                        parts.length !== 2 ||
                        (parts[0] ?? '') === '' ||
                        (parts[1] ?? '') === ''
                    ) {
                        failWith(
                            errors,
                            'UNAUTHENTICATED',
                            context,
                            401,
                            'UNAUTHENTICATED',
                            'Peer assertion is malformed',
                            'malformed',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'expired') {
                        failWith(
                            errors,
                            'UNAUTHENTICATED',
                            context,
                            401,
                            'UNAUTHENTICATED',
                            'Peer assertion rejected (expired)',
                            'expired',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'revoked') {
                        failWith(
                            errors,
                            'PERMISSION_DENIED',
                            context,
                            403,
                            'PERMISSION_DENIED',
                            'Peer assertion or grant is revoked',
                            'assertion_revoked',
                            { retryable: false }
                        )
                    }
                    if (testCase === 'unavailable') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'Peer authorization is unavailable',
                            'peer_unavailable',
                            { retryable: true }
                        )
                    }
                    if (inputData.audience !== 'peer') {
                        failWith(
                            errors,
                            'PERMISSION_DENIED',
                            context,
                            403,
                            'PERMISSION_DENIED',
                            'Peer assertion audience does not match the verifier audience',
                            'wrong_audience',
                            { retryable: false }
                        )
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const result = {
                        verified: true as const,
                        audience: inputData.audience,
                        sourceServiceId: 'svc_source',
                        targetServiceId: principal.serviceId,
                        organizationId:
                            principal.organizationId ?? DEFAULT_ORGANIZATION_ID,
                        projectId: principal.projectId,
                        environmentId:
                            principal.environmentId ?? DEFAULT_ENVIRONMENT_ID,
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
                    rememberMutation(context, 'auth.peerVerify', hash, result)
                    return result
                }),
            },
            accessLog: {
                query: implement(
                    runtimeAccessLogRouterContract.query,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'access_log')
                    assertScope(errors, context, 'access_log.read')
                    const rawQuery: Record<string, unknown> =
                        isRecord(input) && isRecord(input.query)
                            ? input.query
                            : {}
                    const rawWindow = rawQuery.window
                    if (
                        rawWindow !== undefined &&
                        (typeof rawWindow !== 'string' ||
                            !(rawWindow in ACCESS_LOG_WINDOW_MS))
                    ) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Access-log window is not supported',
                            'invalid_window',
                            { retryable: false }
                        )
                    }
                    const parsed = accessLogQuerySchema.safeParse(rawQuery)
                    if (!parsed.success) {
                        failWith(
                            errors,
                            'INVALID_ARGUMENT',
                            context,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid access-log query',
                            'invalid_query'
                        )
                    }
                    const query = parsed.data
                    const testCase = testCaseOf(context)
                    if (testCase === 'source-unconfigured') {
                        failWith(
                            errors,
                            'FAILED_PRECONDITION',
                            context,
                            412,
                            'FAILED_PRECONDITION',
                            'No ingress host is attributed to this service, so the Traefik access log source is unconfigured',
                            'access_log_source_unconfigured',
                            {
                                retryable: false,
                                details: {
                                    dependency: 'traefik-access-log',
                                    manualPath: ACCESS_LOG_MANUAL_PATH,
                                },
                            }
                        )
                    }
                    if (testCase === 'unavailable') {
                        failWith(
                            errors,
                            'UNAVAILABLE',
                            context,
                            503,
                            'UNAVAILABLE',
                            'The access log store is unavailable',
                            'access_log_unavailable',
                            {
                                retryable: true,
                                details: {
                                    dependency: 'traefik-access-log',
                                    manualPath: ACCESS_LOG_MANUAL_PATH,
                                    retryable: true,
                                },
                            }
                        )
                    }
                    if (query.cursor !== undefined) {
                        const match = /^al_([0-9]+)$/u.exec(query.cursor)
                        if (match === null) {
                            failWith(
                                errors,
                                'INVALID_ARGUMENT',
                                context,
                                400,
                                'INVALID_ARGUMENT',
                                'Access-log cursor is malformed',
                                'invalid_cursor'
                            )
                        }
                        const numeric = Number.parseInt(match[1] ?? '', 10)
                        if (numeric < 1) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Access-log cursor is expired or belongs to another query',
                                'cursor_expired',
                                { retryable: false }
                            )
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
                            failWith(
                                errors,
                                'PERMISSION_DENIED',
                                context,
                                403,
                                'PERMISSION_DENIED',
                                'Hostname or wildcard host is not valid',
                                'invalid_host',
                                { retryable: false }
                            )
                        }
                        if (host !== 'api.example.com') {
                            failWith(
                                errors,
                                'PERMISSION_DENIED',
                                context,
                                403,
                                'PERMISSION_DENIED',
                                'Hostname is not attributed to this service',
                                'host_not_owned',
                                { retryable: false }
                            )
                        }
                    }
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const windowMs = ACCESS_LOG_WINDOW_MS[query.window]
                    const toMs = Date.parse(FIXED_GENERATED_AT)
                    const from = new Date(toMs - windowMs).toISOString()
                    const latencyBuckets = ACCESS_LOG_LATENCY_BUCKETS.map(
                        (label) => ({
                            label,
                            count: label === '<50ms' ? 1 : 0,
                        })
                    )
                    const sources = accessLogSourceFixtures()
                    if (query.source !== 'all' && query.source !== 'traefik') {
                        return {
                            serviceId: principal.serviceId,
                            window: query.window,
                            from,
                            to: FIXED_GENERATED_AT,
                            generatedAt: FIXED_GENERATED_AT,
                            totalRequests: 0,
                            sampleCount: 0,
                            truncated: false,
                            nextCursor: null,
                            statusClasses: {
                                '1xx': 0,
                                '2xx': 0,
                                '3xx': 0,
                                '4xx': 0,
                                '5xx': 0,
                            },
                            hostnames: [],
                            paths: [],
                            latency: {
                                count: 0,
                                avgMs: null,
                                p50Ms: null,
                                p95Ms: null,
                                maxMs: null,
                                buckets: ACCESS_LOG_LATENCY_BUCKETS.map(
                                    (label) => ({ label, count: 0 })
                                ),
                            },
                            events: [],
                            sources,
                        } as never
                    }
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
                    return {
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
                        hostnames: [
                            { hostname: 'api.example.com', requests: 1 },
                        ],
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
                        sources,
                    } as never
                }),
                sources: implement(
                    runtimeAccessLogRouterContract.sources,
                    g04Config
                ).handler(({ errors, context }) => {
                    assertFeature(errors, 'access_log')
                    assertScope(errors, context, 'access_log.read')
                    return {
                        sources: accessLogSourceFixtures(),
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
            },
            gateway: {
                tokenExchange: implement(
                    runtimeGatewayContract.tokenExchange,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'gateway')
                    assertScope(errors, context, 'gateway.exchange')
                    const rawBody = bodyOfInput(input)
                    const parsed =
                        runtimeGatewayTokenExchangeInputSchema.safeParse(
                            rawBody
                        )
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid gateway token exchange request',
                            'invalid_gateway_exchange_input'
                        )
                    }
                    const hash = hashJson(rawBody)
                    const replay = replayMutation(
                        errors,
                        context,
                        'gateway.tokenExchange',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const data = parsed.data
                    const result = {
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
                        audience: data.audience ?? 'runtime-gateway',
                        scopes:
                            data.scopes === undefined
                                ? [...principal.scopes]
                                : [...data.scopes],
                        issuedAt: FIXED_GENERATED_AT,
                        expiresAt: isoSecondsAfter(
                            FIXED_GENERATED_AT,
                            data.ttlSeconds
                        ),
                        jti: 'jti_conformance_session',
                    }
                    rememberMutation(
                        context,
                        'gateway.tokenExchange',
                        hash,
                        result
                    )
                    return result as never
                }),
                session: implement(
                    runtimeGatewayContract.session,
                    g04Config
                ).handler(({ errors, context }) => {
                    assertFeature(errors, 'gateway')
                    assertScope(errors, context, 'gateway.read')
                    const session = gatewaySessions.get(H04_GATEWAY_SESSION_ID)
                    return structuredClone(session) as never
                }),
                revoke: implement(
                    runtimeGatewayContract.revoke,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'gateway')
                    assertScope(errors, context, 'gateway.revoke')
                    const rawBody = bodyOfInput(input)
                    const parsed =
                        runtimeGatewayRevokeInputSchema.safeParse(rawBody)
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid gateway revoke request',
                            'invalid_gateway_revoke_input'
                        )
                    }
                    const hash = hashJson(rawBody)
                    const replay = replayMutation(
                        errors,
                        context,
                        'gateway.revoke',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const data = parsed.data
                    const sessions = [...gatewaySessions.values()]
                    let targets = sessions
                    if (data.sessionId !== undefined) {
                        const found = gatewaySessions.get(data.sessionId)
                        if (found === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown gateway session: ${data.sessionId}`,
                                'session_not_found'
                            )
                        }
                        targets = [found]
                    } else if (data.jti !== undefined) {
                        targets = sessions.filter(
                            (session) => session.jti === data.jti
                        )
                        if (targets.length === 0) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown gateway session jti: ${data.jti}`,
                                'session_not_found'
                            )
                        }
                    } else if (data.all !== true) {
                        const current = gatewaySessions.get(
                            H04_GATEWAY_SESSION_ID
                        )
                        targets = current === undefined ? [] : [current]
                    }
                    const sessionIds = targets.map((session) =>
                        String(session.sessionId)
                    )
                    const result = {
                        revoked: sessionIds.length,
                        revokedAt: FIXED_GENERATED_AT,
                        sessionIds,
                    }
                    rememberMutation(context, 'gateway.revoke', hash, result)
                    return result
                }),
            },
            network: {
                urls: {
                    list: implement(
                        runtimeNetworkContract.urls.list,
                        g04Config
                    ).handler(({ errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            organizationId:
                                principal.organizationId ??
                                DEFAULT_ORGANIZATION_ID,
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
                        } as never
                    }),
                },
                hostnames: {
                    add: implement(
                        runtimeNetworkContract.hostnames.add,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.manage')
                        const rawBody = bodyOfInput(input)
                        const parsed =
                            runtimeAppHostnameAddInputSchema.safeParse(rawBody)
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid hostname request',
                                'invalid_hostname_input'
                            )
                        }
                        const hash = hashJson(rawBody)
                        const replay = replayMutation(
                            errors,
                            context,
                            'network.hostnames.add',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const data = parsed.data
                        let hostnameRequest: Record<string, unknown> | undefined
                        for (const candidate of h04Hostnames.values()) {
                            if (
                                candidate.host === data.host &&
                                candidate.status !== 'removed'
                            ) {
                                hostnameRequest = candidate
                                break
                            }
                        }
                        if (hostnameRequest === undefined) {
                            h04HostnameSequence += 1
                            const id = nextUuid(h04HostnameSequence)
                            const recordValue = `deployer-verify-token-${id}`
                            hostnameRequest = {
                                id,
                                host: data.host,
                                pathPrefix: data.pathPrefix,
                                scheme: data.scheme,
                                status: 'pending_verification',
                                verification: {
                                    method: 'txt_record',
                                    recordName: `_deployer-verify.${data.host}`,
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
                            h04Hostnames.set(id, hostnameRequest)
                        }
                        const verification =
                            hostnameRequest.verification as Record<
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
                        rememberMutation(
                            context,
                            'network.hostnames.add',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    verify: implement(
                        runtimeNetworkContract.hostnames.verify,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.manage')
                        const parsedParams =
                            runtimeAppHostnameParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid hostname request id',
                                'invalid_request_id'
                            )
                        }
                        const requestUuid = parsedParams.data.requestId
                        const hash = hashJson({
                            operation: 'network.hostnames.verify',
                            requestId: requestUuid,
                        })
                        const replay = replayMutation(
                            errors,
                            context,
                            'network.hostnames.verify',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const hostnameRequest = h04Hostnames.get(requestUuid)
                        if (hostnameRequest === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown hostname request: ${requestUuid}`,
                                'hostname_not_found'
                            )
                        }
                        hostnameRequest.status = 'verified_unrouted'
                        const verification =
                            hostnameRequest.verification as Record<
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
                        rememberMutation(
                            context,
                            'network.hostnames.verify',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    remove: implement(
                        runtimeNetworkContract.hostnames.remove,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.manage')
                        const parsedParams =
                            runtimeAppHostnameParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid hostname request id',
                                'invalid_request_id'
                            )
                        }
                        const requestUuid = parsedParams.data.requestId
                        const hash = hashJson({
                            operation: 'network.hostnames.remove',
                            requestId: requestUuid,
                        })
                        const replay = replayMutation(
                            errors,
                            context,
                            'network.hostnames.remove',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const hostnameRequest = h04Hostnames.get(requestUuid)
                        if (hostnameRequest === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown hostname request: ${requestUuid}`,
                                'hostname_not_found'
                            )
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
                        rememberMutation(
                            context,
                            'network.hostnames.remove',
                            hash,
                            result
                        )
                        return result as never
                    }),
                },
                ports: {
                    list: implement(
                        runtimeNetworkContract.ports.list,
                        g04Config
                    ).handler(({ errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const publication = h04Publications.get(
                            H04_PORT_SEED_PUBLICATION_ID
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            publications: [structuredClone(publication)],
                            quota: { maxActive: 8, active: 1 },
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }),
                    allocate: implement(
                        runtimeNetworkContract.ports.allocate,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.manage')
                        const rawBody = bodyOfInput(input)
                        const parsed =
                            runtimeAppPortAllocateInputSchema.safeParse(rawBody)
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid port allocation request',
                                'invalid_port_allocate_input'
                            )
                        }
                        const hash = hashJson(rawBody)
                        const replay = replayMutation(
                            errors,
                            context,
                            'network.ports.allocate',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const data = parsed.data
                        h04PublicationSequence += 1
                        const sequence = h04PublicationSequence
                        const id = nextUuid(sequence)
                        const publication = {
                            id,
                            leaseId: nextUuid(0xa00 + sequence),
                            targetPort: data.targetPort,
                            publicPort: 30081 + (sequence - 0x923),
                            publicHost:
                                data.publicHost ?? 'ports.conformance.example',
                            protocol: data.protocol,
                            publicUrl: null,
                            status: 'allocated',
                            processId: data.processId ?? null,
                            sidecarId: data.sidecarId ?? null,
                            ingress: {
                                provider: null,
                                routeId: null,
                                routeName: null,
                            },
                            refusal: null,
                            expiresAt: isoSecondsAfter(
                                FIXED_GENERATED_AT,
                                data.ttlSeconds
                            ),
                            releasedAt: null,
                            createdAt: FIXED_GENERATED_AT,
                            updatedAt: FIXED_GENERATED_AT,
                        }
                        h04Publications.set(id, publication)
                        const result = structuredClone(publication)
                        rememberMutation(
                            context,
                            'network.ports.allocate',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    expose: implement(
                        runtimeNetworkContract.ports.expose,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.manage')
                        const parsedParams =
                            runtimeAppPortPublicationParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid publication id',
                                'invalid_publication_id'
                            )
                        }
                        const publicationId = parsedParams.data.publicationId
                        const rawBody = bodyOfInput(input)
                        const parsed =
                            runtimeAppPortExposeInputSchema.safeParse(rawBody)
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid port expose request',
                                'invalid_port_expose_input'
                            )
                        }
                        const hash = hashJson({
                            publicationId,
                            body: rawBody,
                        })
                        const replay = replayMutation(
                            errors,
                            context,
                            'network.ports.expose',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const publication = h04Publications.get(publicationId)
                        if (publication === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown port publication: ${publicationId}`,
                                'publication_not_found'
                            )
                        }
                        if (
                            publication.status === 'released' ||
                            publication.status === 'expired'
                        ) {
                            failWith(
                                errors,
                                'FAILED_PRECONDITION',
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                'Port publication is no longer active',
                                'publication_not_active',
                                { retryable: false }
                            )
                        }
                        const host =
                            parsed.data.publicHost ??
                            String(publication.publicHost)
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
                        rememberMutation(
                            context,
                            'network.ports.expose',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    release: implement(
                        runtimeNetworkContract.ports.release,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'network')
                        assertScope(errors, context, 'network.manage')
                        const parsedParams =
                            runtimeAppPortPublicationParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid publication id',
                                'invalid_publication_id'
                            )
                        }
                        const publicationId = parsedParams.data.publicationId
                        const hash = hashJson({
                            operation: 'network.ports.release',
                            publicationId,
                        })
                        const replay = replayMutation(
                            errors,
                            context,
                            'network.ports.release',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const publication = h04Publications.get(publicationId)
                        if (publication === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown port publication: ${publicationId}`,
                                'publication_not_found'
                            )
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
                        rememberMutation(
                            context,
                            'network.ports.release',
                            hash,
                            result
                        )
                        return result as never
                    }),
                },
            },
            webhooks: {
                inbound: {
                    list: implement(
                        runtimeWebhooksContract.inbound.list,
                        g04Config
                    ).handler(({ errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const endpoint = h04WebhookEndpoints.get(
                            H04_WEBHOOK_SEED_ENDPOINT_ID
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            endpoints: [structuredClone(endpoint)],
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }),
                    create: implement(
                        runtimeWebhooksContract.inbound.create,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.manage')
                        const rawBody = bodyOfInput(input)
                        const parsed =
                            runtimeWebhookEndpointCreateInputSchema.safeParse(
                                rawBody
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid inbound webhook endpoint request',
                                'invalid_webhook_endpoint_input'
                            )
                        }
                        const hash = hashJson(rawBody)
                        const replay = replayMutation(
                            errors,
                            context,
                            'webhooks.inbound.create',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const data = parsed.data
                        h04WebhookEndpointSequence += 1
                        const id = nextUuid(h04WebhookEndpointSequence)
                        const publicToken = 'whpub_conformance_inbound_created'
                        const publicPath = `/app-webhooks/inbound/${publicToken}`
                        const endpoint = {
                            id,
                            name: data.name,
                            enabled: data.enabled,
                            eventFilters: [...data.eventFilters],
                            maxBodyBytes: data.maxBodyBytes,
                            rateLimitPerMinute: data.rateLimitPerMinute,
                            forwardTimeoutMs: data.forwardTimeoutMs,
                            publicPath,
                            publicBaseUrlConfigured: false,
                            signingSecretRotatedAt: null,
                            createdAt: FIXED_GENERATED_AT,
                            updatedAt: FIXED_GENERATED_AT,
                        }
                        h04WebhookEndpoints.set(id, endpoint)
                        const result = {
                            endpoint: structuredClone(endpoint),
                            publicToken,
                            publicPath,
                            signingSecret: 'whsec_conformance_inbound_secret',
                            webhookSecretHeader: 'x-deployer-webhook-secret',
                            signatureHeader: 'x-deployer-signature',
                        }
                        rememberMutation(
                            context,
                            'webhooks.inbound.create',
                            hash,
                            result
                        )
                        return result
                    }),
                    rotateSecret: implement(
                        runtimeWebhooksContract.inbound.rotateSecret,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.manage')
                        const parsedParams =
                            runtimeWebhookEndpointParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid webhook endpoint id',
                                'invalid_endpoint_id'
                            )
                        }
                        const endpointId = parsedParams.data.endpointId
                        const rawBody = bodyOfInput(input)
                        const parsed =
                            runtimeWebhookEndpointRotateSecretInputSchema.safeParse(
                                rawBody
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid rotate secret request',
                                'invalid_rotate_secret_input'
                            )
                        }
                        const hash = hashJson({ endpointId, body: rawBody })
                        const replay = replayMutation(
                            errors,
                            context,
                            'webhooks.inbound.rotateSecret',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const endpoint = h04WebhookEndpoints.get(endpointId)
                        if (endpoint === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown webhook endpoint: ${endpointId}`,
                                'webhook_endpoint_not_found'
                            )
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
                        const result = {
                            endpoint: structuredClone(endpoint),
                            signingSecret:
                                'whsec_conformance_inbound_secret_rotated',
                            publicToken,
                            publicPath,
                        }
                        rememberMutation(
                            context,
                            'webhooks.inbound.rotateSecret',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    delete: implement(
                        runtimeWebhooksContract.inbound.delete,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.manage')
                        const parsedParams =
                            runtimeWebhookEndpointParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid webhook endpoint id',
                                'invalid_endpoint_id'
                            )
                        }
                        const endpointId = parsedParams.data.endpointId
                        const hash = hashJson({
                            operation: 'webhooks.inbound.delete',
                            endpointId,
                        })
                        const replay = replayMutation(
                            errors,
                            context,
                            'webhooks.inbound.delete',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        if (h04WebhookEndpoints.get(endpointId) === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown webhook endpoint: ${endpointId}`,
                                'webhook_endpoint_not_found'
                            )
                        }
                        h04WebhookEndpoints.delete(endpointId)
                        const result = { deleted: true }
                        rememberMutation(
                            context,
                            'webhooks.inbound.delete',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    deliveries: implement(
                        runtimeWebhooksContract.inbound.deliveries,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.read')
                        const parsedQuery =
                            runtimeWebhookInboundDeliveriesQuerySchema.safeParse(
                                queryOfInput(input)
                            )
                        if (!parsedQuery.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid webhook deliveries query',
                                'invalid_query'
                            )
                        }
                        return {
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
                        } as never
                    }),
                },
                outbound: {
                    list: implement(
                        runtimeWebhooksContract.outbound.list,
                        g04Config
                    ).handler(({ errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.read')
                        const principal = currentPrincipal(
                            (context as { readonly whoami?: FakeWhoami }).whoami
                        )
                        const subscription = h04WebhookSubscriptions.get(
                            H04_WEBHOOK_SEED_SUBSCRIPTION_ID
                        )
                        return {
                            serviceId: principal.serviceId,
                            deploymentId: principal.deploymentId,
                            environment: principal.environment,
                            subscriptions: [structuredClone(subscription)],
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }),
                    create: implement(
                        runtimeWebhooksContract.outbound.create,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.manage')
                        const rawBody = bodyOfInput(input)
                        const parsed =
                            runtimeWebhookSubscriptionCreateInputSchema.safeParse(
                                rawBody
                            )
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid outbound webhook subscription request',
                                'invalid_webhook_subscription_input'
                            )
                        }
                        const data = parsed.data
                        let hostname: string
                        try {
                            hostname = new URL(data.url).hostname.toLowerCase()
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
                            failInvalid(
                                errors,
                                context,
                                'Webhook URL targets a blocked private or loopback address',
                                'webhook_url_blocked'
                            )
                        }
                        const hash = hashJson(rawBody)
                        const replay = replayMutation(
                            errors,
                            context,
                            'webhooks.outbound.create',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        h04WebhookSubscriptionSequence += 1
                        const id = nextUuid(h04WebhookSubscriptionSequence)
                        const subscription = {
                            id,
                            name: data.name,
                            url: data.url,
                            enabled: data.enabled,
                            eventFilters: [...data.eventFilters],
                            timeoutMs: data.timeoutMs,
                            maxAttempts: data.maxAttempts,
                            backoffBaseMs: data.backoffBaseMs,
                            backoffMaxMs: data.backoffMaxMs,
                            secretRotatedAt: null,
                            createdAt: FIXED_GENERATED_AT,
                            updatedAt: FIXED_GENERATED_AT,
                        }
                        h04WebhookSubscriptions.set(id, subscription)
                        const result = {
                            subscription: structuredClone(subscription),
                            signingSecret: 'whsec_conformance_outbound_secret',
                            signatureHeader: 'x-deployer-signature',
                        }
                        rememberMutation(
                            context,
                            'webhooks.outbound.create',
                            hash,
                            result
                        )
                        return result
                    }),
                    delete: implement(
                        runtimeWebhooksContract.outbound.delete,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.manage')
                        const parsedParams =
                            runtimeWebhookSubscriptionParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid webhook subscription id',
                                'invalid_subscription_id'
                            )
                        }
                        const subscriptionId = parsedParams.data.subscriptionId
                        const hash = hashJson({
                            operation: 'webhooks.outbound.delete',
                            subscriptionId,
                        })
                        const replay = replayMutation(
                            errors,
                            context,
                            'webhooks.outbound.delete',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        if (
                            h04WebhookSubscriptions.get(subscriptionId) ===
                            undefined
                        ) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown webhook subscription: ${subscriptionId}`,
                                'webhook_subscription_not_found'
                            )
                        }
                        h04WebhookSubscriptions.delete(subscriptionId)
                        const result = { deleted: true }
                        rememberMutation(
                            context,
                            'webhooks.outbound.delete',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    deliveries: implement(
                        runtimeWebhooksContract.outbound.deliveries,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'webhooks')
                        assertScope(errors, context, 'webhooks.read')
                        const parsedQuery =
                            runtimeWebhookOutboundDeliveriesQuerySchema.safeParse(
                                queryOfInput(input)
                            )
                        if (!parsedQuery.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid webhook deliveries query',
                                'invalid_query'
                            )
                        }
                        return {
                            deliveries: [
                                {
                                    id: '00000000-0000-4000-8000-000000000961',
                                    subscriptionId:
                                        H04_WEBHOOK_SEED_SUBSCRIPTION_ID,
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
                        } as never
                    }),
                },
            },
            cdn: {
                purges: {
                    create: implement(
                        runtimeCdnContract.purges.create,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'cdn')
                        assertScope(errors, context, 'cdn.write')
                        const rawBody = bodyOfInput(input)
                        const parsed =
                            runtimeCdnPurgeCreateInputSchema.safeParse(rawBody)
                        if (!parsed.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid CDN purge request',
                                'invalid_cdn_purge_input'
                            )
                        }
                        const hash = hashJson(rawBody)
                        const replay = replayMutation(
                            errors,
                            context,
                            'cdn.purges.create',
                            hash
                        )
                        if (replay !== undefined) return replay as never
                        const data = parsed.data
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
                        if (data.dryRun) {
                            const dryResult = {
                                request: null,
                                dryRun: true,
                                plan,
                            }
                            rememberMutation(
                                context,
                                'cdn.purges.create',
                                hash,
                                dryResult
                            )
                            return dryResult
                        }
                        h04CdnPurgeSequence += 1
                        const id = nextUuid(h04CdnPurgeSequence)
                        const targets: Record<string, unknown> = {}
                        if (data.urls !== undefined)
                            targets.urls = [...data.urls]
                        if (data.tags !== undefined)
                            targets.tags = [...data.tags]
                        if (data.prefixes !== undefined)
                            targets.prefixes = [...data.prefixes]
                        const purgeRequest = {
                            id,
                            kind: data.kind,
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
                            idempotencyKey: idempotencyKeyOf(context) ?? null,
                            requestFingerprint: hash,
                            createdAt: FIXED_GENERATED_AT,
                            updatedAt: FIXED_GENERATED_AT,
                            completedAt: FIXED_GENERATED_AT,
                        }
                        h04CdnPurges.set(id, purgeRequest)
                        const result = {
                            request: structuredClone(purgeRequest),
                            dryRun: false,
                            plan,
                        }
                        rememberMutation(
                            context,
                            'cdn.purges.create',
                            hash,
                            result
                        )
                        return result as never
                    }),
                    list: implement(
                        runtimeCdnContract.purges.list,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'cdn')
                        assertScope(errors, context, 'cdn.read')
                        const parsedQuery =
                            runtimeCdnPurgeListQuerySchema.safeParse(
                                queryOfInput(input)
                            )
                        if (!parsedQuery.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid CDN purge list query',
                                'invalid_query'
                            )
                        }
                        const seeded = h04CdnPurges.get(H04_CDN_SEED_PURGE_ID)
                        const status = parsedQuery.data.status
                        const purges =
                            status === undefined || status === 'succeeded'
                                ? [structuredClone(seeded)]
                                : []
                        return {
                            purges,
                            nextCursor: null,
                            generatedAt: FIXED_GENERATED_AT,
                        } as never
                    }),
                    get: implement(
                        runtimeCdnContract.purges.get,
                        g04Config
                    ).handler(({ input, errors, context }) => {
                        assertFeature(errors, 'cdn')
                        assertScope(errors, context, 'cdn.read')
                        const parsedParams =
                            runtimeCdnPurgeParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid CDN purge id',
                                'invalid_purge_id'
                            )
                        }
                        const purgeId = parsedParams.data.purgeId
                        const purgeRequest = h04CdnPurges.get(purgeId)
                        if (purgeRequest === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown CDN purge request: ${purgeId}`,
                                'purge_not_found'
                            )
                        }
                        return structuredClone(purgeRequest) as never
                    }),
                },
            },
            sidecars: {
                list: implement(
                    runtimeSidecarsContract.list,
                    g04Config
                ).handler(({ errors, context }) => {
                    assertFeature(errors, 'sidecars')
                    assertScope(errors, context, 'sidecars.read')
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const sidecar = h04Sidecars.get(H04_SIDECAR_SEED_ID)
                    return {
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        sidecars: [structuredClone(sidecar)],
                        quota: { maxSidecars: 4, active: 1 },
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                create: implement(
                    runtimeSidecarsContract.create,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'sidecars')
                    assertScope(errors, context, 'sidecars.manage')
                    const rawBody = bodyOfInput(input)
                    const parsed =
                        runtimeSidecarCreateInputSchema.safeParse(rawBody)
                    if (!parsed.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid sidecar create request',
                            'invalid_sidecar_input'
                        )
                    }
                    const data = parsed.data
                    const hardening = data.hardening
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
                        failInvalid(
                            errors,
                            context,
                            'Sidecar hardening cannot weaken the workload policy',
                            'hardening_weakened'
                        )
                    }
                    const hash = hashJson(rawBody)
                    const replay = replayMutation(
                        errors,
                        context,
                        'sidecars.create',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    h04SidecarSequence += 1
                    const id = nextUuid(h04SidecarSequence)
                    const digest = data.image.slice(
                        data.image.lastIndexOf('@') + 1
                    )
                    const spec: Record<string, unknown> = {
                        restartPolicy: data.restartPolicy,
                        ttlSeconds: data.ttlSeconds,
                    }
                    if (data.env !== undefined) spec.env = data.env
                    if (data.envRefs !== undefined) spec.envRefs = data.envRefs
                    if (data.ports !== undefined) spec.ports = data.ports
                    if (data.volumes !== undefined) spec.volumes = data.volumes
                    if (data.resources !== undefined)
                        spec.resources = data.resources
                    if (data.hardening !== undefined)
                        spec.hardening = data.hardening
                    if (data.readiness !== undefined)
                        spec.readiness = data.readiness
                    const principal = currentPrincipal(
                        (context as { readonly whoami?: FakeWhoami }).whoami
                    )
                    const sidecar = {
                        id,
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        workloadId: principal.workloadId,
                        nodeId: principal.node,
                        parentProcessId: data.parentProcessId ?? null,
                        name: data.name ?? 'conformance-sidecar-created',
                        image: data.image,
                        imageDigest: digest,
                        command: [...data.command],
                        status: 'running',
                        containerId: `ctr_${id.replace(/-/g, '').slice(-12)}`,
                        exitCode: null,
                        restartCount: 0,
                        pidsLimit: data.resources?.pidsLimit ?? 256,
                        memoryBytes: data.resources?.memoryBytes ?? 268_435_456,
                        nanoCpus: data.resources?.nanoCpus ?? 500_000_000,
                        diskBytes: data.resources?.diskBytes ?? 1_073_741_824,
                        spec,
                        ownershipLabels: {
                            'deployer.managed-by': 'runtime',
                            'deployer.service-id': principal.serviceId,
                            'deployer.deployment-id': principal.deploymentId,
                            'deployer.environment': principal.environment,
                            'deployer.workload-id': principal.workloadId,
                        },
                        expiresAt: isoSecondsAfter(
                            FIXED_GENERATED_AT,
                            data.ttlSeconds
                        ),
                        stoppedAt: null,
                        removedAt: null,
                        lastError: null,
                        health: {
                            status: 'healthy',
                            source: 'engine',
                            reason: null,
                        },
                        createdAt: FIXED_GENERATED_AT,
                        updatedAt: FIXED_GENERATED_AT,
                    }
                    h04Sidecars.set(id, sidecar)
                    const result = structuredClone(sidecar)
                    rememberMutation(context, 'sidecars.create', hash, result)
                    return result as never
                }),
                get: implement(runtimeSidecarsContract.get, g04Config).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'sidecars')
                        assertScope(errors, context, 'sidecars.read')
                        const parsedParams =
                            runtimeSidecarParamsSchema.safeParse(
                                paramsOfInput(input)
                            )
                        if (!parsedParams.success) {
                            failInvalid(
                                errors,
                                context,
                                'Invalid sidecar id',
                                'invalid_sidecar_id'
                            )
                        }
                        const sidecar = h04Sidecars.get(
                            parsedParams.data.sidecarId
                        )
                        if (sidecar === undefined) {
                            failNotFound(
                                errors,
                                context,
                                `Unknown sidecar: ${parsedParams.data.sidecarId}`,
                                'sidecar_not_found'
                            )
                        }
                        return structuredClone(sidecar) as never
                    }
                ),
                start: implement(
                    runtimeSidecarsContract.start,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'sidecars')
                    assertScope(errors, context, 'sidecars.manage')
                    const parsedParams = runtimeSidecarParamsSchema.safeParse(
                        paramsOfInput(input)
                    )
                    if (!parsedParams.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid sidecar id',
                            'invalid_sidecar_id'
                        )
                    }
                    const sidecarId = parsedParams.data.sidecarId
                    const hash = hashJson({
                        operation: 'sidecars.start',
                        sidecarId,
                    })
                    const replay = replayMutation(
                        errors,
                        context,
                        'sidecars.start',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const sidecar = h04Sidecars.get(sidecarId)
                    if (sidecar === undefined) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown sidecar: ${sidecarId}`,
                            'sidecar_not_found'
                        )
                    }
                    sidecar.status = 'running'
                    sidecar.stoppedAt = null
                    sidecar.lastError = null
                    sidecar.health = {
                        status: 'healthy',
                        source: 'engine',
                        reason: null,
                    }
                    sidecar.updatedAt = FIXED_GENERATED_AT
                    const result = structuredClone(sidecar)
                    rememberMutation(context, 'sidecars.start', hash, result)
                    return result as never
                }),
                stop: implement(
                    runtimeSidecarsContract.stop,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'sidecars')
                    assertScope(errors, context, 'sidecars.manage')
                    const parsedParams = runtimeSidecarParamsSchema.safeParse(
                        paramsOfInput(input)
                    )
                    if (!parsedParams.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid sidecar id',
                            'invalid_sidecar_id'
                        )
                    }
                    const sidecarId = parsedParams.data.sidecarId
                    const hash = hashJson({
                        operation: 'sidecars.stop',
                        sidecarId,
                    })
                    const replay = replayMutation(
                        errors,
                        context,
                        'sidecars.stop',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const sidecar = h04Sidecars.get(sidecarId)
                    if (sidecar === undefined) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown sidecar: ${sidecarId}`,
                            'sidecar_not_found'
                        )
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
                    rememberMutation(context, 'sidecars.stop', hash, result)
                    return result as never
                }),
                logs: implement(
                    runtimeSidecarsContract.logs,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'sidecars')
                    assertScope(errors, context, 'sidecars.read')
                    const parsedParams = runtimeSidecarParamsSchema.safeParse(
                        paramsOfInput(input)
                    )
                    if (!parsedParams.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid sidecar id',
                            'invalid_sidecar_id'
                        )
                    }
                    const parsedQuery = runtimeSidecarLogsQuerySchema.safeParse(
                        queryOfInput(input)
                    )
                    if (!parsedQuery.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid sidecar logs query',
                            'invalid_query'
                        )
                    }
                    const sidecarId = parsedParams.data.sidecarId
                    if (!h04Sidecars.has(sidecarId)) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown sidecar: ${sidecarId}`,
                            'sidecar_not_found'
                        )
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
                                      message:
                                          'sidecar started [secret redacted]',
                                  },
                              ]
                    return {
                        sidecarId,
                        lines,
                        generatedAt: FIXED_GENERATED_AT,
                    } as never
                }),
                remove: implement(
                    runtimeSidecarsContract.remove,
                    g04Config
                ).handler(({ input, errors, context }) => {
                    assertFeature(errors, 'sidecars')
                    assertScope(errors, context, 'sidecars.manage')
                    const parsedParams = runtimeSidecarParamsSchema.safeParse(
                        paramsOfInput(input)
                    )
                    if (!parsedParams.success) {
                        failInvalid(
                            errors,
                            context,
                            'Invalid sidecar id',
                            'invalid_sidecar_id'
                        )
                    }
                    const sidecarId = parsedParams.data.sidecarId
                    const hash = hashJson({
                        operation: 'sidecars.remove',
                        sidecarId,
                    })
                    const replay = replayMutation(
                        errors,
                        context,
                        'sidecars.remove',
                        hash
                    )
                    if (replay !== undefined) return replay as never
                    const sidecar = h04Sidecars.get(sidecarId)
                    if (sidecar === undefined) {
                        failNotFound(
                            errors,
                            context,
                            `Unknown sidecar: ${sidecarId}`,
                            'sidecar_not_found'
                        )
                    }
                    sidecar.status = 'removed'
                    sidecar.removedAt = FIXED_GENERATED_AT
                    sidecar.stoppedAt = sidecar.stoppedAt ?? FIXED_GENERATED_AT
                    sidecar.updatedAt = FIXED_GENERATED_AT
                    const result = { removed: true }
                    rememberMutation(context, 'sidecars.remove', hash, result)
                    return result as never
                }),
            },
        })

        const handler = new OpenAPIHandler(router, {
            errorStatusMap: ERROR_STATUS_MAP,
            customErrorResponseBodyEncoder: encodeCanonicalError,
        })

        const recordedRequests: FakeAgentRequest[] = []
        const server = createServer((request, response) => {
            const rawId = request.headers['x-request-id']
            const requestId =
                typeof rawId === 'string' && rawId.trim() !== ''
                    ? rawId
                    : `req_${randomUUID()}`
            const method = request.method ?? 'GET'
            const url = request.url ?? '/'
            response.setHeader('x-request-id', requestId)
            response.setHeader(
                'x-deployer-runtime-version',
                String(protocol.minVersion)
            )
            recordedRequests.push({
                method,
                url,
                headers: request.headers,
            })

            const contentLength = Number(request.headers['content-length'])
            if (
                Number.isFinite(contentLength) &&
                contentLength > bodyLimitBytes
            ) {
                response.setHeader('connection', 'close')
                writeJson(response, 413, {
                    code: 'RESOURCE_EXHAUSTED',
                    message: `The request body must be at most ${String(bodyLimitBytes)} bytes`,
                    requestId,
                })
                return
            }

            if (protocol.enforce) {
                const rawHeader = request.headers['x-deployer-runtime-version']
                const header = Array.isArray(rawHeader)
                    ? rawHeader[0]
                    : rawHeader
                const actual = header?.trim()
                const parsed =
                    actual !== undefined && /^\d+$/u.test(actual)
                        ? Number(actual)
                        : undefined
                const accepted =
                    parsed !== undefined &&
                    Number.isSafeInteger(parsed) &&
                    parsed >= protocol.minVersion &&
                    parsed <= protocol.maxVersion
                if (!accepted) {
                    response.setHeader(
                        'x-deployer-runtime-version-min',
                        String(protocol.minVersion)
                    )
                    response.setHeader(
                        'x-deployer-runtime-version-max',
                        String(protocol.maxVersion)
                    )
                    const message =
                        actual === undefined || actual === ''
                            ? 'Missing required x-deployer-runtime-version header'
                            : parsed === undefined
                              ? 'Invalid x-deployer-runtime-version header'
                              : `Unsupported runtime protocol version ${String(parsed)}; supported versions are ${String(protocol.minVersion)}..${String(protocol.maxVersion)}`
                    writeJson(response, 426, {
                        code: 'FAILED_PRECONDITION',
                        message,
                        requestId,
                        minVersion: protocol.minVersion,
                        maxVersion: protocol.maxVersion,
                        ...(actual === undefined || actual === ''
                            ? {}
                            : { actualVersion: actual }),
                    })
                    return
                }
            }

            let principalScopes: readonly string[] | undefined
            let principalWhoami: FakeWhoami | undefined
            let authToken: string | undefined
            if (token !== null) {
                const authorization = request.headers.authorization
                if (
                    authorization === undefined ||
                    !authorization.startsWith('Bearer ') ||
                    authorization.slice('Bearer '.length).trim() === ''
                ) {
                    writeJson(response, 401, {
                        code: 'UNAUTHENTICATED',
                        message: 'Missing or malformed bearer token',
                        requestId,
                    })
                    return
                }
                const presented = authorization.slice('Bearer '.length).trim()
                authToken = presented
                if (allowBuiltinTokens) {
                    const entry = BUILTIN_TOKENS[presented]
                    if (entry === undefined) {
                        writeJson(response, 401, {
                            code: 'UNAUTHENTICATED',
                            message: 'Invalid workload token',
                            reason: 'token-invalid',
                            requestId,
                        })
                        return
                    }
                    if (entry.kind === 'reject') {
                        writeJson(response, 401, {
                            code: 'UNAUTHENTICATED',
                            message: 'A valid workload token is required',
                            reason: entry.reason,
                            requestId,
                        })
                        return
                    }
                    principalScopes = entry.scopes
                    principalWhoami = {
                        ...whoami,
                        scopes: [...entry.scopes],
                        ...(entry.organizationId === undefined
                            ? {}
                            : { organizationId: entry.organizationId }),
                        ...(entry.environmentId === undefined
                            ? {}
                            : { environmentId: entry.environmentId }),
                    }
                } else if (presented !== token) {
                    writeJson(response, 401, {
                        code: 'UNAUTHENTICATED',
                        message: 'Invalid workload token',
                        reason: 'token-invalid',
                        requestId,
                    })
                    return
                } else {
                    principalScopes = whoami.scopes
                    principalWhoami = whoami
                }
            }

            const pathname = (() => {
                try {
                    return new URL(url, 'http://deployer').pathname
                } catch {
                    return url
                }
            })()
            const isStream = pathname === '/api/v1/logs/stream'
            if (isStream) {
                const parsedUrl = new URL(url, 'http://deployer')
                const rawLastEventId = request.headers['last-event-id']
                const headerCursor = Array.isArray(rawLastEventId)
                    ? rawLastEventId[0]
                    : rawLastEventId
                const cursor =
                    parsedUrl.searchParams.get('after') ??
                    headerCursor ??
                    undefined
                if (cursor !== undefined && cursor !== '') {
                    const match = /^cur_([0-9]+)$/u.exec(cursor)
                    if (match === null) {
                        writeJson(response, 400, {
                            code: 'INVALID_ARGUMENT',
                            message: 'Invalid log stream cursor',
                            reason: 'invalid_cursor',
                            requestId,
                        })
                        return
                    }
                    const numeric = Number.parseInt(match[1] ?? '', 10)
                    if (!Number.isSafeInteger(numeric) || numeric < 1) {
                        writeJson(response, 412, {
                            code: 'FAILED_PRECONDITION',
                            message:
                                'The log stream cursor is beyond retention',
                            reason: 'cursor_expired',
                            requestId,
                        })
                        return
                    }
                }
            }
            const rawStreamTestCase = request.headers['x-deployer-test-case']
            const streamTestCase = Array.isArray(rawStreamTestCase)
                ? rawStreamTestCase[0]
                : rawStreamTestCase
            const streamScopeAllowed = (required: string): boolean => {
                if (
                    principalScopes === undefined ||
                    principalScopes.includes(required)
                ) {
                    return true
                }
                writeJson(response, 403, {
                    code: 'PERMISSION_DENIED',
                    message: `Workload token lacks required scope: ${required}`,
                    requestId,
                })
                return false
            }
            const streamFeatureAllowed = (feature: RuntimeFeature): boolean => {
                if (!rejectFeatures.has(feature)) return true
                writeJson(response, 412, featureRefusal(feature))
                return false
            }
            const isEventsLifecycle = pathname === '/api/v1/events/lifecycle'
            if (isEventsLifecycle) {
                if (
                    !streamFeatureAllowed('events') ||
                    !streamScopeAllowed('events.read')
                ) {
                    return
                }
                if (streamTestCase === 'cursor-expired') {
                    writeJson(response, 412, {
                        code: 'FAILED_PRECONDITION',
                        message: 'Lifecycle event cursor is beyond retention',
                        reason: 'cursor_expired',
                        retryable: false,
                        requestId,
                    })
                    return
                }
                const parsedUrl = new URL(url, 'http://deployer')
                const parsedQuery = runtimeLifecycleStreamQuerySchema.safeParse(
                    Object.fromEntries(parsedUrl.searchParams)
                )
                if (!parsedQuery.success) {
                    writeJson(response, 400, {
                        code: 'INVALID_ARGUMENT',
                        message: 'Invalid lifecycle stream query',
                        reason: 'invalid_query',
                        requestId,
                    })
                    return
                }
                const rawLastEventId = request.headers['last-event-id']
                const headerCursor = Array.isArray(rawLastEventId)
                    ? rawLastEventId[0]
                    : rawLastEventId
                const cursor =
                    parsedUrl.searchParams.get('after') ??
                    headerCursor ??
                    undefined
                if (cursor !== undefined && cursor !== '') {
                    const decoded = decodeRuntimeEventCursor(cursor)
                    if (decoded === null) {
                        writeJson(response, 400, {
                            code: 'INVALID_ARGUMENT',
                            message: 'Invalid lifecycle stream cursor',
                            reason: 'invalid_cursor',
                            requestId,
                        })
                        return
                    }
                    const numeric = /^[0-9]+$/u.test(decoded.sequence)
                        ? Number.parseInt(decoded.sequence, 10)
                        : Number.NaN
                    if (
                        decoded.publishedAtMs <
                            Date.parse(FIXED_RETENTION_FROM) ||
                        numeric === 0
                    ) {
                        writeJson(response, 412, {
                            code: 'FAILED_PRECONDITION',
                            message:
                                'Lifecycle event cursor is beyond retention',
                            reason: 'cursor_expired',
                            retryable: false,
                            requestId,
                        })
                        return
                    }
                }
            }
            const processLogsMatch =
                /^\/api\/v1\/processes\/([^/]+)\/logs$/u.exec(pathname)
            const isProcessLogs = processLogsMatch !== null
            if (isProcessLogs) {
                if (
                    !streamFeatureAllowed('processes') ||
                    !streamScopeAllowed('processes.read')
                ) {
                    return
                }
                const processId = decodePathSegment(processLogsMatch[1] ?? '')
                if (processId === undefined || !isUuid(processId)) {
                    writeJson(response, 400, {
                        code: 'INVALID_ARGUMENT',
                        message: 'Invalid process id',
                        reason: 'invalid_process_id',
                        requestId,
                    })
                    return
                }
                if (!processes.has(processId)) {
                    writeJson(response, 404, {
                        code: 'NOT_FOUND',
                        message: `Unknown process: ${processId}`,
                        reason: 'process_not_found',
                        requestId,
                    })
                    return
                }
                const parsedUrl = new URL(url, 'http://deployer')
                const parsedQuery = runtimeProcessLogsQuerySchema.safeParse(
                    Object.fromEntries(parsedUrl.searchParams)
                )
                if (!parsedQuery.success) {
                    writeJson(response, 400, {
                        code: 'INVALID_ARGUMENT',
                        message: 'Invalid process logs query',
                        reason: 'invalid_query',
                        requestId,
                    })
                    return
                }
                if (streamTestCase === 'cursor-expired') {
                    writeJson(response, 412, {
                        code: 'FAILED_PRECONDITION',
                        message:
                            'Process log stream cursor is beyond retention',
                        reason: 'cursor_expired',
                        retryable: false,
                        details: { retainedAfter: 'plog_1' },
                        requestId,
                    })
                    return
                }
                const rawLastEventId = request.headers['last-event-id']
                const headerCursor = Array.isArray(rawLastEventId)
                    ? rawLastEventId[0]
                    : rawLastEventId
                const cursor =
                    parsedUrl.searchParams.get('after') ??
                    headerCursor ??
                    undefined
                if (cursor !== undefined && cursor !== '') {
                    const match = /^plog_([0-9]+)$/u.exec(cursor)
                    if (match === null) {
                        writeJson(response, 400, {
                            code: 'INVALID_ARGUMENT',
                            message: 'Invalid process log stream cursor',
                            reason: 'invalid_cursor',
                            requestId,
                        })
                        return
                    }
                    const numeric = Number.parseInt(match[1] ?? '', 10)
                    if (!Number.isSafeInteger(numeric) || numeric < 1) {
                        writeJson(response, 412, {
                            code: 'FAILED_PRECONDITION',
                            message:
                                'Process log stream cursor is beyond retention',
                            reason: 'cursor_expired',
                            retryable: false,
                            requestId,
                        })
                        return
                    }
                }
            }
            if (method === 'GET' && pathname === '/api/v1/logs/tail') {
                if (
                    !streamFeatureAllowed('logs') ||
                    !streamScopeAllowed('logs.read')
                ) {
                    return
                }
                const parsedUrl = new URL(url, 'http://deployer')
                const rawLastEventId = request.headers['last-event-id']
                const headerCursor = Array.isArray(rawLastEventId)
                    ? rawLastEventId[0]
                    : rawLastEventId
                const cursor =
                    parsedUrl.searchParams.get('after') ??
                    headerCursor ??
                    undefined
                if (cursor !== undefined && cursor !== '') {
                    const match = /^tail_([0-9]+)$/u.exec(cursor)
                    if (match === null) {
                        writeJson(response, 400, {
                            code: 'INVALID_ARGUMENT',
                            message: 'Invalid log tail cursor',
                            reason: 'invalid_cursor',
                            requestId,
                        })
                        return
                    }
                    const numeric = Number.parseInt(match[1] ?? '', 10)
                    if (!Number.isSafeInteger(numeric) || numeric < 1) {
                        writeJson(response, 412, {
                            code: 'FAILED_PRECONDITION',
                            message: 'Log tail cursor is beyond retention',
                            reason: 'cursor_expired',
                            retryable: false,
                            details: { retainedAfter: 'tail_1' },
                            requestId,
                        })
                        return
                    }
                }
            }
            if (method === 'GET' && pathname === '/api/v1/metrics/stream') {
                if (
                    !streamFeatureAllowed('metrics') ||
                    !streamScopeAllowed('metrics.read')
                ) {
                    return
                }
                const parsedUrl = new URL(url, 'http://deployer')
                const rawLastEventId = request.headers['last-event-id']
                const headerCursor = Array.isArray(rawLastEventId)
                    ? rawLastEventId[0]
                    : rawLastEventId
                const cursor =
                    parsedUrl.searchParams.get('after') ??
                    headerCursor ??
                    undefined
                if (cursor !== undefined && cursor !== '') {
                    const decoded = decodeRuntimeMetricCursor(cursor)
                    if (decoded === null) {
                        writeJson(response, 400, {
                            code: 'INVALID_ARGUMENT',
                            message: 'Invalid metric stream cursor',
                            reason: 'invalid_cursor',
                            requestId,
                        })
                        return
                    }
                    if (
                        !METRIC_STREAM_SAMPLES.some(
                            (sample) => sample.id === decoded.id
                        )
                    ) {
                        writeJson(response, 412, {
                            code: 'FAILED_PRECONDITION',
                            message: 'Metric stream cursor is beyond retention',
                            reason: 'cursor_expired',
                            retryable: false,
                            requestId,
                        })
                        return
                    }
                }
            }
            const streamIndex = isStream ? streamConnections++ : undefined
            const streamFault =
                streamIndex === undefined
                    ? undefined
                    : options.streamFaults?.[streamIndex]
            if (
                streamFault?.dropAfterEvents !== undefined &&
                streamFault.dropAfterEvents <= 0
            ) {
                request.socket.destroy(
                    new Error('fake agent dropped the stream')
                )
                return
            }
            if (
                streamFault?.dropAfterEvents !== undefined &&
                streamFault.dropAfterEvents > 0
            ) {
                let dataFrames = 0
                const originalWrite = response.write.bind(response)
                const dropAt = streamFault.dropAfterEvents
                response.write = ((
                    chunk: string | Uint8Array,
                    ...rest: unknown[]
                ): boolean => {
                    const text =
                        typeof chunk === 'string'
                            ? chunk
                            : Buffer.from(chunk).toString('utf8')
                    const occurrences = text.match(/^data:/gmu)?.length ?? 0
                    const result = (
                        originalWrite as (
                            chunk: string | Uint8Array,
                            ...args: unknown[]
                        ) => boolean
                    )(chunk, ...rest)
                    dataFrames += occurrences
                    if (dataFrames >= dropAt && !response.destroyed) {
                        setImmediate(() => {
                            if (!response.destroyed) {
                                response.destroy(
                                    new Error('fake agent dropped the stream')
                                )
                            }
                        })
                    }
                    return result
                }) as typeof response.write
            }

            const rawSubjectId = request.headers['x-deployer-subject-id']
            const subjectIdRaw = Array.isArray(rawSubjectId)
                ? rawSubjectId[0]
                : rawSubjectId
            const subjectId =
                typeof subjectIdRaw === 'string' && subjectIdRaw.trim() !== ''
                    ? subjectIdRaw.trim()
                    : undefined
            const requestHeader = (name: string): string | undefined => {
                const raw = request.headers[name]
                const value = Array.isArray(raw) ? raw[0] : raw
                return typeof value === 'string' && value.trim() !== ''
                    ? value.trim()
                    : undefined
            }
            const handle = async (): Promise<void> => {
                if (delayMs > 0) {
                    await new Promise((resolve) => setTimeout(resolve, delayMs))
                }
                const parsedUrl = new URL(url, 'http://deployer')
                const scopesAllow = (required: string): boolean => {
                    if (
                        principalScopes === undefined ||
                        principalScopes.includes(required)
                    ) {
                        return true
                    }
                    sendError(
                        response,
                        requestId,
                        403,
                        'PERMISSION_DENIED',
                        `Workload token lacks required scope: ${required}`
                    )
                    return false
                }
                const featureAllowed = (feature: RuntimeFeature): boolean => {
                    if (!rejectFeatures.has(feature)) return true
                    writeJson(response, 412, featureRefusal(feature))
                    return false
                }
                const principal = currentPrincipal(principalWhoami)
                const g04Route = pathname.startsWith('/api/v1/processes')
                    ? {
                          feature: 'processes' as const,
                          scope:
                              pathname === '/api/v1/processes/exec'
                                  ? 'processes.exec'
                                  : 'processes.write',
                      }
                    : pathname.startsWith('/api/v1/jobs')
                      ? {
                            feature: 'jobs' as const,
                            scope: 'jobs.write',
                        }
                      : pathname.startsWith('/api/v1/schedules')
                        ? {
                              feature: 'schedules' as const,
                              scope: 'schedules.manage',
                          }
                        : pathname === '/api/v1/events'
                          ? {
                                feature: 'events' as const,
                                scope: 'events.publish',
                            }
                          : undefined
                const testCaseHeader = requestHeader('x-deployer-test-case')
                if (
                    method === 'POST' &&
                    g04Route !== undefined &&
                    (testCaseHeader === 'quota' ||
                        testCaseHeader === 'payload-too-large')
                ) {
                    if (
                        !scopesAllow(g04Route.scope) ||
                        !featureAllowed(g04Route.feature)
                    ) {
                        return
                    }
                    if (testCaseHeader === 'quota') {
                        response.setHeader('retry-after', '1')
                        sendError(
                            response,
                            requestId,
                            429,
                            'RESOURCE_EXHAUSTED',
                            'Quota exceeded',
                            'quota_exceeded',
                            { retryable: true, retryAfterMs: 1000 }
                        )
                    } else {
                        sendError(
                            response,
                            requestId,
                            413,
                            'RESOURCE_EXHAUSTED',
                            'Payload too large',
                            'payload_too_large',
                            { retryable: false }
                        )
                    }
                    return
                }
                if (pathname === '/api/v1/logs/emit' && method === 'POST') {
                    if (!scopesAllow('logs.write') || !featureAllowed('logs')) {
                        return
                    }
                    const raw = await readRequestBody(request)
                    let parsedBody: unknown
                    try {
                        parsedBody = JSON.parse(raw) as unknown
                    } catch {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'Request body must be valid JSON',
                            'invalid_json'
                        )
                        return
                    }
                    const parsed =
                        runtimeLogEmitInputSchema.safeParse(parsedBody)
                    if (!parsed.success) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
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
                            sendError(
                                response,
                                requestId,
                                413,
                                'RESOURCE_EXHAUSTED',
                                `Log message must be at most ${String(RUNTIME_LOG_MESSAGE_MAX_BYTES)} bytes`,
                                'payload_too_large'
                            )
                            return
                        }
                        if (
                            line.fields !== undefined &&
                            Buffer.byteLength(
                                JSON.stringify(line.fields),
                                'utf8'
                            ) > RUNTIME_LOG_FIELDS_MAX_BYTES
                        ) {
                            sendError(
                                response,
                                requestId,
                                413,
                                'RESOURCE_EXHAUSTED',
                                `Log fields must be at most ${String(RUNTIME_LOG_FIELDS_MAX_BYTES)} bytes`,
                                'payload_too_large'
                            )
                            return
                        }
                        totalBytes += Buffer.byteLength(
                            JSON.stringify(line),
                            'utf8'
                        )
                    }
                    if (totalBytes > RUNTIME_LOG_EMIT_MAX_BYTES) {
                        sendError(
                            response,
                            requestId,
                            413,
                            'RESOURCE_EXHAUSTED',
                            `Log batch must be at most ${String(RUNTIME_LOG_EMIT_MAX_BYTES)} bytes`,
                            'payload_too_large'
                        )
                        return
                    }
                    const idempotencyKey = requestHeader('idempotency-key')
                    const hash = bodyHash(raw)
                    if (idempotencyKey !== undefined) {
                        const existing = logsEmitIdempotency.get(idempotencyKey)
                        if (existing !== undefined) {
                            if (existing.hash !== hash) {
                                sendError(
                                    response,
                                    requestId,
                                    409,
                                    'CONFLICT',
                                    'Idempotency-Key was already used with a different request body',
                                    'idempotency_conflict'
                                )
                                return
                            }
                            writeJson(response, 200, existing.response)
                            return
                        }
                    }
                    const receivedAt = FIXED_GENERATED_AT
                    const firstCounter = emittedLogCounter
                    for (const line of input.lines) {
                        emittedLogCounter += 1
                        emittedLogs.push({
                            id: `emitted_${String(emittedLogCounter)}`,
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
                    const result = {
                        accepted: input.lines.length,
                        duplicates: 0,
                        firstId:
                            input.lines.length > 0
                                ? `emitted_${String(firstCounter + 1)}`
                                : null,
                        lastId:
                            input.lines.length > 0
                                ? `emitted_${String(emittedLogCounter)}`
                                : null,
                        receivedAt,
                    }
                    if (idempotencyKey !== undefined) {
                        logsEmitIdempotency.set(idempotencyKey, {
                            hash,
                            response: result,
                        })
                    }
                    writeJson(response, 200, result)
                    return
                }
                if (pathname === '/api/v1/logs/history' && method === 'GET') {
                    if (!scopesAllow('logs.read') || !featureAllowed('logs')) {
                        return
                    }
                    const params = parsedUrl.searchParams
                    const limitRaw = params.get('limit')
                    let limit = 100
                    if (limitRaw !== null) {
                        if (!/^[0-9]+$/u.test(limitRaw)) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'limit must be an integer between 1 and 500',
                                'invalid_limit'
                            )
                            return
                        }
                        const parsedLimit = Number.parseInt(limitRaw, 10)
                        if (parsedLimit < 1 || parsedLimit > 500) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'limit must be an integer between 1 and 500',
                                'invalid_limit'
                            )
                            return
                        }
                        limit = parsedLimit
                    }
                    const cursorRaw = params.get('cursor')
                    const totalLines = HISTORY_LINES.length + emittedLogs.length
                    let offset = 0
                    if (cursorRaw !== null) {
                        const match = /^hist_([0-9]+)$/u.exec(cursorRaw)
                        if (match === null) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid log history cursor',
                                'invalid_cursor'
                            )
                            return
                        }
                        const cursor = Number.parseInt(match[1] ?? '', 10)
                        if (cursor < 1 || cursor - 1 > totalLines) {
                            sendError(
                                response,
                                requestId,
                                412,
                                'FAILED_PRECONDITION',
                                'Log history cursor is beyond retention',
                                'cursor_expired',
                                { details: { retainedAfter: 'hist_1' } }
                            )
                            return
                        }
                        offset = cursor - 1
                    }
                    const level = params.get('level')
                    if (
                        level !== null &&
                        !['debug', 'info', 'warn', 'error'].includes(level)
                    ) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'level must be debug, info, warn or error',
                            'invalid_level'
                        )
                        return
                    }
                    const stream = params.get('stream')
                    if (
                        stream !== null &&
                        !['stdout', 'stderr'].includes(stream)
                    ) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'stream must be stdout or stderr',
                            'invalid_stream'
                        )
                        return
                    }
                    const sinceRaw = params.get('since')
                    const since =
                        sinceRaw === null ? undefined : Date.parse(sinceRaw)
                    if (sinceRaw !== null && Number.isNaN(since)) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'since must be an ISO datetime',
                            'invalid_since'
                        )
                        return
                    }
                    const untilRaw = params.get('until')
                    const until =
                        untilRaw === null ? undefined : Date.parse(untilRaw)
                    if (untilRaw !== null && Number.isNaN(until)) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'until must be an ISO datetime',
                            'invalid_until'
                        )
                        return
                    }
                    const text = params.get('text')
                    const fieldsRaw = params.get('fields')
                    const fieldsFilter =
                        fieldsRaw === null
                            ? undefined
                            : parseJsonObject(fieldsRaw)
                    if (fieldsRaw !== null && fieldsFilter === undefined) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'fields must be a JSON object',
                            'invalid_fields'
                        )
                        return
                    }
                    let lines: LogHistoryLine[] = [
                        ...HISTORY_LINES,
                        ...emittedLogs,
                    ]
                    if (level !== null) {
                        lines = lines.filter((line) => line.level === level)
                    }
                    if (stream !== null) {
                        lines = lines.filter((line) => line.stream === stream)
                    }
                    if (since !== undefined) {
                        lines = lines.filter(
                            (line) => Date.parse(line.at) >= since
                        )
                    }
                    if (until !== undefined) {
                        lines = lines.filter(
                            (line) => Date.parse(line.at) <= until
                        )
                    }
                    if (text !== null) {
                        lines = lines.filter((line) =>
                            line.message.includes(text)
                        )
                    }
                    if (fieldsFilter !== undefined) {
                        const entries = Object.entries(fieldsFilter)
                        lines = lines.filter((line) =>
                            entries.every(
                                ([key, value]) =>
                                    Object.prototype.hasOwnProperty.call(
                                        line.fields,
                                        key
                                    ) && jsonFieldEqual(line.fields[key], value)
                            )
                        )
                    }
                    const page = lines.slice(offset, offset + limit)
                    const nextOffset = offset + page.length
                    const truncated = nextOffset < lines.length
                    writeJson(response, 200, {
                        lines: page,
                        nextCursor: truncated
                            ? `hist_${String(nextOffset + 1)}`
                            : null,
                        truncated,
                        retentionFrom: FIXED_RETENTION_FROM,
                        generatedAt: FIXED_GENERATED_AT,
                    })
                    return
                }
                if (
                    pathname === '/api/v1/logs/history/stream' &&
                    method === 'GET'
                ) {
                    if (!scopesAllow('logs.read') || !featureAllowed('logs')) {
                        return
                    }
                    const params = parsedUrl.searchParams
                    const level = params.get('level')
                    if (
                        level !== null &&
                        !['debug', 'info', 'warn', 'error'].includes(level)
                    ) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'level must be debug, info, warn or error',
                            'invalid_level'
                        )
                        return
                    }
                    const stream = params.get('stream')
                    if (
                        stream !== null &&
                        !['stdout', 'stderr'].includes(stream)
                    ) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'stream must be stdout or stderr',
                            'invalid_stream'
                        )
                        return
                    }
                    const tailRaw = params.get('tail')
                    let tail = 100
                    if (tailRaw !== null) {
                        if (!/^[0-9]+$/u.test(tailRaw)) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'tail must be an integer between 0 and 500',
                                'invalid_tail'
                            )
                            return
                        }
                        const parsedTail = Number.parseInt(tailRaw, 10)
                        if (parsedTail > 500) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'tail must be an integer between 0 and 500',
                                'invalid_tail'
                            )
                            return
                        }
                        tail = parsedTail
                    }
                    const text = params.get('text')
                    const fieldsRaw = params.get('fields')
                    const fieldsFilter =
                        fieldsRaw === null
                            ? undefined
                            : parseJsonObject(fieldsRaw)
                    if (fieldsRaw !== null && fieldsFilter === undefined) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'fields must be a JSON object',
                            'invalid_fields'
                        )
                        return
                    }
                    const afterQuery = params.has('after')
                        ? (params.get('after') ?? '')
                        : undefined
                    const rawCursor =
                        afterQuery ?? requestHeader('last-event-id')
                    let afterIndex: number | undefined
                    let includeLive = false
                    if (rawCursor !== undefined) {
                        if (rawCursor.length === 0 || rawCursor.length > 512) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid log history cursor',
                                'invalid_cursor'
                            )
                            return
                        }
                        const match = /^hist_([0-9]+)$/u.exec(rawCursor)
                        if (match !== null) {
                            const cursor = Number.parseInt(match[1] ?? '', 10)
                            if (cursor < 1 || cursor > HISTORY_LINES.length) {
                                sendError(
                                    response,
                                    requestId,
                                    412,
                                    'FAILED_PRECONDITION',
                                    'Log history cursor is beyond retention',
                                    'cursor_expired',
                                    {
                                        details: {
                                            retainedAfter: `hist_${String(HISTORY_LINES.length)}`,
                                        },
                                    }
                                )
                                return
                            }
                            afterIndex = cursor
                            includeLive = cursor >= HISTORY_LINES.length
                        } else if (
                            emittedLogs.some((line) => line.id === rawCursor)
                        ) {
                            includeLive = true
                        } else {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid log history cursor',
                                'invalid_cursor'
                            )
                            return
                        }
                    }
                    const matchesFilters = (line: LogHistoryLine): boolean => {
                        if (level !== null && line.level !== level) return false
                        if (stream !== null && line.stream !== stream)
                            return false
                        if (text !== null && !line.message.includes(text))
                            return false
                        if (fieldsFilter !== undefined) {
                            const entries = Object.entries(fieldsFilter)
                            if (
                                !entries.every(
                                    ([key, value]) =>
                                        Object.prototype.hasOwnProperty.call(
                                            line.fields,
                                            key
                                        ) &&
                                        jsonFieldEqual(line.fields[key], value)
                                )
                            ) {
                                return false
                            }
                        }
                        return true
                    }
                    let lines: LogHistoryLine[] = HISTORY_LINES.filter(
                        (_, index) =>
                            afterIndex === undefined || index + 1 > afterIndex
                    ).filter(matchesFilters)
                    if (tail === 0) {
                        lines = []
                        includeLive = false
                    } else {
                        lines = lines.slice(-tail)
                    }
                    response.writeHead(200, {
                        'content-type': 'text/event-stream',
                        'cache-control': 'no-cache',
                        'x-accel-buffering': 'no',
                    })
                    for (const line of lines) {
                        response.write(
                            `id: ${line.id}\nevent: message\ndata: ${JSON.stringify(line)}\n\n`
                        )
                    }
                    if (includeLive && matchesFilters(LIVE_LINE)) {
                        response.write(
                            `id: ${LIVE_LINE.id}\nevent: message\ndata: ${JSON.stringify(LIVE_LINE)}\n\n`
                        )
                    }
                    response.write('event: close\n\n')
                    response.end()
                    return
                }
                if (pathname === '/api/v1/metrics' && method === 'GET') {
                    if (
                        !scopesAllow('metrics.read') ||
                        !featureAllowed('metrics')
                    ) {
                        return
                    }
                    writeJson(response, 200, {
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        metrics: [
                            {
                                name: 'container.cpu',
                                kind: 'gauge',
                                seriesCount: 1,
                                oldestAt: '2026-01-01T00:00:00.000Z',
                                newestAt: '2026-01-01T00:10:00.000Z',
                            },
                            {
                                name: 'container.memory',
                                kind: 'gauge',
                                seriesCount: 1,
                                oldestAt: '2026-01-01T00:00:00.000Z',
                                newestAt: '2026-01-01T00:10:00.000Z',
                            },
                        ],
                        generatedAt: FIXED_GENERATED_AT,
                    })
                    return
                }
                if (pathname === '/api/v1/metrics/series' && method === 'GET') {
                    if (
                        !scopesAllow('metrics.read') ||
                        !featureAllowed('metrics')
                    ) {
                        return
                    }
                    const params = parsedUrl.searchParams
                    const metric = (params.get('metric') ?? '').trim()
                    if (metric.length < 1 || metric.length > 128) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'metric must be between 1 and 128 characters',
                            'invalid_metric'
                        )
                        return
                    }
                    const range = params.get('range') ?? '1h'
                    if (!['1h', '6h', '24h', '7d', '30d'].includes(range)) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'range must be 1h, 6h, 24h, 7d or 30d',
                            'invalid_range'
                        )
                        return
                    }
                    const stepRaw = params.get('stepSeconds')
                    let stepSeconds = 60
                    if (stepRaw !== null) {
                        if (!/^[0-9]+$/u.test(stepRaw)) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'stepSeconds must be an integer between 10 and 86400',
                                'invalid_step'
                            )
                            return
                        }
                        const parsedStep = Number.parseInt(stepRaw, 10)
                        if (parsedStep < 10 || parsedStep > 86_400) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'stepSeconds must be an integer between 10 and 86400',
                                'invalid_step'
                            )
                            return
                        }
                        stepSeconds = parsedStep
                    }
                    const fromRaw = params.get('from')
                    const fromDate =
                        fromRaw === null
                            ? new Date('2026-01-01T00:00:00.000Z')
                            : new Date(fromRaw)
                    if (Number.isNaN(fromDate.getTime())) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'from must be an ISO datetime',
                            'invalid_from'
                        )
                        return
                    }
                    const toRaw = params.get('to')
                    const toDate =
                        toRaw === null
                            ? new Date('2026-01-01T00:10:00.000Z')
                            : new Date(toRaw)
                    if (Number.isNaN(toDate.getTime())) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'to must be an ISO datetime',
                            'invalid_to'
                        )
                        return
                    }
                    const labelsRaw = params.get('labels')
                    const labels =
                        labelsRaw === null
                            ? undefined
                            : parseJsonObject(labelsRaw)
                    if (labelsRaw !== null && labels === undefined) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'labels must be a JSON object',
                            'invalid_labels'
                        )
                        return
                    }
                    if (
                        metric !== 'container.cpu' &&
                        metric !== 'container.memory'
                    ) {
                        sendError(
                            response,
                            requestId,
                            404,
                            'NOT_FOUND',
                            `Unknown metric: ${metric}`,
                            'unknown_metric'
                        )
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
                        writeJson(response, 200, {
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
                    writeJson(response, 200, {
                        ...base,
                        source: 'raw',
                        coverage: 'full',
                        sampleCount: points.reduce(
                            (sum, point) => sum + point.samples,
                            0
                        ),
                        points,
                    })
                    return
                }
                if (pathname === '/api/v1/metrics/scrape' && method === 'GET') {
                    if (
                        !scopesAllow('metrics.read') ||
                        !featureAllowed('metrics')
                    ) {
                        return
                    }
                    if (
                        requestHeader('x-deployer-test-case') === 'unscrapeable'
                    ) {
                        sendError(
                            response,
                            requestId,
                            412,
                            'FAILED_PRECONDITION',
                            'Metrics scraping is not configured',
                            'scrape_unconfigured',
                            {
                                retryable: false,
                                details: {
                                    reason: 'observability.metrics.enabled is false or observability.metrics.port is missing',
                                },
                            }
                        )
                        return
                    }
                    writeJson(response, 200, {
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
                if (pathname === '/api/v1/usage' && method === 'GET') {
                    if (
                        !scopesAllow('usage.read') ||
                        !featureAllowed('usage')
                    ) {
                        return
                    }
                    const range = parsedUrl.searchParams.get('range') ?? '24h'
                    if (!['1h', '24h', '7d', '30d'].includes(range)) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'range must be 1h, 24h, 7d or 30d',
                            'invalid_range'
                        )
                        return
                    }
                    const testCase = requestHeader('x-deployer-test-case')
                    if (testCase === 'quota-policy-unavailable') {
                        sendError(
                            response,
                            requestId,
                            503,
                            'UNAVAILABLE',
                            'Runtime quota policy is unavailable',
                            'quota_policy_unavailable',
                            { retryable: true }
                        )
                        return
                    }
                    const quotaBase = quotaSummaryFor(testCase)
                    if (testCase === 'no-samples') {
                        writeJson(response, 200, {
                            range,
                            bucketSeconds: 60,
                            series: [],
                            totals: null,
                            sampleCount: 0,
                            generatedAt: FIXED_GENERATED_AT,
                            quota: {
                                ...quotaBase,
                                used: { requests: null, mutations: null },
                                remaining: { requests: null, mutations: null },
                            },
                        })
                        return
                    }
                    writeJson(response, 200, {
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
                            ...quotaBase,
                            used: { requests: 5, mutations: 1 },
                            remaining: {
                                requests: quotaBase.requestMax - 5,
                                mutations: quotaBase.mutationMax - 1,
                            },
                        },
                    })
                    return
                }
                if (pathname === '/api/v1/health' && method === 'GET') {
                    if (
                        !scopesAllow('health.read') ||
                        !featureAllowed('health')
                    ) {
                        return
                    }
                    const params = parsedUrl.searchParams
                    const limitRaw = params.get('limit')
                    let limit = 50
                    if (limitRaw !== null) {
                        if (!/^[0-9]+$/u.test(limitRaw)) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'limit must be an integer between 1 and 200',
                                'invalid_limit'
                            )
                            return
                        }
                        const parsedLimit = Number.parseInt(limitRaw, 10)
                        if (parsedLimit < 1 || parsedLimit > 200) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'limit must be an integer between 1 and 200',
                                'invalid_limit'
                            )
                            return
                        }
                        limit = parsedLimit
                    }
                    const cursorRaw = params.get('cursor')
                    let offset = 0
                    if (cursorRaw !== null) {
                        const match = /^hrec_([0-9]+)$/u.exec(cursorRaw)
                        if (match === null) {
                            sendError(
                                response,
                                requestId,
                                400,
                                'INVALID_ARGUMENT',
                                'Invalid health history cursor',
                                'invalid_cursor'
                            )
                            return
                        }
                        const cursor = Number.parseInt(match[1] ?? '', 10)
                        if (cursor < 1) {
                            sendError(
                                response,
                                requestId,
                                412,
                                'FAILED_PRECONDITION',
                                'Health history cursor is beyond retention',
                                'cursor_expired',
                                { details: { retainedAfter: 'hrec_1' } }
                            )
                            return
                        }
                        offset = cursor - 1
                    }
                    if (requestHeader('x-deployer-test-case') === 'no-health') {
                        writeJson(response, 200, {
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
                    const allReports = [
                        healthSeedReport(principal),
                        ...healthReports,
                    ]
                    if (offset > allReports.length) {
                        sendError(
                            response,
                            requestId,
                            412,
                            'FAILED_PRECONDITION',
                            'Health history cursor is beyond retention',
                            'cursor_expired',
                            { details: { retainedAfter: 'hrec_1' } }
                        )
                        return
                    }
                    const page = allReports.slice(offset, offset + limit)
                    const nextOffset = offset + page.length
                    const truncated = nextOffset < allReports.length
                    const latestReport =
                        allReports[allReports.length - 1] ?? null
                    const readiness = latestReport?.readiness
                    writeJson(response, 200, {
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        environment: principal.environment,
                        state:
                            typeof readiness === 'string'
                                ? readiness
                                : 'unknown',
                        source: latestReport === null ? 'none' : 'report',
                        latestReport: latestReport ?? null,
                        latestProbe: {
                            status: 'healthy',
                            checkedAt: '2026-01-01T00:00:00.000Z',
                            source: 'probe',
                        },
                        reports: page,
                        nextCursor: truncated
                            ? `hrec_${String(nextOffset + 1)}`
                            : null,
                        truncated,
                        generatedAt: FIXED_GENERATED_AT,
                    })
                    return
                }
                if (pathname === '/api/v1/health/report' && method === 'POST') {
                    if (
                        !scopesAllow('health.report') ||
                        !featureAllowed('health')
                    ) {
                        return
                    }
                    const raw = await readRequestBody(request)
                    let parsedBody: unknown
                    try {
                        parsedBody = JSON.parse(raw) as unknown
                    } catch {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'Request body must be valid JSON',
                            'invalid_json'
                        )
                        return
                    }
                    const parsed =
                        runtimeHealthReportInputSchema.safeParse(parsedBody)
                    if (!parsed.success) {
                        sendError(
                            response,
                            requestId,
                            400,
                            'INVALID_ARGUMENT',
                            'Invalid health report request',
                            'invalid_report'
                        )
                        return
                    }
                    if (
                        Buffer.byteLength(raw, 'utf8') >
                        RUNTIME_HEALTH_REPORT_MAX_BYTES
                    ) {
                        sendError(
                            response,
                            requestId,
                            413,
                            'RESOURCE_EXHAUSTED',
                            `Health report must be at most ${String(RUNTIME_HEALTH_REPORT_MAX_BYTES)} bytes`,
                            'payload_too_large'
                        )
                        return
                    }
                    const body = parsed.data
                    if (
                        !(
                            RUNTIME_HEALTH_SUPPORTED_RUNNERS as readonly string[]
                        ).includes(body.runner)
                    ) {
                        sendError(
                            response,
                            requestId,
                            412,
                            'FAILED_PRECONDITION',
                            `Unsupported health report runner: ${body.runner}`,
                            'unsupported_runner',
                            { retryable: false }
                        )
                        return
                    }
                    const idempotencyKey = requestHeader('idempotency-key')
                    const hash = bodyHash(raw)
                    if (idempotencyKey !== undefined) {
                        const existing =
                            healthReportIdempotency.get(idempotencyKey)
                        if (existing !== undefined) {
                            if (existing.hash !== hash) {
                                sendError(
                                    response,
                                    requestId,
                                    409,
                                    'CONFLICT',
                                    'Idempotency-Key was already used with a different request body',
                                    'idempotency_conflict'
                                )
                                return
                            }
                            writeJson(response, 200, existing.response)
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
                        : components.some(
                                (component) => component.liveness === 'dead'
                            )
                          ? 'dead'
                          : 'unknown'
                    const readiness =
                        components.some(
                            (component) => component.readiness === 'not_ready'
                        ) ||
                        dependencies.some(
                            (dependency) => dependency.status === 'unhealthy'
                        )
                            ? 'not_ready'
                            : components.some(
                                    (component) =>
                                        component.readiness === 'degraded' ||
                                        component.readiness === 'unknown'
                                ) ||
                                dependencies.some(
                                    (dependency) =>
                                        dependency.status === 'unknown'
                                )
                              ? 'degraded'
                              : 'ready'
                    const dependencyMap = new Map<
                        string,
                        (typeof dependencies)[number]
                    >()
                    for (const dependency of dependencies) {
                        dependencyMap.set(dependency.name, dependency)
                    }
                    const priorReports = healthReports.filter(
                        (report) =>
                            report.serviceId === principal.serviceId &&
                            report.deploymentId === principal.deploymentId &&
                            report.environment === principal.environment
                    )
                    const previous =
                        priorReports.length === 0
                            ? 'ready'
                            : ((priorReports[priorReports.length - 1]
                                  ?.readiness as string | undefined) ?? 'ready')
                    const transition =
                        previous === readiness ? 'unchanged' : 'changed'
                    healthCounter += 1
                    const report = {
                        id: `hrec_${String(healthCounter)}`,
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
                    healthReports.push(report)
                    if (idempotencyKey !== undefined) {
                        healthReportIdempotency.set(idempotencyKey, {
                            hash,
                            response: report,
                        })
                    }
                    writeJson(response, 200, report)
                    return
                }
                if (
                    method === 'GET' &&
                    (pathname === '/api/v1/config/watch' ||
                        pathname === '/api/v1/flags/watch')
                ) {
                    const isConfig = pathname === '/api/v1/config/watch'
                    const feature: RuntimeFeature = isConfig
                        ? 'config'
                        : 'flags'
                    if (rejectFeatures.has(feature)) {
                        writeJson(response, 412, featureRefusal(feature))
                        return
                    }
                    const requiredScope = isConfig
                        ? 'config.read'
                        : 'flags.read'
                    if (
                        principalScopes !== undefined &&
                        !principalScopes.includes(requiredScope)
                    ) {
                        writeJson(response, 403, {
                            code: 'PERMISSION_DENIED',
                            message: `Workload token lacks required scope: ${requiredScope}`,
                            requestId,
                        })
                        return
                    }
                    const parsedUrl = new URL(url, 'http://deployer')
                    const after = parsedUrl.searchParams.get('after')
                    if (
                        after !== null &&
                        (after.length === 0 || after.length > 512)
                    ) {
                        writeJson(response, 400, {
                            code: 'INVALID_ARGUMENT',
                            message:
                                'after must be between 1 and 512 characters',
                            reason: 'invalid_cursor',
                            requestId,
                        })
                        return
                    }
                    response.writeHead(200, {
                        'content-type': 'text/event-stream',
                        'cache-control': 'no-cache',
                        'x-accel-buffering': 'no',
                    })
                    const frames = isConfig
                        ? configWatchEvents.map((event) => ({
                              id: event.revision,
                              data: event,
                          }))
                        : (
                              options.flagWatchEvents ??
                              flagWatchEvents.map((event) => ({
                                  ...event,
                                  subjectId: subjectId ?? null,
                                  flags: [...event.flags],
                              }))
                          ).map((event) => ({
                              id: event.version,
                              data: event,
                          }))
                    for (const frame of frames) {
                        response.write(
                            `id: ${frame.id}\nevent: message\ndata: ${JSON.stringify(frame.data)}\n\n`
                        )
                    }
                    response.write('event: close\n\n')
                    response.end()
                    return
                }
                const result = await handler.handle(request, response, {
                    prefix: '/api',
                    context: {
                        requestId,
                        url,
                        requestHeaders: request.headers,
                        response,
                        ...(streamIndex === undefined ? {} : { streamIndex }),
                        ...(principalScopes === undefined
                            ? {}
                            : { scopes: principalScopes }),
                        ...(principalWhoami === undefined
                            ? {}
                            : { whoami: principalWhoami }),
                        ...(subjectId === undefined ? {} : { subjectId }),
                        ...(requestHeader('x-deployer-test-case') === undefined
                            ? {}
                            : {
                                  testCase: requestHeader(
                                      'x-deployer-test-case'
                                  ),
                              }),
                        ...(requestHeader('idempotency-key') === undefined
                            ? {}
                            : {
                                  idempotencyKey:
                                      requestHeader('idempotency-key'),
                              }),
                        ...(authToken === undefined ? {} : { authToken }),
                    },
                })
                if (!result.matched) {
                    if (!response.headersSent) {
                        writeJson(response, 404, {
                            code: 'NOT_FOUND',
                            message: 'The requested route does not exist',
                            requestId,
                        })
                    }
                }
            }
            void handle().catch(() => {
                if (!response.headersSent) {
                    writeJson(response, 500, {
                        code: 'INTERNAL',
                        message: 'Internal server error',
                        requestId,
                    })
                } else {
                    response.destroy()
                }
            })
        })

        const agent = new FakeRuntimeAgent(
            socketPath,
            token,
            server,
            directory,
            recordedRequests
        )

        await new Promise<void>((resolve, reject) => {
            const onError = (error: unknown): void => {
                server.off('listening', onListening)
                if (directory !== undefined) {
                    rmSync(directory, { recursive: true, force: true })
                }
                reject(
                    error instanceof FakeAgentUnavailableError
                        ? error
                        : new FakeAgentUnavailableError(
                              socketPath,
                              `The fake runtime agent failed to bind "${socketPath}": ${
                                  error instanceof Error
                                      ? error.message
                                      : String(error)
                              }`
                          )
                )
            }
            const onListening = (): void => {
                server.off('error', onError)
                resolve()
            }
            server.once('error', onError)
            server.once('listening', onListening)
            server.listen(socketPath)
        })

        return agent
    }

    /** Stop the server, destroy open connections and remove the socket. */
    close(): Promise<void> {
        this.closePromise ??= this.finishClose()
        return this.closePromise
    }

    [Symbol.asyncDispose](): Promise<void> {
        return this.close()
    }

    private finishClose(): Promise<void> {
        if (this.closed) return Promise.resolve()
        this.closed = true
        this.server.closeAllConnections()
        return new Promise<void>((resolve) => {
            this.server.close(() => {
                rmSync(this.socketPath, { force: true })
                if (this.directory !== undefined) {
                    rmSync(this.directory, { recursive: true, force: true })
                }
                resolve()
            })
        })
    }
}

/** Convenience factory mirroring `FakeRuntimeAgent.start`. */
export function startFakeAgent(
    options: FakeRuntimeAgentOptions = {}
): Promise<FakeRuntimeAgent> {
    return FakeRuntimeAgent.start(options)
}
