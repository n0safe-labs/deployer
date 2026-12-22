// Public structural types of `@deployer/runtime-sdk`.
//
// Every type here is declared locally instead of re-exported from the private
// runtime-app contracts package. The contracts are bundled into the published
// runtime code, but emitted `.d.ts` files must not import a private workspace
// package a consumer cannot install. Keep these shapes in sync with the wire
// contract (the protocol conformance vectors and fake agent tests catch drift).

export type RuntimeFeature =
    | 'identity'
    | 'discovery'
    | 'config'
    | 'flags'
    | 'logs'
    | 'metrics'
    | 'health'
    | 'processes'
    | 'jobs'
    | 'schedules'
    | 'events'
    | 'storage'
    | 'usage'
    | 'database'
    | 'secrets'
    | 'auth'
    | 'access_log'
    | 'gateway'
    | 'network'
    | 'webhooks'
    | 'cdn'
    | 'sidecars'

export type RuntimeScope =
    | 'identity'
    | 'discovery'
    | 'config.read'
    | 'flags.read'
    | 'logs.read'
    | 'logs.write'
    | 'metrics.read'
    | 'metrics.write'
    | 'usage.read'
    | 'health.read'
    | 'health.report'
    | 'storage.read'
    | 'storage.write'
    | 'database.read'
    | 'database.write'
    | 'secrets.metadata'
    | 'secrets.read'
    | 'secrets.write'
    | 'secrets.rotate'
    | 'processes.read'
    | 'processes.write'
    | 'processes.exec'
    | 'jobs.read'
    | 'jobs.write'
    | 'schedules.read'
    | 'schedules.manage'
    | 'events.read'
    | 'events.publish'
    | 'auth.peer'
    | 'auth.verify'
    | 'access_log.read'
    | 'gateway.exchange'
    | 'gateway.read'
    | 'gateway.revoke'
    | 'network.read'
    | 'network.manage'
    | 'webhooks.read'
    | 'webhooks.manage'
    | 'cdn.read'
    | 'cdn.write'
    | 'sidecars.read'
    | 'sidecars.manage'

/** H05 conditional/header, watch and limit constants (mirror contracts). */
export const RUNTIME_IF_NONE_MATCH_HEADER = 'if-none-match'
export const RUNTIME_IF_MODIFIED_SINCE_HEADER = 'if-modified-since'
export const RUNTIME_ETAG_HEADER = 'etag'
export const RUNTIME_LAST_MODIFIED_HEADER = 'last-modified'
export const RUNTIME_WATCH_CURSOR_PREFIX = 'wcur_'
export const RUNTIME_WATCH_CURSOR_MAX_LENGTH = 512
export const RUNTIME_WATCH_CURSOR_PATTERN = /^wcur_[A-Za-z0-9_-]{8,200}$/
export const RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT = 50
export const RUNTIME_WATCH_HISTORY_LIMIT_MAX = 100
export const RUNTIME_WATCH_POLL_WAIT_DEFAULT_MS = 0
export const RUNTIME_WATCH_POLL_WAIT_MAX_MS = 30_000
export const RUNTIME_WATCH_IF_NONE_MATCH_MAX_LENGTH = 512
export const RUNTIME_WATCH_IF_MODIFIED_SINCE_MAX_LENGTH = 64
export const RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS = 100
export const RUNTIME_FLAG_EVALUATE_BATCH_KEY_MAX_LENGTH = 120
export const RUNTIME_LOG_TAIL_FEATURE = 'logs' as const
export const RUNTIME_LOG_TAIL_SCOPE = 'logs.read' as const
export const RUNTIME_LOG_TAIL_PATH = '/v1/logs/tail' as const
export const RUNTIME_LOG_TAIL_TEXT_MAX_LENGTH = 512
export const RUNTIME_LOG_TAIL_FIELDS_MAX_LENGTH = 2048
export const RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_LENGTH = 128
export const RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_COUNT = 32
export const RUNTIME_LOG_TAIL_AFTER_MAX_LENGTH = 512
export const RUNTIME_LOG_TAIL_DEFAULT_TAIL = 200
export const RUNTIME_LOG_TAIL_MAX_TAIL = 5000
export const RUNTIME_LOG_TAIL_DEFAULT_BUFFER = 1000
export const RUNTIME_LOG_TAIL_MAX_BUFFER = 10_000
export const RUNTIME_LOG_TAIL_MAX_LINE_BYTES = 64 * 1024
export const RUNTIME_LOG_TAIL_FIELD_SELECTOR_PATTERN =
    /^[A-Za-z0-9_$-]+(?:\[\d+\])?(?:\.[A-Za-z0-9_$-]+(?:\[\d+\])?)*$/
export const RUNTIME_METRIC_EMIT_MAX_POINTS = 500
export const RUNTIME_METRIC_EMIT_MAX_BYTES = 256 * 1024
export const RUNTIME_METRIC_LABEL_MAX_KEYS = 32
export const RUNTIME_METRIC_LABEL_KEY_MAX = 64
export const RUNTIME_METRIC_LABEL_VALUE_MAX = 256
export const RUNTIME_METRIC_NAME_MAX = 120
export const RUNTIME_METRIC_NAME_PATTERN = /^[a-zA-Z_:][a-zA-Z0-9_:.-]{0,119}$/
export const RUNTIME_METRIC_LABEL_KEY_PATTERN =
    /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,63}$/
export const RUNTIME_METRIC_MAX_ABS_VALUE = 1e15
export const RUNTIME_METRIC_SCRAPE_MAX_LABELS = 32
export const RUNTIME_METRIC_STREAM_CURSOR_PREFIX = 'msm_'
export const ACCESS_LOG_WINDOWS = ['1h', '6h', '24h', '7d'] as const
export const ACCESS_LOG_SOURCES = [
    'traefik',
    'docker',
    'kubernetes',
    'nomad',
] as const
export const ACCESS_LOG_SOURCE_STATUSES = [
    'available',
    'unavailable',
    'refused',
    'not_checked',
] as const
export const ACCESS_LOG_WINDOW_MS: Readonly<Record<AccessLogWindow, number>> = {
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
}
export const ACCESS_LOG_MAX_WINDOW_MS = ACCESS_LOG_WINDOW_MS['7d']
export const ACCESS_LOG_MAX_SAMPLE = 5_000
export const ACCESS_LOG_MAX_PAGE_SIZE = 200
export const ACCESS_LOG_CURSOR_TTL_SECONDS = 900

export type RuntimeInfo = {
    protocolVersion: 1
    minProtocolVersion: 1
    maxProtocolVersion: 1
    features: RuntimeFeature[]
}

export type RuntimeQuotaPolicySource = 'runtime_defaults' | 'runtime_policy'

export type RuntimeQuotaScopeKind =
    'organization' | 'project' | 'environment' | 'service' | 'workload'

export type RuntimeQuotaSummary = {
    source: RuntimeQuotaPolicySource
    requestWindowMs: number
    requestMax: number
    mutationWindowMs: number
    mutationMax: number
    maxConcurrency: number
    maxStreams: number
    policyId?: string | null
    scopeKind?: RuntimeQuotaScopeKind | null
    scopeRef?: string | null
    revision?: number | null
    fetchedAt?: string
    leaseRetryAfterMs?: number
}

export type RuntimeEffectivePolicySummary = {
    allowedFeatures: string[]
    deniedProcedures: string[]
    allowedScopes: string[]
    scopeKind?: string
    scopeRef?: string | null
    revision?: number
}

export type RuntimeWhoami = {
    workloadId: string
    serviceId: string
    deploymentId: string
    projectId: string
    environment: string
    node: string
    scopes: string[]
    protocolVersion: 1
    organizationId?: string
    environmentId?: string
    gen?: number
    exp?: number
    jti?: string
    aud?: 'deployer-runtime'
    nodes?: string[]
    features?: RuntimeFeature[]
    effectivePolicy?: RuntimeEffectivePolicySummary
    quota?: RuntimeQuotaSummary
}

export type RuntimeDeployment = {
    organizationId: string
    projectId: string
    environmentId: string
    environment: string
    deploymentId: string
    serviceId: string
    node: string
    release: string | null
    image: string | null
    replicas: number | null
    startedAt: string | null
}

export type RuntimeService = {
    name: string
    endpoint: string
    healthy: boolean
    replicas: number
    deploymentId: string | null
}

export type RuntimeDiscoveryWaitQuery = {
    timeoutMs?: number
    pollIntervalMs?: number
}

export type RuntimeConfigSnapshot = {
    revision: string
    etag: string
    updatedAt: string
    env: Record<string, string>
    settings: Record<string, unknown>
    redactedKeys: string[]
}

export type RuntimeConfigWatchQuery = {
    after?: string
}

export type RuntimeConfigWatchEvent = {
    revision: string
    etag: string
    updatedAt: string
    changedKeys: string[]
    env: Record<string, string>
    settings: Record<string, unknown>
    redactedKeys: string[]
}

export type RuntimeConfigWatchHistoryEvent = RuntimeConfigWatchEvent & {
    sequence: number
    cursor: string
    lastModified: string
}

export type RuntimeConfigHistoryQuery = {
    after?: string
    limit?: number
}

export type RuntimeConfigHistoryPage = {
    events: RuntimeConfigWatchHistoryEvent[]
    nextCursor: string | null
    hasMore: boolean
    retentionFrom: string
    generatedAt: string
}

export type RuntimeConfigWatchPollQuery = {
    after?: string
    waitMs?: number
    ifNoneMatch?: string
    ifModifiedSince?: string
}

export type RuntimeConfigWatchPollResponse = {
    httpStatus: 200 | 304
    notModified: boolean
    timedOut: boolean
    cursor: string
    revision: string
    etag: string
    lastModified: string
    event?: RuntimeConfigWatchHistoryEvent
    snapshot?: RuntimeConfigSnapshot
    changedKeys?: string[]
}

export type RuntimeFlagKind = 'boolean' | 'string' | 'number' | 'json'

export type RuntimeFlagValue =
    boolean | string | number | unknown[] | Record<string, unknown>

export type RuntimeFlagScopeKind =
    'platform' | 'project' | 'environment' | 'service'

export type RuntimeFlagSnapshotEntry = {
    id: string
    key: string
    name: string
    description: string
    kind: RuntimeFlagKind
    value: RuntimeFlagValue
    enabled: boolean
    scopeKind: RuntimeFlagScopeKind
    scopeRef: string
    projectId: string | null
    environmentId: string | null
    serviceId: string | null
    priority: number
    rolloutPercentage: number
    rowVersion: number
    updatedAt: string
}

export type RuntimeFlagSnapshot = {
    version: string
    etag: string
    generatedAt: string
    subjectId: string | null
    flags: RuntimeFlagSnapshotEntry[]
}

export type RuntimeFlagEvaluation = {
    key: string
    value: RuntimeFlagValue
    kind: RuntimeFlagKind
    source: 'flag' | 'fallback'
    reason:
        | 'matched'
        | 'rollout_excluded'
        | 'unknown'
        | 'disabled'
        | 'kind_mismatch'
    flagId: string | null
    scopeKind: RuntimeFlagScopeKind | null
}

export type RuntimeFlagEvaluateInput = {
    key: string
    fallback: RuntimeFlagValue
    subjectId?: string
}

export type RuntimeFlagWatchQuery = {
    after?: string
}

export type RuntimeFlagWatchEvent = {
    version: string
    etag: string
    generatedAt: string
    subjectId: string | null
    changedKeys: string[]
    flags: RuntimeFlagSnapshotEntry[]
}

export type RuntimeFlagWatchHistoryEvent = RuntimeFlagWatchEvent & {
    sequence: number
    cursor: string
    lastModified: string
}

export type RuntimeFlagHistoryQuery = {
    after?: string
    limit?: number
    subjectId?: string
}

export type RuntimeFlagHistoryPage = {
    events: RuntimeFlagWatchHistoryEvent[]
    nextCursor: string | null
    hasMore: boolean
    retentionFrom: string
    generatedAt: string
}

export type RuntimeFlagWatchPollQuery = {
    after?: string
    waitMs?: number
    subjectId?: string
    ifNoneMatch?: string
    ifModifiedSince?: string
}

export type RuntimeFlagWatchPollResponse = {
    httpStatus: 200 | 304
    notModified: boolean
    timedOut: boolean
    cursor: string
    version: string
    etag: string
    lastModified: string
    event?: RuntimeFlagWatchHistoryEvent
    snapshot?: RuntimeFlagSnapshot
    changedKeys?: string[]
}

export type RuntimeFlagEvaluateBatchItem = {
    key: string
    fallback: RuntimeFlagValue
    subjectId?: string
}

export type RuntimeFlagEvaluateBatchInput = {
    items: RuntimeFlagEvaluateBatchItem[]
    subjectId?: string
}

export type RuntimeFlagBatchItemErrorCode =
    'INVALID_ARGUMENT' | 'FAILED_PRECONDITION'

export type RuntimeFlagBatchItemErrorReason =
    | 'invalid_flag_key'
    | 'invalid_subject'
    | 'kind_mismatch'
    | 'evaluation_failed'

export type RuntimeFlagBatchItemError = {
    code: RuntimeFlagBatchItemErrorCode
    reason: RuntimeFlagBatchItemErrorReason
    message: string
}

export type RuntimeFlagEvaluateBatchResult =
    | {
          index: number
          key: string
          ok: true
          evaluation: RuntimeFlagEvaluation
      }
    | {
          index: number
          key: string
          ok: false
          error: RuntimeFlagBatchItemError
      }

export type RuntimeFlagEvaluateBatchOutput = {
    etag: string
    version: string
    generatedAt: string
    subjectId: string | null
    results: RuntimeFlagEvaluateBatchResult[]
}

export type RuntimeLogLevel = 'info' | 'warn' | 'error'
export type RuntimeLogStream = 'stdout' | 'stderr'

export type RuntimeLogLine = {
    id: string
    containerId: string
    containerName: string
    at: string
    stream: RuntimeLogStream
    level: RuntimeLogLevel
    text: string
}

export type RuntimeLogsPage = {
    lines: RuntimeLogLine[]
    truncated: boolean
}

export type RuntimeLogsQuery = {
    limit?: number
    since?: Date | string
}

export type RuntimeEmitLogLevel = 'debug' | 'info' | 'warn' | 'error'

export type RuntimeLogEmitLine = {
    level: RuntimeEmitLogLevel
    stream?: RuntimeLogStream
    message: string
    fields?: Record<string, unknown>
    traceId?: string
    spanId?: string
    at?: string
}

export type RuntimeLogEmitInput = {
    lines: RuntimeLogEmitLine[]
    traceparent?: string
}

export type RuntimeLogEmitResult = {
    accepted: number
    duplicates: number
    firstId: string | null
    lastId: string | null
    receivedAt: string
}

export type RuntimeLogHistoryLine = {
    id: string
    at: string
    receivedAt: string
    level: RuntimeEmitLogLevel
    stream: RuntimeLogStream
    message: string
    fields: Record<string, unknown>
    traceparent: string | null
    traceId: string | null
    spanId: string | null
    containerId: string
    containerName: string
    source: string
    serviceId: string | null
    deploymentId: string | null
    environment: string | null
}

export type RuntimeLogHistoryQuery = {
    cursor?: string
    limit?: number
    since?: Date | string
    until?: Date | string
    level?: RuntimeEmitLogLevel
    stream?: RuntimeLogStream
    text?: string
    fields?: string
}

export type RuntimeLogHistoryPage = {
    lines: RuntimeLogHistoryLine[]
    nextCursor: string | null
    truncated: boolean
    retentionFrom: string
    generatedAt: string
}

export type RuntimeLogHistoryStreamQuery = {
    after?: string
    tail?: number
    level?: RuntimeEmitLogLevel
    stream?: RuntimeLogStream
    text?: string
    fields?: string
}

export type RuntimeLogHistoryCursor = {
    readonly at: string
    readonly atMs: number
    readonly id: string
}

export type RuntimeLogTailMode = 'text' | 'structured' | 'json' | 'fields'
export type RuntimeLogTailLevel =
    'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'
export type RuntimeLogTailSource =
    'docker' | 'kubernetes' | 'nomad' | 'process' | 'local-file'
export type RuntimeLogTailErrorCode =
    | 'log_source_unavailable'
    | 'log_stream_failed'
    | 'cursor_expired'
    | 'cursor_invalid'
    | 'backpressure'
export type RuntimeLogTailEndReason =
    | 'completed'
    | 'until_reached'
    | 'source_closed'
    | 'cancelled'
    | 'backpressure'

export type RuntimeLogTailQuery = {
    mode?: RuntimeLogTailMode
    level?: RuntimeLogTailLevel
    stream?: RuntimeLogStream
    text?: string
    fields?: string
    after?: string
    since?: Date | string
    until?: Date | string
    tail?: number
    follow?: boolean
    maxBuffer?: number
}

export type RuntimeLogTailLine = {
    id: string
    cursor: string
    at: string
    containerId: string
    containerName: string
    source: RuntimeLogTailSource
    stream: RuntimeLogStream
    level: RuntimeLogTailLevel
    format: RuntimeLogTailMode
    text?: string
    message?: string
    fields?: Record<string, unknown>
    truncated?: boolean
}

export type RuntimeLogTailErrorEvent = {
    type: 'error'
    code: RuntimeLogTailErrorCode
    message: string
    reason?: string
    retryable: boolean
    details?: Record<string, unknown>
}

export type RuntimeLogTailEndEvent = {
    type: 'end'
    cursor: string | null
    reason: RuntimeLogTailEndReason
    at: string
}

export type RuntimeLogTailEvent =
    | { type: 'line'; line: RuntimeLogTailLine }
    | RuntimeLogTailErrorEvent
    | RuntimeLogTailEndEvent

export type RuntimeMetricRange = '1h' | '6h' | '24h' | '7d' | '30d'

export type RuntimeMetricCatalogEntry = {
    name: string
    kind: 'gauge' | 'counter'
    seriesCount: number
    oldestAt: string | null
    newestAt: string | null
}

export type RuntimeMetricsCatalog = {
    serviceId: string
    deploymentId: string
    environment: string
    metrics: RuntimeMetricCatalogEntry[]
    generatedAt: string
}

export type RuntimeMetricsSeriesQuery = {
    metric: string
    range?: RuntimeMetricRange
    stepSeconds?: number
    from?: Date | string
    to?: Date | string
    labels?: string
}

export type RuntimeMetricPoint = {
    at: string
    min: number
    max: number
    avg: number
    sum: number
    samples: number
}

export type RuntimeMetricsSeries = {
    metric: string
    serviceId: string
    deploymentId: string
    environment: string
    from: string
    to: string
    stepSeconds: number
    aggregation: 'avg'
    source: 'raw' | 'rollup' | 'none'
    coverage: 'full' | 'partial' | 'none'
    sampleCount: number
    points: RuntimeMetricPoint[]
    retentionFrom: string | null
    generatedAt: string
}

export type RuntimeMetricsScrape = {
    serviceId: string
    deploymentId: string
    environment: string
    configured: true
    descriptor: {
        enabled: boolean
        path: string
        port: number
        scheme: 'http' | 'https'
        intervalSeconds: number
        labels: Record<string, string>
    }
    source: 'service' | 'project' | 'none'
    generatedAt: string
}

export type RuntimeMetricKind = 'gauge' | 'counter'

export type RuntimeMetricLabels = Record<string, string>

export type RuntimeMetricEmitPoint = {
    name: string
    kind: RuntimeMetricKind
    value: number
    labels?: RuntimeMetricLabels
    at?: string
}

export type RuntimeMetricEmitInput = {
    points: RuntimeMetricEmitPoint[]
    idempotencyKey?: string
}

export type RuntimeMetricEmitResult = {
    accepted: number
    duplicates: number
    rejected?: number
    firstAt?: string
    lastAt?: string
    receivedAt: string
    sampleIds?: string[]
}

export type RuntimeMetricStreamMode = 'raw' | 'histogram'

export type RuntimeMetricStreamQuery = {
    metric?: string
    labels?: string
    after?: string
    tail?: number
    follow?: boolean
    mode?: RuntimeMetricStreamMode
    bucketSeconds?: number
    since?: Date | string
    until?: Date | string
}

export type RuntimeMetricStreamSample = {
    id?: string
    metric: string
    kind: RuntimeMetricKind
    value: number
    labels: RuntimeMetricLabels
    at: string
    cursor: string
}

export type RuntimeMetricStreamHistogram = {
    bucketStart: string
    min: number
    max: number
    avg: number
    sum: number
    count: number
}

export type RuntimeMetricStreamErrorCode =
    'metrics_stream_failed' | 'cursor_invalid' | 'backpressure'

export type RuntimeMetricStreamEvent =
    | {
          type: 'sample'
          sample: RuntimeMetricStreamSample
          histogram?: RuntimeMetricStreamHistogram
          cursor: string
      }
    | {
          type: 'error'
          code: RuntimeMetricStreamErrorCode
          message: string
          reason?: string
          retryable: boolean
          details?: Record<string, unknown>
      }
    | {
          type: 'end'
          cursor: string
          reason: string
          at: string
      }

export type RuntimeMetricScrapeScheme = 'http' | 'https'
export type RuntimeMetricScrapeProviderStatus =
    'available' | 'unavailable' | 'refused' | 'not_checked'

export type RuntimeMetricScrapeProvider = {
    available: boolean
    status: RuntimeMetricScrapeProviderStatus
    dependency?: string
    manualPath?: string
    reason?: string
}

export type RuntimeMetricScrapeConfig = {
    configured: boolean
    enabled: boolean
    path: string
    port: number
    scheme: RuntimeMetricScrapeScheme
    intervalSeconds: number
    timeoutMs: number
    labels: Record<string, string>
    authSecretConfigured: boolean
    authSecretRefMasked: string | null
    version: number
    updatedAt: string | null
    source: 'runtime-app' | 'none'
    applied: boolean
    provider: RuntimeMetricScrapeProvider
}

export type RuntimeMetricScrapeConfigSetInput = {
    enabled: boolean
    path: string
    port: number
    scheme: RuntimeMetricScrapeScheme
    intervalSeconds: number
    timeoutMs: number
    labels?: RuntimeMetricLabels
    authSecretRef?: string | null
    expectedVersion?: number
}

export type RuntimeMetricScrapeConfigDeleteResult = {
    deleted: boolean
}

export type RuntimeMetricCollectorId =
    | 'metric-history'
    | 'kubernetes-logs'
    | 'kubernetes-metrics'
    | 'nomad-logs'
    | 'nomad-metrics'

export type RuntimeMetricCollectorProvider = 'runtime' | 'kubernetes' | 'nomad'
export type RuntimeMetricCollectorKind = 'history' | 'logs' | 'metrics'
export type RuntimeMetricCollectorAvailability =
    'available' | 'unavailable' | 'refused' | 'not_checked'
export type RuntimeMetricCollectorRunStatus =
    'succeeded' | 'partial' | 'failed' | 'skipped' | 'refused'

export type RuntimeMetricCollectorCounts = {
    samples?: number
    rollups?: number
    pruned?: number
    logs?: number
    skipped?: number
    failed?: number
}

export type RuntimeMetricCollectorLastRun = {
    status: RuntimeMetricCollectorRunStatus
    startedAt: string
    finishedAt?: string | null
    counts?: RuntimeMetricCollectorCounts
    error?: string | null
    refusalReason?: string | null
    dependency?: string | null
}

export type RuntimeMetricCollectorRun = RuntimeMetricCollectorLastRun & {
    id: string | null
}

export type RuntimeMetricCollectorState = {
    cursor?: Record<string, unknown> | null
    checkpoint?: Record<string, unknown> | null
    leaseOwner?: string | null
    leaseExpiresAt?: string | null
    lastSuccessAt?: string | null
    lastError?: string | null
}

export type RuntimeMetricCollector = {
    id: RuntimeMetricCollectorId
    provider: RuntimeMetricCollectorProvider
    kind: RuntimeMetricCollectorKind
    enabled: boolean
    availability: RuntimeMetricCollectorAvailability
    dependency?: string | null
    manualPath?: string | null
    refusalReason?: string | null
    lastRun?: RuntimeMetricCollectorLastRun | null
    state?: RuntimeMetricCollectorState
}

export type RuntimeMetricCollectors = {
    collectors: RuntimeMetricCollector[]
    generatedAt: string
}

export type RuntimeMetricCollectorParams = {
    collectorId: RuntimeMetricCollectorId
}

export type RuntimeMetricCollectorRunInput = {
    at?: string
}

export type RuntimeMetricCollectorRunResult = {
    run: RuntimeMetricCollectorRun
    collector: RuntimeMetricCollector
}

export type RuntimeUsageBucket = {
    bucketStart: string
    requests: number
    mutations: number
    streamOpens: number
    rateLimitRefusals: number
    bytesIn: number
    bytesOut: number
    sampleCount: number
}

export type RuntimeUsageTotals = {
    requests: number
    mutations: number
    streamOpens: number
    rateLimitRefusals: number
    bytesIn: number
    bytesOut: number
    sampleCount: number
}

export type RuntimeUsageRead = {
    range: '1h' | '24h' | '7d' | '30d'
    bucketSeconds: 60
    series: RuntimeUsageBucket[]
    totals: RuntimeUsageTotals | null
    sampleCount: number
    generatedAt: string
}

export type RuntimeUsageQuota = RuntimeQuotaSummary & {
    used: { requests: number | null; mutations: number | null }
    remaining: { requests: number | null; mutations: number | null }
}

export type RuntimeUsage = RuntimeUsageRead & {
    quota: RuntimeUsageQuota
}

export type RuntimeUsageQuery = {
    range?: '1h' | '24h' | '7d' | '30d'
}

export type RuntimeHealthLiveness = 'alive' | 'dead' | 'unknown'
export type RuntimeHealthReadiness =
    'ready' | 'degraded' | 'not_ready' | 'unknown'
export type RuntimeHealthDependencyStatus = 'healthy' | 'unhealthy' | 'unknown'

export type RuntimeHealthDependency = {
    name: string
    status: RuntimeHealthDependencyStatus
    details?: Record<string, unknown>
}

export type RuntimeHealthComponent = {
    name: string
    liveness: RuntimeHealthLiveness
    readiness: RuntimeHealthReadiness
    dependencies?: RuntimeHealthDependency[]
    details?: Record<string, unknown>
}

export type RuntimeHealthReportInput = {
    runner: string
    reportedAt?: string
    components: RuntimeHealthComponent[]
    details?: Record<string, unknown>
}

export type RuntimeHealthReport = {
    id: string
    serviceId: string
    deploymentId: string
    environment: string
    environmentId: string | null
    runner: string
    liveness: RuntimeHealthLiveness
    readiness: RuntimeHealthReadiness
    transition: 'first' | 'changed' | 'unchanged'
    previousReadiness: RuntimeHealthReadiness | null
    components: RuntimeHealthComponent[]
    dependencies: RuntimeHealthDependency[]
    details: Record<string, unknown> | null
    reportedAt: string
    receivedAt: string
}

export type RuntimeHealthProbe = {
    status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    checkedAt: string | null
    source: 'probe' | 'none'
}

export type RuntimeHealthHistoryQuery = {
    limit?: number
    cursor?: string
}

export type RuntimeHealthHistoryPage = {
    serviceId: string
    deploymentId: string
    environment: string
    state: 'ready' | 'degraded' | 'not_ready' | 'unknown'
    source: 'report' | 'probe' | 'none'
    latestReport: RuntimeHealthReport | null
    latestProbe: RuntimeHealthProbe
    reports: RuntimeHealthReport[]
    nextCursor: string | null
    truncated: boolean
    generatedAt: string
}

export type RuntimeStorageVolumesInput = Record<string, never>

export type RuntimeStorageFreeSpace = {
    status: 'known' | 'unknown'
    bytes: number | null
    reason: string | null
}

export type RuntimeStorageVolume = {
    name: string
    storageType: 'volume' | 'local' | 'nfs'
    mountPath: string
    readOnly: boolean
    freeSpace: RuntimeStorageFreeSpace
}

export type RuntimeStorageObjectStore = {
    bucketId: string
    bucketName: string
    endpoint: string
    region: string
    prefix: string | null
    forcePathStyle: boolean
}

export type RuntimeStorageVolumes = {
    serviceId: string
    deploymentId: string
    environment: string
    storageType: 'volume' | 'local' | 'nfs' | 's3' | null
    volumes: RuntimeStorageVolume[]
    objectStore: RuntimeStorageObjectStore | null
    generatedAt: string
}

export type RuntimeStoragePresignInput = {
    key: string
    expiresSeconds?: number
    contentType?: string
}

export type RuntimeStoragePresign = {
    url: string
    method: 'GET' | 'PUT'
    key: string
    ttlSeconds: number
    expiresAt: string
}

export type RuntimeStorageCredentialRedeemInput = {
    ref: string
    ttlSeconds?: number
}

export type RuntimeStorageCredentialRedeem = {
    leaseId: string
    ref: string
    status: 'active' | 'expired' | 'revoked'
    bucketId: string
    bucketName: string
    endpoint: string
    region: string
    prefix: string | null
    forcePathStyle: boolean
    issuedAt: string
    expiresAt: string
    revokedPriorLeaseIds: string[]
    credentials: {
        accessKeyId: string
        secretAccessKey: string
        sessionToken: string
    }
}

export type RuntimeStorageFreeSpaceStatus = 'ok' | 'stale' | 'unknown'

export type RuntimeStorageFreeSpaceWarningCode =
    'free_space_low' | 'free_space_critical' | 'inodes_low'

export type RuntimeStorageFreeSpaceWarning = {
    code: RuntimeStorageFreeSpaceWarningCode
    thresholdBytes: number | null
    thresholdPercent: number | null
    message: string
}

export type RuntimeStorageVolumeStat = {
    volumeName: string
    mountPath: string
    provider: 'local' | 'volume' | 'nfs' | 's3' | 'unknown'
    status: RuntimeStorageFreeSpaceStatus
    totalBytes: number | null
    freeBytes: number | null
    usedBytes: number | null
    inodesTotal: number | null
    inodesFree: number | null
    collectedAt: string | null
    staleAfterMs: number
    reason: string | null
    dependency: string | null
    manualPath: string | null
    warnings: RuntimeStorageFreeSpaceWarning[]
}

export type RuntimeStorageFreeSpaceQuery = {
    volumeName?: string
    staleAfterMs?: number
    warnFreeBytes?: number
    warnFreePercent?: number
}

export type RuntimeStorageVolumeStats = {
    serviceId: string
    deploymentId: string
    environment: string
    volumes: RuntimeStorageVolumeStat[]
    generatedAt: string
}

export type RuntimeDatabaseEngine =
    'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
export type RuntimeDatabaseStatus =
    'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'

export type RuntimeDatabaseBinding = {
    databaseId: string
    name: string
    engine: RuntimeDatabaseEngine
    status: RuntimeDatabaseStatus
    databaseName: string
    username: string
    host: string
    port: number
    publicPort: number | null
    credentialRef: string
    serviceId: string
    projectId: string
}

export type RuntimeDatabasesList = {
    serviceId: string
    deploymentId: string
    environment: string
    databases: RuntimeDatabaseBinding[]
    generatedAt: string
}

export type RuntimeDatabaseConnectionHelperQuery = {
    databaseId?: string
}

export type RuntimeDatabaseConnectionHelper = {
    databaseId: string
    name: string
    engine: RuntimeDatabaseEngine
    credentialRef: string
    source: 'managed_database_binding'
    helper: {
        engine: RuntimeDatabaseEngine
        host: string
        port: number
        database: string
        username: string
        publicPort: number | null
        urlTemplate: string
        envSnippet: string
        commands: { id: string; label: string; command: string }[]
        note: string
    }
    generatedAt: string
}

export type RuntimeDatabaseRotateInput = {
    databaseId?: string
}

export type RuntimeDatabaseRotate = {
    databaseId: string
    engine: RuntimeDatabaseEngine
    rotated: true
    operationId: string | null
    operationStatus: string
    rotatedAt: string
}

export type RuntimeDatabaseBranchMode = 'live' | 'backup' | 'pitr'
export type RuntimeDatabaseBranchStatus =
    | 'creating'
    | 'restoring'
    | 'ready'
    | 'failed'
    | 'expiring'
    | 'expired'
    | 'deleting'
    | 'deleted'

export type RuntimeDatabaseBranch = {
    id: string
    sourceDatabaseId: string
    name: string
    databaseName: string
    engine: RuntimeDatabaseEngine
    mode: RuntimeDatabaseBranchMode
    status: RuntimeDatabaseBranchStatus
    usable: boolean
    expiresAt: string | null
    createdBy: string | null
    lastError: string | null
    metadata: Record<string, string | number | boolean | null> | null
    connection: {
        engine: RuntimeDatabaseEngine
        host: string
        port: number
        database: string
        username: string
        credentialRef: string
    } | null
    createdAt: string
    updatedAt: string
}

export type RuntimeDatabaseBranchesListQuery = {
    sourceDatabaseId?: string
    status?: RuntimeDatabaseBranchStatus
    limit?: number
}

export type RuntimeDatabaseBranchesList = {
    serviceId: string
    deploymentId: string
    sourceDatabaseId: string
    branches: RuntimeDatabaseBranch[]
    generatedAt: string
}

export type RuntimeDatabaseBranchCreateInput = {
    sourceDatabaseId?: string
    name: string
    mode?: RuntimeDatabaseBranchMode
    ttlSeconds?: number
    backupExecutionId?: string
    pitrTargetAt?: string
    cloneOfBranchId?: string
}

export type RuntimeDatabaseBranchDelete = {
    deleted: true
    branchId: string
    message: string
}

export type RuntimeDatabaseCredentialLeaseStatus =
    'active' | 'overlap' | 'used' | 'expired' | 'revoked' | 'failed'

export type RuntimeDatabaseCredentialLease = {
    id: string
    databaseId: string
    engine: RuntimeDatabaseEngine
    databaseName: string
    username: string
    role: string | null
    secretRef: string
    generation: number
    status: RuntimeDatabaseCredentialLeaseStatus
    issuedAt: string
    expiresAt: string
    overlapExpiresAt: string | null
    redeemedAt: string | null
    revokedAt: string | null
}

export type RuntimeDatabaseCredentialLeaseInput = {
    databaseId?: string
    ttlSeconds?: number
    overlapSeconds?: number
    role?: string
}

export type RuntimeDatabaseCredentialRedeemInput = {
    leaseId: string
}

export type RuntimeDatabaseCredentialRedeem = {
    leaseId: string
    databaseId: string
    engine: RuntimeDatabaseEngine
    host: string
    port: number
    databaseName: string
    username: string
    password: string
    url: string
    generation: number
    expiresAt: string
    status: 'active' | 'overlap'
}

export type RuntimeDatabaseCredentialRevokeInput = {
    leaseId: string
    reason?: string
}

export type RuntimeDatabaseCredentialRevoke = {
    leaseId: string
    revoked: true
    revokedAt: string
}

export type RuntimeDatabaseCredentialsListQuery = {
    limit?: number
    cursor?: string
    status?: RuntimeDatabaseCredentialLeaseStatus
}

export type RuntimeDatabaseCredentialsList = {
    leases: RuntimeDatabaseCredentialLease[]
    nextCursor: string | null
    generatedAt: string
}

export type RuntimeDatabaseConnectionDeliveryQuery = {
    databaseId?: string
}

export type RuntimeDatabaseConnectionDeliveryFile = {
    id: 'env' | 'dsn'
    path: string
    mode: '0400'
    previousPath: string
}

export type RuntimeDatabaseConnectionDelivery = {
    databaseId: string
    engine: RuntimeDatabaseEngine
    credentialRef: string
    source: 'managed_database_binding'
    files: RuntimeDatabaseConnectionDeliveryFile[]
    env: Record<string, string>
    mount: {
        source: string
        target: string
        readOnly: true
    }
    leaseRequired: true
    generatedAt: string
}

export type RuntimeSecretKind =
    | 'environment_variable'
    | 'secret_reference'
    | 'external_provider'
    | 'platform_secret'
    | 'app_owned'

export type RuntimeSecretRefusal = {
    code: string
    reason: string
    dependency: string | null
    manualPath: string | null
}

export type RuntimeSecretMetadata = {
    ref: string
    kind: RuntimeSecretKind
    key: string
    name: string | null
    scope: 'service' | 'environment' | 'project_secret'
    isSecret: boolean
    secretVersion: number | null
    rotatedAt: string | null
    updatedAt: string
    readable: boolean
    rotatable: boolean
    refusal: RuntimeSecretRefusal | null
}

export type RuntimeSecretsListQuery = {
    includeValues?: boolean
}

export type RuntimeSecretsList = {
    serviceId: string
    deploymentId: string
    environment: string
    secrets: RuntimeSecretMetadata[]
    generatedAt: string
}

export type RuntimeSecretReadInput = {
    ref?: string
    refs?: string[]
}

export type RuntimeSecretLease = {
    id: string
    action: 'read' | 'rotate'
    status: 'active' | 'used' | 'expired' | 'revoked' | 'failed'
    issuedAt: string
    expiresAt: string
    revokedAt: string | null
    usedAt: string | null
}

export type RuntimeSecretRead = {
    ref: string
    kind: RuntimeSecretKind
    value: string
    lease: RuntimeSecretLease
    revealedAt: string
}

export type RuntimeSecretRotateInput = {
    ref: string
}

export type RuntimeSecretRotate = {
    ref: string
    kind: RuntimeSecretKind
    rotated: true
    secretVersion: number
    rotatedAt: string
    lease: RuntimeSecretLease
    revokedLeaseIds: string[]
}

export type RuntimeSecretWriteInput = {
    name: string
    value: string
    expectedVersion?: number
    stepUpProof?: string
}

export type RuntimeSecretWrite = {
    ref: string
    name: string
    version: number
    sizeBytes: number
    status: 'active'
    createdAt: string
    rotatedAt: string | null
}

export type RuntimeSecretBindInput = {
    name: string
    bindingName?: string
    expiresSeconds?: number
    stepUpProof?: string
}

export type RuntimeSecretBinding = {
    bindingId: string
    ref: string
    name: string
    bindingName: string
    secretVersion: number
    status: 'active' | 'revoked' | 'expired'
    expiresAt: string | null
    lease: RuntimeSecretLease
}

export type RuntimeSecretBind = {
    binding: RuntimeSecretBinding
}

export type RuntimeSecretRevokeInput = {
    name: string
    bindingId?: string
    reason?: string
}

export type RuntimeSecretRevoke = {
    revoked: true
    ref: string
    revokedBindingIds: string[]
    revokedLeaseIds: string[]
}

export type RuntimeStepUpAction =
    'secret.resolve' | 'secret.bind' | 'secret.reveal' | 'secret.write'

export type RuntimeStepUpIssueInput = {
    action: RuntimeStepUpAction
    resourceRef: string
}

export type RuntimeStepUpProof = {
    proof: string
    proofId: string
    nonce: string
    action: RuntimeStepUpAction
    resourceRef: string
    issuedAt: string
    expiresAt: string
}

export type RuntimePlatformSecretBindingVersionMode = 'pinned' | 'latest'

export type RuntimePlatformSecretBindingStatus =
    'active' | 'revoked' | 'expired'

export type RuntimePlatformSecretBinding = {
    id: string
    organizationId: string
    projectId: string | null
    environmentId: string | null
    environment: string | null
    serviceId: string
    deploymentId: string | null
    workloadId: string | null
    grantId: string | null
    platformSecretId: string
    platformSecretKey: string
    versionMode: RuntimePlatformSecretBindingVersionMode
    pinnedVersion: number | null
    status: RuntimePlatformSecretBindingStatus
    expiresAt: string | null
    rotatedAt: string | null
    revision: number
    createdBy: string | null
    createdAt: string
    updatedAt: string
}

export type RuntimePlatformSecretBindingsListQuery = {
    limit?: number
    cursor?: string
    status?: RuntimePlatformSecretBindingStatus
}

export type RuntimePlatformSecretBindingsList = {
    bindings: RuntimePlatformSecretBinding[]
    nextCursor: string | null
    generatedAt: string
}

export type RuntimeSecretBindingResolveInput = {
    bindingId?: string
    ref?: string
    stepUpProof: string
}

export type RuntimeSecretBindingResolve = {
    bindingId: string
    ref: string
    secretKind: 'string' | 'secret' | 'file'
    value: string
    platformSecretId: string
    platformSecretKey: string
    version: number
    versionId: string
    lease: RuntimeSecretLease
    resolvedAt: string
}

export type RuntimeVolumeBackupProvider =
    'local' | 'docker' | 'kubernetes' | 'nomad' | 's3'

export type RuntimeVolumeBackupDestination = 'local' | 's3'

export type RuntimeVolumeBackupCompression = 'none' | 'gzip' | 'zstd'

export type RuntimeVolumeBackupStatus =
    'pending' | 'running' | 'ready' | 'failed'

export type RuntimeVolumeBackupRunKind =
    'backup' | 'restore' | 'delete' | 'drill'

export type RuntimeVolumeBackupRunStatus =
    'pending' | 'running' | 'succeeded' | 'failed' | 'refused'

export type RuntimeVolumeBackupManifest = Record<string, unknown>

export type RuntimeVolumeBackup = {
    id: string
    volumeName: string
    provider: RuntimeVolumeBackupProvider
    destination: RuntimeVolumeBackupDestination
    status: RuntimeVolumeBackupStatus
    sizeBytes: number
    checksum: string | null
    compression: RuntimeVolumeBackupCompression
    storageLocation: string
    credentialRef: string | null
    manifest: RuntimeVolumeBackupManifest
    error: string | null
    createdBy: string | null
    createdAt: string
    updatedAt: string
    deletedAt: string | null
}

export type RuntimeVolumeBackupRun = {
    id: string
    backupId: string | null
    kind: RuntimeVolumeBackupRunKind
    status: RuntimeVolumeBackupRunStatus
    error: string | null
    startedAt: string
    finishedAt: string | null
}

export type RuntimeVolumeBackupListQuery = {
    limit?: number
    cursor?: string
    volumeName?: string
}

export type RuntimeVolumeBackupList = {
    backups: RuntimeVolumeBackup[]
    nextCursor: string | null
    generatedAt: string
}

export type RuntimeVolumeBackupCreateInput = {
    volumeName: string
    destination?: RuntimeVolumeBackupDestination
    compression?: RuntimeVolumeBackupCompression
    provider?: RuntimeVolumeBackupProvider
}

export type RuntimeVolumeBackupCreate = {
    backup: RuntimeVolumeBackup
    run: RuntimeVolumeBackupRun
}

export type RuntimeVolumeBackupRestoreInput = {
    confirm: true
    targetVolumeName?: string
}

export type RuntimeVolumeBackupRestore = {
    backupId: string
    volumeName: string
    restoredAt: string
    source?: string
    run: RuntimeVolumeBackupRun
    message: string
}

export type RuntimeVolumeBackupDrill = {
    backupId: string
    status: 'succeeded' | 'failed'
    checksumVerified: boolean
    manifestValid: boolean
    restoredFileCount: number | null
    message: string
    run: RuntimeVolumeBackupRun
}

export type RuntimeVolumeBackupDelete = {
    deleted: true
    backupId: string
}

export type RuntimeVolumeSnapshotProvider = 'kubernetes' | 'nomad'

export type RuntimeVolumeSnapshotStatus =
    'pending' | 'running' | 'ready' | 'failed' | 'refused'

export type RuntimeVolumeSnapshotKind =
    'backup' | 'restore' | 'delete' | 'status'

export type RuntimeVolumeSnapshotRefusal = {
    code: string
    dependency: string | null
    manualPath: string | null
    message: string
}

export type RuntimeVolumeSnapshotOperation = {
    id: string
    serviceId: string
    deploymentId: string
    environment: string
    provider: RuntimeVolumeSnapshotProvider
    volumeName: string
    kind: RuntimeVolumeSnapshotKind
    status: RuntimeVolumeSnapshotStatus
    externalNamespace: string | null
    externalName: string | null
    externalUid: string | null
    snapshotClass: string | null
    artifactRef: string | null
    restoreTargetVolume: string | null
    sizeBytes: number
    checksum: string | null
    refusal: RuntimeVolumeSnapshotRefusal | null
    error: string | null
    createdAt: string
    startedAt: string
    finishedAt: string | null
    updatedAt: string
}

export type RuntimeVolumeSnapshotOperationEnvelope = {
    operation: RuntimeVolumeSnapshotOperation
}

export type RuntimeVolumeSnapshotsListQuery = {
    limit?: number
    cursor?: string
    volumeName?: string
    provider?: RuntimeVolumeSnapshotProvider
    status?: RuntimeVolumeSnapshotStatus
}

export type RuntimeVolumeSnapshotsList = {
    operations: RuntimeVolumeSnapshotOperation[]
    nextCursor: string | null
    generatedAt: string
}

export type RuntimeVolumeSnapshotBackupInput = {
    volumeName: string
    provider: RuntimeVolumeSnapshotProvider
    snapshotClass?: string
}

export type RuntimeVolumeSnapshotRestoreInput = {
    confirm: true
    targetVolumeName?: string
}

export type RuntimeVolumeSnapshotDelete = {
    deleted: true
    operation: RuntimeVolumeSnapshotOperation
}

export type RuntimeProcessStatus = 'starting' | 'running' | 'stopped' | 'failed'
export type RuntimeProcessLogLevel = 'debug' | 'info' | 'warn' | 'error'

export type RuntimeProcessHealthStatus = 'healthy' | 'unhealthy' | 'unknown'
export type RuntimeProcessHealthSource = 'engine' | 'none'

export type RuntimeProcessHealth = {
    status: RuntimeProcessHealthStatus
    source: RuntimeProcessHealthSource
    checkedAt: string | null
    reason: string | null
}

export type RuntimeProcess = {
    id: string
    serviceId: string
    deploymentId: string
    environment: string
    workloadId: string
    nodeId: string
    name: string
    image: string
    imageDigest: string
    command: string[]
    status: RuntimeProcessStatus
    containerId: string | null
    exitCode: number | null
    restartCount: number
    pidsLimit: number
    memoryBytes: number
    nanoCpus: number
    diskBytes: number
    logConfig: { driver: 'json-file'; maxSize: string; maxFile: number }
    ownershipLabels: Record<string, string>
    createdAt: string
    updatedAt: string
    expiresAt: string | null
    stoppedAt: string | null
    lastError: string | null
    health?: RuntimeProcessHealth
}

export type RuntimeProcessPolicy = {
    maxChildren: number
    createRateLimitPerMinute: number
    killSwitch: boolean
    execEnabled: boolean
    execRequiresApproval: boolean
    taskCommandAllowlist: string[] | null
    maxCpuNano: number
    maxMemoryBytes: number
    runAsUid: number
    runAsGid: number
    privileged: boolean
    capabilitiesDrop: string[]
    capabilitiesAdd: string[]
    readonlyRootfs: boolean
    noNewPrivileges: boolean
    seccompProfile: 'RuntimeDefault'
    revision: number
}

export type RuntimeProcessPolicyUpdateInput = {
    maxChildren?: number
    createRateLimitPerMinute?: number
    killSwitch?: boolean
    execEnabled?: boolean
    execRequiresApproval?: boolean
    taskCommandAllowlist?: string[] | null
    maxCpuNano?: number
    maxMemoryBytes?: number
    runAsUid?: number
    runAsGid?: number
    privileged?: boolean
    capabilitiesDrop?: string[]
    capabilitiesAdd?: string[]
    readonlyRootfs?: boolean
    noNewPrivileges?: boolean
    seccompProfile?: string
    revision?: number
}

export type RuntimeProcessSignalName =
    | 'SIGTERM'
    | 'SIGKILL'
    | 'SIGHUP'
    | 'SIGINT'
    | 'SIGUSR1'
    | 'SIGUSR2'
    | 'SIGSTOP'
    | 'SIGCONT'

export type RuntimeProcessSignal = {
    signal: RuntimeProcessSignalName
}

export type RuntimeProcessQuota = {
    maxChildren: number
    createRateLimitPerMinute: number
    killSwitch: boolean
    execEnabled: boolean
    execRequiresApproval: boolean
}

export type RuntimeProcessList = {
    serviceId: string
    deploymentId: string
    environment: string
    processes: RuntimeProcess[]
    quota: RuntimeProcessQuota
    generatedAt: string
}

export type RuntimeProcessCreateInput = {
    name?: string
    image: string
    command: string[]
    env?: Record<string, string>
    ttlSeconds?: number
}

export type RuntimeProcessExecInput = {
    processId: string
    command: string[]
    timeoutMs?: number
    maxOutputBytes?: number
}

export type RuntimeProcessExec = {
    execId: string
    processId: string
    exitCode: number
    output: string
    outputTruncated: boolean
    timedOut: boolean
    durationMs: number
    commandDigest: string
    auditId: string | null
    executedAt: string
}

export type RuntimeProcessLogsQuery = {
    after?: string
    tail?: number
    limit?: number
}

export type RuntimeProcessLogLine = {
    id: string
    processId: string
    at: string
    stream: 'stdout' | 'stderr'
    level: RuntimeProcessLogLevel
    message: string
}

export type RuntimeProcessTaskInput = {
    command: string[]
    timeoutMs?: number
    ttlSeconds?: number
    maxOutputBytes?: number
}

export type RuntimeProcessTaskStatus =
    'pending' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled'

export type RuntimeProcessTask = {
    taskId: string
    serviceId: string
    deploymentId: string
    environment: string
    image: string
    imageDigest: string
    commandDigest: string
    status: RuntimeProcessTaskStatus
    exitCode: number | null
    output: string
    outputTruncated: boolean
    timedOut: boolean
    timeoutMs: number
    ttlSeconds: number
    maxOutputBytes: number
    startedAt: string | null
    finishedAt: string | null
    createdAt: string
    expiresAt: string | null
    error: string | null
}

export type RuntimeJobStatus =
    'queued' | 'leased' | 'completed' | 'failed' | 'cancelled'

export type RuntimeJob = {
    id: string
    serviceId: string
    deploymentId: string
    environment: string
    workloadId: string
    name: string
    status: RuntimeJobStatus
    payload: Record<string, unknown>
    attempts: number
    maxAttempts: number
    timeoutMs: number
    ttlSeconds: number
    runAt: string
    expiresAt: string
    leaseOwner: string | null
    leaseExpiresAt: string | null
    result: unknown
    error: string | null
    completedAt: string | null
    cancelledAt: string | null
    createdAt: string
    updatedAt: string
}

export type RuntimeJobEnqueueInput = {
    name: string
    payload?: Record<string, unknown>
    maxAttempts?: number
    timeoutMs?: number
    ttlSeconds?: number
}

export type RuntimeJobsListQuery = {
    status?: RuntimeJobStatus
    limit?: number
    cursor?: string
}

export type RuntimeJobsList = {
    serviceId: string
    deploymentId: string
    environment: string
    jobs: RuntimeJob[]
    nextCursor: string | null
    truncated: boolean
    generatedAt: string
}

export type RuntimeJobAwaitInput = {
    timeoutMs?: number
}

export type RuntimeScheduleKind = 'cron' | 'interval'
export type RuntimeScheduleOverlap = 'skip' | 'allow' | 'replace'
export type RuntimeSchedulePlacement = 'docker' | 'kubernetes' | 'nomad'

export type RuntimeSchedule = {
    id: string
    serviceId: string
    deploymentId: string
    environment: string
    workloadId: string
    name: string
    description: string | null
    kind: RuntimeScheduleKind
    expression: string
    timezone: string | null
    overlap: RuntimeScheduleOverlap
    command: string[]
    placement: RuntimeSchedulePlacement
    enabled: boolean
    rowVersion: number
    pausedAt: string | null
    lastRunAt: string | null
    nextRunAt: string | null
    runCount: number
    createdAt: string
    updatedAt: string
}

export type RuntimeScheduleCreateInput = {
    name: string
    description?: string
    kind: RuntimeScheduleKind
    expression: string
    timezone?: string
    overlap?: RuntimeScheduleOverlap
    command?: string[]
    placement?: RuntimeSchedulePlacement
}

export type RuntimeScheduleUpdateInput = {
    name?: string
    description?: string | null
    kind?: RuntimeScheduleKind
    expression?: string
    timezone?: string | null
    overlap?: RuntimeScheduleOverlap
    command?: string[]
    placement?: RuntimeSchedulePlacement
    rowVersion?: number
}

export type RuntimeScheduleActionInput = {
    rowVersion?: number
}

export type RuntimeScheduleList = {
    serviceId: string
    deploymentId: string
    environment: string
    schedules: RuntimeSchedule[]
    generatedAt: string
}

export type RuntimeScheduleRun = {
    id: string
    scheduleId: string
    serviceId: string
    deploymentId: string
    environment: string
    trigger: 'manual' | 'schedule'
    actorType: 'workload' | 'scheduler'
    actorId: string | null
    status: 'enqueued' | 'succeeded' | 'failed' | 'skipped'
    jobId: string | null
    scheduledFor: string | null
    startedAt: string | null
    finishedAt: string | null
    error: string | null
    createdAt: string
    updatedAt: string
}

export type RuntimeScheduleRunsListQuery = {
    limit?: number
    cursor?: string
}

export type RuntimeScheduleRunsList = {
    scheduleId: string
    runs: RuntimeScheduleRun[]
    nextCursor: string | null
    truncated: boolean
    generatedAt: string
}

export type RuntimeEventCategory =
    'lifecycle' | 'child' | 'job' | 'schedule' | 'custom'

export type RuntimeEventPublishInput = {
    eventId: string
    type: string
    category?: 'lifecycle' | 'custom'
    payload?: Record<string, unknown>
    occurredAt?: string
}

export type RuntimeEventPublish = {
    eventId: string
    type: string
    category: 'lifecycle' | 'custom'
    accepted: true
    replayed: boolean
    publishedAt: string
}

export type RuntimeLifecycleEvent = {
    eventId: string
    sequence: string
    type: string
    category: RuntimeEventCategory
    source: 'publish' | 'process' | 'job' | 'schedule' | 'system'
    serviceId: string
    deploymentId: string
    environment: string
    payload: Record<string, unknown>
    publishedAt: string
}

export type RuntimeLifecycleStreamQuery = {
    after?: string
    tail?: number
    category?: RuntimeEventCategory
}

export type PeerAssertionScope = string

export type PeerAssertionMintInput = {
    audience: string
    targetServiceId: string
    scopes: PeerAssertionScope[]
    ttlSeconds?: number
}

export type PeerAssertionMintOutput = {
    assertion: string
    tokenType: 'Bearer'
    audience: string
    sourceServiceId: string
    targetServiceId: string
    expiresAt: string
    keyId: string
    keyGeneration: number
}

export type PeerAssertionVerifyInput = {
    assertion: string
    audience: string
}

export type PeerAssertionVerifyOutput = {
    verified: true
    audience: string
    sourceServiceId: string
    targetServiceId: string
    organizationId: string
    projectId: string
    environmentId: string
    environment: string
    deploymentId: string
    workloadId: string
    scopes: PeerAssertionScope[]
    keyId: string
    keyGeneration: number
    jti: string
    requestId: string
    traceparent: string | null
    issuedAt: string
    expiresAt: string
}

export type AccessLogWindow = '1h' | '6h' | '24h' | '7d'
export type AccessLogStatusClass = '1xx' | '2xx' | '3xx' | '4xx' | '5xx'

export type AccessLogSource = (typeof ACCESS_LOG_SOURCES)[number]
export type AccessLogSourceFilter = 'all' | AccessLogSource
export type AccessLogSourceStatus = (typeof ACCESS_LOG_SOURCE_STATUSES)[number]

export type AccessLogSourceInfo = {
    source: AccessLogSource
    available: boolean
    status: AccessLogSourceStatus
    eventCount?: number
    dependency?: string
    manualPath?: string
    reason?: string
}

export type AccessLogSourcesResponse = {
    sources: AccessLogSourceInfo[]
    generatedAt: string
}

export type AccessLogQuery = {
    window?: AccessLogWindow
    hostname?: string
    source?: AccessLogSourceFilter
    cursor?: string
    limit?: number
}

export type AccessLogEvent = {
    id: string
    occurredAt: string
    method: string
    hostname: string
    path: string
    status: number
    statusClass: AccessLogStatusClass
    durationMs: number | null
    bytes: number | null
}

export type AccessLogStatusCounts = {
    '1xx': number
    '2xx': number
    '3xx': number
    '4xx': number
    '5xx': number
}

export type AccessLogResponse = {
    serviceId: string
    window: AccessLogWindow
    from: string
    to: string
    generatedAt: string
    totalRequests: number
    sampleCount: number
    truncated: boolean
    nextCursor: string | null
    statusClasses: AccessLogStatusCounts
    hostnames: { hostname: string; requests: number }[]
    paths: { path: string; requests: number }[]
    latency: {
        count: number
        avgMs: number | null
        p50Ms: number | null
        p95Ms: number | null
        maxMs: number | null
        buckets: { label: string; count: number }[]
    }
    events: AccessLogEvent[]
    sources?: AccessLogSourceInfo[]
}

export type RuntimeGatewayPrincipalKind = 'workload' | 'app_instance'

export type RuntimeGatewayTokenExchangeInput = {
    audience?: string
    scopes?: RuntimeScope[]
    ttlSeconds?: number
    nonce?: string
}

export type RuntimeGatewayTokenExchange = {
    sessionId: string
    token: string
    tokenType: 'Bearer'
    principalKind: RuntimeGatewayPrincipalKind
    workloadId: string | null
    serviceId: string | null
    deploymentId: string | null
    appInstanceId: string | null
    appInstanceLabel: string | null
    organizationId: string | null
    nodeId: string
    audience: string
    scopes: RuntimeScope[]
    issuedAt: string
    expiresAt: string
    jti: string
}

export type RuntimeGatewaySession = Omit<
    RuntimeGatewayTokenExchange,
    'token' | 'tokenType'
> & {
    revokedAt: string | null
}

export type RuntimeGatewayRevokeInput = {
    sessionId?: string
    jti?: string
    all?: boolean
}

export type RuntimeGatewayRevoke = {
    revoked: number
    revokedAt: string
    sessionIds: string[]
}

export type RuntimeAppUrlTls = {
    enabled: boolean
    status: 'valid' | 'expiring' | 'expired' | 'missing' | 'pending' | 'unknown'
    provider: string | null
    issuer: string | null
    sans: string[]
    notBefore: string | null
    notAfter: string | null
    lastCheckedAt: string | null
    source: 'assignment' | 'domain_probe' | 'route' | 'none' | 'unknown'
    reason: string | null
}

export type RuntimeAppUrl = {
    id: string
    scheme: 'https' | 'http'
    host: string
    path: string
    url: string
    targetPort: number | null
    visibility: 'public' | 'private' | 'unknown'
    lane: string | null
    source: 'ingress_route' | 'service_domain_mapping' | 'external_url'
    status: 'active' | 'pending' | 'disabled' | 'unknown'
    verification: {
        status: 'verified' | 'pending' | 'unverified' | 'unknown'
        method: string | null
        checkedAt: string | null
        verifiedAt: string | null
        reason: string | null
    }
    ownership: {
        routeId: string | null
        projectDomainId: string | null
        mappingId: string | null
        hostnameRequestId: string | null
    }
    tls: RuntimeAppUrlTls
}

export type RuntimeAppUrlSource = {
    source: 'ingress' | 'domains' | 'tls' | 'bindings'
    status: 'available' | 'empty' | 'unavailable'
    dependency: string | null
    manualPath: string | null
    reason: string | null
}

export type RuntimeAppUrls = {
    serviceId: string
    deploymentId: string
    environment: string
    organizationId: string
    urls: RuntimeAppUrl[]
    sources: RuntimeAppUrlSource[]
    generatedAt: string
}

export type RuntimeAppHostnameRequestStatus =
    | 'pending_verification'
    | 'verified'
    | 'verified_unrouted'
    | 'failed'
    | 'refused'
    | 'removed'

export type RuntimeAppHostnameRefusal = {
    code: string
    dependency: string
    manualPath: string
    message: string
}

export type RuntimeAppHostnameRequest = {
    id: string
    host: string
    pathPrefix: string
    scheme: 'https' | 'http'
    status: RuntimeAppHostnameRequestStatus
    verification: {
        method: 'txt_record'
        recordName: string
        recordValue: string | null
        verifiedAt: string | null
        lastCheckedAt: string | null
    }
    routing: {
        status: 'unrouted' | 'routing_refused' | 'routed' | 'removed'
        provider: string | null
        ref: string | null
        refusal: RuntimeAppHostnameRefusal | null
    }
    createdAt: string
    updatedAt: string
}

export type RuntimeAppHostnameAddInput = {
    host: string
    pathPrefix?: string
    scheme?: 'https' | 'http'
}

export type RuntimeAppHostnameAdd = {
    request: RuntimeAppHostnameRequest
    recordName: string
    recordValue: string
    instructions: string
    routingDependency: string
    routingManualPath: string
}

export type RuntimeAppHostnameVerify = {
    request: RuntimeAppHostnameRequest
    verification: {
        ok: boolean
        reason: string | null
        checkedAt: string
        recordName: string
        recordValue: string | null
    }
}

export type RuntimeAppHostnameRemove = {
    removed: true
}

export type RuntimeAppPortPublicationStatus =
    'allocated' | 'exposed' | 'refused' | 'released' | 'expired'

export type RuntimeAppPortPublication = {
    id: string
    leaseId: string
    targetPort: number
    publicPort: number
    publicHost: string
    protocol: 'tcp' | 'udp'
    publicUrl: string | null
    status: RuntimeAppPortPublicationStatus
    processId: string | null
    sidecarId: string | null
    ingress: {
        provider: string | null
        routeId: string | null
        routeName: string | null
    }
    refusal: RuntimeAppHostnameRefusal | null
    expiresAt: string | null
    releasedAt: string | null
    createdAt: string
    updatedAt: string
}

export type RuntimeAppPortsList = {
    serviceId: string
    deploymentId: string
    environment: string
    publications: RuntimeAppPortPublication[]
    quota: {
        maxActive: number
        active: number
    }
    generatedAt: string
}

export type RuntimeAppPortAllocateInput = {
    targetPort: number
    protocol?: 'tcp' | 'udp'
    processId?: string
    sidecarId?: string
    publicHost?: string
    ttlSeconds?: number
}

export type RuntimeAppPortExposeInput = {
    publicHost?: string
}

export type RuntimeWebhookRefusal = {
    code: string
    dependency: string
    manualPath: string
    message: string
}

export type RuntimeWebhookEndpoint = {
    id: string
    name: string
    enabled: boolean
    eventFilters: string[]
    maxBodyBytes: number
    rateLimitPerMinute: number
    forwardTimeoutMs: number
    publicPath: string | null
    publicBaseUrlConfigured: boolean
    signingSecretRotatedAt: string | null
    createdAt: string
    updatedAt: string
}

export type RuntimeWebhookEndpointCreateInput = {
    name: string
    enabled?: boolean
    eventFilters?: string[]
    maxBodyBytes?: number
    rateLimitPerMinute?: number
    forwardTimeoutMs?: number
}

export type RuntimeWebhookEndpointCreate = {
    endpoint: RuntimeWebhookEndpoint
    publicToken: string
    publicPath: string
    signingSecret: string
    webhookSecretHeader: string
    signatureHeader: string
}

export type RuntimeWebhookEndpointRotateSecretInput = {
    rotateToken?: boolean
}

export type RuntimeWebhookEndpointRotateSecret = {
    endpoint: RuntimeWebhookEndpoint
    signingSecret: string
    publicToken: string | null
    publicPath: string | null
}

export type RuntimeWebhookEndpointDelete = {
    deleted: true
}

export type RuntimeWebhookEndpointsList = {
    serviceId: string
    deploymentId: string
    environment: string
    endpoints: RuntimeWebhookEndpoint[]
    generatedAt: string
}

export type RuntimeWebhookInboundDeliveryStatus =
    | 'received'
    | 'forwarded'
    | 'failed'
    | 'refused'
    | 'rejected'
    | 'rate_limited'
    | 'ignored'

export type RuntimeWebhookInboundDelivery = {
    id: string
    endpointId: string
    eventType: string | null
    idempotencyKey: string | null
    status: RuntimeWebhookInboundDeliveryStatus
    signatureVerified: boolean
    bodySha256: string
    bodySizeBytes: number
    httpStatus: number | null
    forwardStatusCode: number | null
    attempts: number
    durationMs: number | null
    lastError: string | null
    refusal: RuntimeWebhookRefusal | null
    receivedAt: string
    completedAt: string | null
}

export type RuntimeWebhookInboundDeliveriesQuery = {
    endpointId?: string
    status?: RuntimeWebhookInboundDeliveryStatus
    limit?: number
    cursor?: string
}

export type RuntimeWebhookInboundDeliveries = {
    deliveries: RuntimeWebhookInboundDelivery[]
    nextCursor: string | null
    generatedAt: string
}

export type RuntimeWebhookSubscription = {
    id: string
    name: string
    url: string
    enabled: boolean
    eventFilters: string[]
    timeoutMs: number
    maxAttempts: number
    backoffBaseMs: number
    backoffMaxMs: number
    secretRotatedAt: string | null
    createdAt: string
    updatedAt: string
}

export type RuntimeWebhookSubscriptionCreateInput = {
    name: string
    url: string
    eventFilters?: string[]
    enabled?: boolean
    timeoutMs?: number
    maxAttempts?: number
    backoffBaseMs?: number
    backoffMaxMs?: number
    secret?: string
}

export type RuntimeWebhookSubscriptionCreate = {
    subscription: RuntimeWebhookSubscription
    signingSecret: string
    signatureHeader: string
}

export type RuntimeWebhookSubscriptionDelete = {
    deleted: true
}

export type RuntimeWebhookSubscriptionsList = {
    serviceId: string
    deploymentId: string
    environment: string
    subscriptions: RuntimeWebhookSubscription[]
    generatedAt: string
}

export type RuntimeWebhookOutboundDeliveryStatus =
    | 'pending'
    | 'delivering'
    | 'retrying'
    | 'delivered'
    | 'failed'
    | 'dead_letter'
    | 'refused'

export type RuntimeWebhookOutboundDelivery = {
    id: string
    subscriptionId: string
    eventId: string
    eventType: string
    payload: Record<string, unknown>
    status: RuntimeWebhookOutboundDeliveryStatus
    attempts: number
    maxAttempts: number
    nextAttemptAt: string | null
    lastStatusCode: number | null
    lastError: string | null
    refusal: RuntimeWebhookRefusal | null
    deliveredAt: string | null
    completedAt: string | null
    createdAt: string
    updatedAt: string
}

export type RuntimeWebhookOutboundDeliveriesQuery = {
    subscriptionId?: string
    status?: RuntimeWebhookOutboundDeliveryStatus
    limit?: number
    cursor?: string
}

export type RuntimeWebhookOutboundDeliveries = {
    deliveries: RuntimeWebhookOutboundDelivery[]
    nextCursor: string | null
    generatedAt: string
}

export type RuntimeCdnPurgeKind = 'all' | 'urls' | 'tags' | 'prefix'

export type RuntimeCdnPurgeStatus =
    'pending' | 'succeeded' | 'partial' | 'failed' | 'refused'

export type RuntimeCdnPurgeTargets = {
    urls?: string[]
    tags?: string[]
    prefixes?: string[]
}

export type RuntimeCdnPurgeHostResult = {
    host: string
    configId: string | null
    provider: string | null
    status: 'purged' | 'failed' | 'refused'
    reasonCode: string | null
    detail: Record<string, unknown>
}

export type RuntimeCdnPurgeRefusal = {
    code: string
    dependency: string
    manualPath: string
    message: string
}

export type RuntimeCdnPurgeRequest = {
    id: string
    kind: RuntimeCdnPurgeKind
    targets: RuntimeCdnPurgeTargets
    hosts: string[]
    configIds: string[]
    status: RuntimeCdnPurgeStatus
    hostResults: RuntimeCdnPurgeHostResult[]
    refusal: RuntimeCdnPurgeRefusal | null
    idempotencyKey: string | null
    requestFingerprint: string
    createdAt: string
    updatedAt: string
    completedAt: string | null
}

export type RuntimeCdnPurgeCreateInput = {
    kind: RuntimeCdnPurgeKind
    urls?: string[]
    tags?: string[]
    prefixes?: string[]
    dryRun?: boolean
}

export type RuntimeCdnPurgePlan = {
    hosts: string[]
    configs: {
        configId: string
        host: string
        provider: string
    }[]
    providerConfigured: boolean
    refusal: RuntimeCdnPurgeRefusal | null
}

export type RuntimeCdnPurgeCreate = {
    request: RuntimeCdnPurgeRequest | null
    dryRun: boolean
    plan: RuntimeCdnPurgePlan
}

export type RuntimeCdnPurgeListQuery = {
    status?: RuntimeCdnPurgeStatus
    limit?: number
    cursor?: string
}

export type RuntimeCdnPurgeList = {
    purges: RuntimeCdnPurgeRequest[]
    nextCursor: string | null
    generatedAt: string
}

export type RuntimeSidecarStatus =
    'starting' | 'running' | 'stopped' | 'failed' | 'removed'

export type RuntimeSidecarRestartPolicy = 'no' | 'on_failure' | 'always'

export type RuntimeSidecarEnvRef = {
    name: string
    secretRef: string
}

export type RuntimeSidecarPort = {
    port: number
    protocol: 'tcp' | 'udp'
}

export type RuntimeSidecarVolume = {
    name: string
    mountPath: string
    sizeBytes?: number
}

export type RuntimeSidecarResources = {
    pidsLimit?: number
    memoryBytes?: number
    nanoCpus?: number
    diskBytes?: number
}

export type RuntimeSidecarHardening = {
    runAsUid?: number
    runAsGid?: number
    privileged?: boolean
    capabilitiesDrop?: string[]
    capabilitiesAdd?: string[]
    readonlyRootfs?: boolean
    noNewPrivileges?: boolean
    seccompProfile?: string
}

export type RuntimeSidecarReadiness = {
    httpGet?: {
        path: string
        port: number
    }
    tcpSocket?: {
        port: number
    }
    initialDelaySeconds?: number
    timeoutSeconds?: number
    failureThreshold?: number
}

export type RuntimeSidecarSpec = {
    env?: Record<string, string>
    envRefs?: RuntimeSidecarEnvRef[]
    ports?: RuntimeSidecarPort[]
    volumes?: RuntimeSidecarVolume[]
    resources?: RuntimeSidecarResources
    hardening?: RuntimeSidecarHardening
    readiness?: RuntimeSidecarReadiness
    restartPolicy: RuntimeSidecarRestartPolicy
    ttlSeconds: number
}

export type RuntimeSidecarHealth = {
    status: 'healthy' | 'unhealthy' | 'unknown'
    source: 'engine' | 'none'
    reason: string | null
}

export type RuntimeSidecar = {
    id: string
    serviceId: string
    deploymentId: string
    environment: string
    workloadId: string
    nodeId: string
    parentProcessId: string | null
    name: string
    image: string
    imageDigest: string
    command: string[]
    status: RuntimeSidecarStatus
    containerId: string | null
    exitCode: number | null
    restartCount: number
    pidsLimit: number
    memoryBytes: number
    nanoCpus: number
    diskBytes: number
    spec: RuntimeSidecarSpec
    ownershipLabels: Record<string, string>
    expiresAt: string | null
    stoppedAt: string | null
    removedAt: string | null
    lastError: string | null
    health?: RuntimeSidecarHealth
    createdAt: string
    updatedAt: string
}

export type RuntimeSidecarCreateInput = {
    name?: string
    parentProcessId?: string
    image: string
    command: string[]
    env?: Record<string, string>
    envRefs?: RuntimeSidecarEnvRef[]
    ports?: RuntimeSidecarPort[]
    volumes?: RuntimeSidecarVolume[]
    resources?: RuntimeSidecarResources
    hardening?: RuntimeSidecarHardening
    readiness?: RuntimeSidecarReadiness
    restartPolicy?: RuntimeSidecarRestartPolicy
    ttlSeconds?: number
}

export type RuntimeSidecarQuota = {
    maxSidecars: number
    active: number
}

export type RuntimeSidecarsList = {
    serviceId: string
    deploymentId: string
    environment: string
    sidecars: RuntimeSidecar[]
    quota: RuntimeSidecarQuota
    generatedAt: string
}

export type RuntimeSidecarLogsQuery = {
    after?: string
    tail?: number
    limit?: number
}

export type RuntimeSidecarLogLine = {
    id: string
    sidecarId: string
    at: string
    stream: 'stdout' | 'stderr'
    level: 'debug' | 'info' | 'warn' | 'error'
    message: string
}

export type RuntimeSidecarLogs = {
    sidecarId: string
    lines: RuntimeSidecarLogLine[]
    generatedAt: string
}

export type RuntimeSidecarRemove = {
    removed: true
}

export type RuntimeClientCallOptions = {
    readonly signal?: AbortSignal
    readonly context?: unknown
}

/**
 * The typed shape of the composed runtime contract client (the raw oRPC
 * client before the ergonomic `RuntimeClient` wrappers). Declared locally for
 * the same reason as every type above: no emitted declaration may import the
 * private contracts package.
 */
export type RuntimeContractClient = {
    meta: {
        info(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeInfo>
        whoami(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeWhoami>
        deployment(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeDeployment>
    }
    discovery: {
        resolve(
            input: { readonly params: { readonly name: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeService>
        list(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<{ services: RuntimeService[] }>
        wait(
            input: {
                readonly params: { readonly name: string }
                readonly query?: RuntimeDiscoveryWaitQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeService>
    }
    config: {
        get(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeConfigSnapshot>
        watch(
            input: { readonly query?: RuntimeConfigWatchQuery },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
        history(
            input: { readonly query?: RuntimeConfigHistoryQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeConfigHistoryPage>
        watchPoll(
            input: { readonly query?: RuntimeConfigWatchPollQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeConfigWatchPollResponse>
    }
    flags: {
        snapshot(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeFlagSnapshot>
        evaluate(
            input: RuntimeFlagEvaluateInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeFlagEvaluation>
        watch(
            input: { readonly query?: RuntimeFlagWatchQuery },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
        history(
            input: { readonly query?: RuntimeFlagHistoryQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeFlagHistoryPage>
        watchPoll(
            input: { readonly query?: RuntimeFlagWatchPollQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeFlagWatchPollResponse>
        evaluateBatch(
            input: RuntimeFlagEvaluateBatchInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeFlagEvaluateBatchOutput>
    }
    logs: {
        query(
            input: { readonly query: RuntimeLogsQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeLogsPage>
        stream(
            input: {
                readonly query?: {
                    readonly level?: RuntimeLogLevel
                    readonly stream?: RuntimeLogStream
                    readonly after?: string
                    readonly tail?: number
                    readonly follow?: boolean
                }
            },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
        emit(
            input: RuntimeLogEmitInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeLogEmitResult>
        history(
            input: { readonly query: RuntimeLogHistoryQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeLogHistoryPage>
        historyStream(
            input: {
                readonly query?: RuntimeLogHistoryStreamQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
        tail(
            input: { readonly query?: RuntimeLogTailQuery },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
    }
    metrics: {
        catalog(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeMetricsCatalog>
        series(
            input: { readonly query: RuntimeMetricsSeriesQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeMetricsSeries>
        scrape(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeMetricsScrape>
        emit(
            input: RuntimeMetricEmitInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeMetricEmitResult>
        stream(
            input: { readonly query?: RuntimeMetricStreamQuery },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
        scrapeConfig: {
            get(
                input: Record<string, never>,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeMetricScrapeConfig>
            set(
                input: RuntimeMetricScrapeConfigSetInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeMetricScrapeConfig>
            delete(
                input: Record<string, never>,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeMetricScrapeConfigDeleteResult>
        }
    }
    metricsCollectors: {
        list(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeMetricCollectors>
        run(
            input: {
                readonly params: { readonly collectorId: string }
                readonly body?: RuntimeMetricCollectorRunInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeMetricCollectorRunResult>
    }
    usage: {
        get(
            input: { readonly query: RuntimeUsageQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeUsage>
    }
    health: {
        get(
            input: { readonly query: RuntimeHealthHistoryQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeHealthHistoryPage>
        report(
            input: RuntimeHealthReportInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeHealthReport>
    }
    storage: {
        volumes(
            input: { readonly query?: RuntimeStorageVolumesInput },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeStorageVolumes>
        presignGet(
            input: RuntimeStoragePresignInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeStoragePresign>
        presignPut(
            input: RuntimeStoragePresignInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeStoragePresign>
        credentialRedeem(
            input: RuntimeStorageCredentialRedeemInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeStorageCredentialRedeem>
        freeSpace(
            input: { readonly query?: RuntimeStorageFreeSpaceQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeStorageVolumeStats>
    }
    databases: {
        list(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeDatabasesList>
        connectionHelper(
            input: {
                readonly query: RuntimeDatabaseConnectionHelperQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeDatabaseConnectionHelper>
        rotateCredentials(
            input: RuntimeDatabaseRotateInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeDatabaseRotate>
        credentials: {
            list(
                input: {
                    readonly query?: RuntimeDatabaseCredentialsListQuery
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeDatabaseCredentialsList>
            lease(
                input: RuntimeDatabaseCredentialLeaseInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeDatabaseCredentialLease>
            redeem(
                input: RuntimeDatabaseCredentialRedeemInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeDatabaseCredentialRedeem>
            revoke(
                input: RuntimeDatabaseCredentialRevokeInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeDatabaseCredentialRevoke>
        }
        connectionDelivery(
            input: {
                readonly query?: RuntimeDatabaseConnectionDeliveryQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeDatabaseConnectionDelivery>
        branches: {
            list(
                input: { readonly query: RuntimeDatabaseBranchesListQuery },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeDatabaseBranchesList>
            create(
                input: RuntimeDatabaseBranchCreateInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeDatabaseBranch>
            delete(
                input: { readonly params: { readonly branchId: string } },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeDatabaseBranchDelete>
        }
    }
    secrets: {
        list(
            input: { readonly query: RuntimeSecretsListQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSecretsList>
        read(
            input: RuntimeSecretReadInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSecretRead>
        rotate(
            input: RuntimeSecretRotateInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSecretRotate>
        write(
            input: RuntimeSecretWriteInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSecretWrite>
        bind(
            input: RuntimeSecretBindInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSecretBind>
        revoke(
            input: RuntimeSecretRevokeInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSecretRevoke>
    }
    volumeBackups: {
        list(
            input: { readonly query?: RuntimeVolumeBackupListQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeBackupList>
        get(
            input: { readonly params: { readonly backupId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeBackup>
        create(
            input: RuntimeVolumeBackupCreateInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeBackupCreate>
        restore(
            input: {
                readonly params: { readonly backupId: string }
                readonly body: RuntimeVolumeBackupRestoreInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeBackupRestore>
        drill(
            input: { readonly params: { readonly backupId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeBackupDrill>
        delete(
            input: { readonly params: { readonly backupId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeBackupDelete>
    }
    secretBindings: {
        bindings: {
            list(
                input: {
                    readonly query?: RuntimePlatformSecretBindingsListQuery
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimePlatformSecretBindingsList>
            resolve(
                input: RuntimeSecretBindingResolveInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeSecretBindingResolve>
        }
        stepUp: {
            issue(
                input: RuntimeStepUpIssueInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeStepUpProof>
        }
    }
    volumeSnapshots: {
        list(
            input: { readonly query?: RuntimeVolumeSnapshotsListQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeSnapshotsList>
        backup(
            input: RuntimeVolumeSnapshotBackupInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeSnapshotOperationEnvelope>
        restore(
            input: {
                readonly params: { readonly operationId: string }
                readonly body: RuntimeVolumeSnapshotRestoreInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeSnapshotOperationEnvelope>
        delete(
            input: { readonly params: { readonly operationId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeVolumeSnapshotDelete>
    }
    processes: {
        list(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcessList>
        get(
            input: { readonly params: { readonly processId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcess>
        create(
            input: RuntimeProcessCreateInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcess>
        stop(
            input: { readonly params: { readonly processId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcess>
        restart(
            input: { readonly params: { readonly processId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcess>
        policy: {
            get(
                input: Record<string, never>,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeProcessPolicy>
            update(
                input: RuntimeProcessPolicyUpdateInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeProcessPolicy>
        }
        start(
            input: { readonly params: { readonly processId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcess>
        signal(
            input: {
                readonly params: { readonly processId: string }
                readonly body: RuntimeProcessSignal
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcess>
        logs(
            input: {
                readonly params: { readonly processId: string }
                readonly query?: RuntimeProcessLogsQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
        exec(
            input: RuntimeProcessExecInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeProcessExec>
        tasks: {
            run(
                input: RuntimeProcessTaskInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeProcessTask>
            get(
                input: { readonly params: { readonly taskId: string } },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeProcessTask>
        }
    }
    jobs: {
        list(
            input: { readonly query?: RuntimeJobsListQuery },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeJobsList>
        get(
            input: { readonly params: { readonly jobId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeJob>
        create(
            input: RuntimeJobEnqueueInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeJob>
        await(
            input: {
                readonly params: { readonly jobId: string }
                readonly body?: RuntimeJobAwaitInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeJob>
        cancel(
            input: { readonly params: { readonly jobId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeJob>
    }
    schedules: {
        list(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeScheduleList>
        get(
            input: { readonly params: { readonly scheduleId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSchedule>
        create(
            input: RuntimeScheduleCreateInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSchedule>
        update(
            input: {
                readonly params: { readonly scheduleId: string }
                readonly body: RuntimeScheduleUpdateInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSchedule>
        delete(
            input: { readonly params: { readonly scheduleId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSchedule>
        pause(
            input: {
                readonly params: { readonly scheduleId: string }
                readonly body?: RuntimeScheduleActionInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSchedule>
        resume(
            input: {
                readonly params: { readonly scheduleId: string }
                readonly body?: RuntimeScheduleActionInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSchedule>
        runNow(
            input: {
                readonly params: { readonly scheduleId: string }
                readonly body?: RuntimeScheduleActionInput
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeScheduleRun>
        runs(
            input: {
                readonly params: { readonly scheduleId: string }
                readonly query?: RuntimeScheduleRunsListQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeScheduleRunsList>
        getRun(
            input: {
                readonly params: {
                    readonly scheduleId: string
                    readonly runId: string
                }
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeScheduleRun>
    }
    events: {
        publish(
            input: RuntimeEventPublishInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeEventPublish>
        lifecycle(
            input: {
                readonly query?: RuntimeLifecycleStreamQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<unknown>
    }
    peer: {
        assertion(
            input: PeerAssertionMintInput,
            options?: RuntimeClientCallOptions
        ): Promise<PeerAssertionMintOutput>
        verify(
            input: PeerAssertionVerifyInput,
            options?: RuntimeClientCallOptions
        ): Promise<PeerAssertionVerifyOutput>
    }
    accessLog: {
        query(
            input: { readonly query: AccessLogQuery },
            options?: RuntimeClientCallOptions
        ): Promise<AccessLogResponse>
        sources(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<AccessLogSourcesResponse>
    }
    gateway: {
        tokenExchange(
            input: RuntimeGatewayTokenExchangeInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeGatewayTokenExchange>
        session(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeGatewaySession>
        revoke(
            input: RuntimeGatewayRevokeInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeGatewayRevoke>
    }
    network: {
        urls: {
            list(
                input: Record<string, never>,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppUrls>
        }
        hostnames: {
            add(
                input: RuntimeAppHostnameAddInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppHostnameAdd>
            verify(
                input: { readonly params: { readonly requestId: string } },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppHostnameVerify>
            remove(
                input: { readonly params: { readonly requestId: string } },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppHostnameRemove>
        }
        ports: {
            list(
                input: Record<string, never>,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppPortsList>
            allocate(
                input: RuntimeAppPortAllocateInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppPortPublication>
            expose(
                input: {
                    readonly params: { readonly publicationId: string }
                    readonly body?: RuntimeAppPortExposeInput
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppPortPublication>
            release(
                input: {
                    readonly params: { readonly publicationId: string }
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeAppPortPublication>
        }
    }
    webhooks: {
        inbound: {
            list(
                input: Record<string, never>,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookEndpointsList>
            create(
                input: RuntimeWebhookEndpointCreateInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookEndpointCreate>
            rotateSecret(
                input: {
                    readonly params: { readonly endpointId: string }
                    readonly body?: RuntimeWebhookEndpointRotateSecretInput
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookEndpointRotateSecret>
            delete(
                input: { readonly params: { readonly endpointId: string } },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookEndpointDelete>
            deliveries(
                input: {
                    readonly query?: RuntimeWebhookInboundDeliveriesQuery
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookInboundDeliveries>
        }
        outbound: {
            list(
                input: Record<string, never>,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookSubscriptionsList>
            create(
                input: RuntimeWebhookSubscriptionCreateInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookSubscriptionCreate>
            delete(
                input: {
                    readonly params: { readonly subscriptionId: string }
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookSubscriptionDelete>
            deliveries(
                input: {
                    readonly query?: RuntimeWebhookOutboundDeliveriesQuery
                },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeWebhookOutboundDeliveries>
        }
    }
    cdn: {
        purges: {
            create(
                input: RuntimeCdnPurgeCreateInput,
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeCdnPurgeCreate>
            list(
                input: { readonly query?: RuntimeCdnPurgeListQuery },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeCdnPurgeList>
            get(
                input: { readonly params: { readonly purgeId: string } },
                options?: RuntimeClientCallOptions
            ): Promise<RuntimeCdnPurgeRequest>
        }
    }
    sidecars: {
        list(
            input: Record<string, never>,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSidecarsList>
        create(
            input: RuntimeSidecarCreateInput,
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSidecar>
        get(
            input: { readonly params: { readonly sidecarId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSidecar>
        start(
            input: { readonly params: { readonly sidecarId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSidecar>
        stop(
            input: { readonly params: { readonly sidecarId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSidecar>
        logs(
            input: {
                readonly params: { readonly sidecarId: string }
                readonly query?: RuntimeSidecarLogsQuery
            },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSidecarLogs>
        remove(
            input: { readonly params: { readonly sidecarId: string } },
            options?: RuntimeClientCallOptions
        ): Promise<RuntimeSidecarRemove>
    }
}

/** @deprecated Internal alias kept for source compatibility with old imports. */
export type RuntimeAppClient = RuntimeContractClient
