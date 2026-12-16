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

export type RuntimeInfo = {
    protocolVersion: 1
    minProtocolVersion: 1
    maxProtocolVersion: 1
    features: RuntimeFeature[]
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

export type RuntimeUsageQuota = {
    source: 'runtime_defaults'
    requestWindowMs: number
    requestMax: number
    mutationWindowMs: number
    mutationMax: number
    maxConcurrency: number
    maxStreams: number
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

export type RuntimeSecretKind =
    | 'environment_variable'
    | 'secret_reference'
    | 'external_provider'
    | 'platform_secret'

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

export type RuntimeProcessStatus = 'starting' | 'running' | 'stopped' | 'failed'
export type RuntimeProcessLogLevel = 'debug' | 'info' | 'warn' | 'error'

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

export type AccessLogQuery = {
    window?: AccessLogWindow
    hostname?: string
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
    }
}

/** @deprecated Internal alias kept for source compatibility with old imports. */
export type RuntimeAppClient = RuntimeContractClient
