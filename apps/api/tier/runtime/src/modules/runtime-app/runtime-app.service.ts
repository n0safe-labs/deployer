import { Context, Effect } from 'effect'

import {
    RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS,
    domainAppContextSchema,
    domainAppPolicySchema,
    runtimeFlagEvaluateBatchOutputSchema,
    runtimeFlagKeySchema,
    type RuntimeConfigHistoryPage,
    type RuntimeConfigSnapshot,
    type RuntimeConfigWatchEvent,
    type RuntimeConfigWatchHistoryEvent,
    type RuntimeConfigWatchPollResponse,
    type RuntimeDeployment,
    type RuntimeFlagEvaluateBatchInput,
    type RuntimeFlagEvaluateBatchOutput,
    type RuntimeFlagEvaluation,
    type RuntimeFlagEvaluateInput,
    type RuntimeFlagHistoryPage,
    type RuntimeFlagSnapshot,
    type RuntimeFlagWatchEvent,
    type RuntimeFlagWatchHistoryEvent,
    type RuntimeFlagWatchPollResponse,
    type RuntimeLogHistoryCursor,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeLogRow } from '@deployer/schema/global/runtime/logs'

import {
    RuntimeAppNotFoundError,
    RuntimeAppInvalidSubjectError,
    buildConfigSnapshot,
    buildDeploymentMetadata,
    buildFlagsSnapshot,
    diffConfigKeys,
    diffFlagKeys,
    effectivePolicy,
    evaluateFlags,
    initialConfigChangedKeys,
    normalizeFlagSubject,
    runtimeInjectedEnv,
} from './runtime-app.model'
import {
    RuntimeAppCursorError,
    RuntimeAppInvalidArgumentError,
    RuntimeAppPayloadTooLargeError,
    RuntimeAppPreconditionError,
    RUNTIME_LOG_HISTORY_NIL_ID,
    aggregateUsageRows,
    decodeLogHistoryCursor,
    encodeLogHistoryCursor,
    normalizeMetricPoint,
    parseMetricLabels,
    prepareLogEmit,
    prepareUsageSamples,
    resolveLogHistoryFilters,
    resolveLogScrapeDescriptor,
    resolveMetricSeriesWindow,
    seriesCoverage,
    summarizeLogEmit,
    toHistoryLine,
    type RuntimeLogEmitInput,
    type RuntimeLogEmitResult,
    type RuntimeLogHistoryLine,
    type RuntimeLogHistoryPage,
    type RuntimeMetricCatalogRow,
    type RuntimeMetricKind,
    type RuntimeUsageBucket,
    type RuntimeUsageSampleInput,
} from './runtime-app.observability'
import {
    RuntimeAppRepository,
    type RuntimeAppRepositoryShape,
} from './runtime-app.repository'
import {
    resolveWatchWaitMs,
    watchScopeForConfig,
    watchScopeForFlags,
    type RuntimeAppWatchEnv,
    type RuntimeAppWatchScopeDescriptor,
} from './runtime-app.h05-watch.rules'
import type {
    RuntimeAppWatchCursorRecord,
    RuntimeAppWatchEventRecord,
    RuntimeAppWatchHead,
} from './runtime-app.h05-watch.repository'
import {
    WatchWaitHub,
    commitWatchSnapshot,
    issueWatchCursor,
    pollWatch,
    readWatchHistory,
    resolveWatchCursorRow,
    validateWatchCursorSequence,
} from './runtime-app.h05-watch.service'
import {
    resolveRuntimeLogRetention,
    runtimeLogRetentionCutoffFor,
    type StoredRuntimeLogPolicy,
} from '../observability/logs.parse'
import {
    RuntimeAppWatchCursorError,
    SnapshotWatchHub,
    type SnapshotWatchItem,
} from './runtime-app.watch'

export {
    RuntimeAppNotFoundError,
    RuntimeAppInvalidSubjectError,
} from './runtime-app.model'
export { RuntimeAppWatchCursorError } from './runtime-app.watch'
export {
    RuntimeAppCursorError,
    RuntimeAppInvalidArgumentError,
    RuntimeAppPayloadTooLargeError,
    RuntimeAppPreconditionError,
} from './runtime-app.observability'

/** Typed 503: the app store, listener or platform dependency could not be read. */
export class RuntimeAppUnavailableError extends Error {
    readonly reason: string

    constructor(reason = 'runtime_app_unavailable') {
        super('Runtime app service is unavailable')
        this.name = 'RuntimeAppUnavailableError'
        this.reason = reason
    }
}

export type RuntimeAppServiceError =
    | RuntimeAppNotFoundError
    | RuntimeAppInvalidSubjectError
    | RuntimeAppUnavailableError
    | RuntimeAppWatchCursorError
    | RuntimeAppInvalidArgumentError
    | RuntimeAppCursorError
    | RuntimeAppPreconditionError
    | RuntimeAppPayloadTooLargeError

export type DomainAppContext = ReturnType<typeof domainAppContextSchema.parse>
export type DomainAppPolicy = ReturnType<typeof domainAppPolicySchema.parse>

export type RuntimeAppConfigWatchItem =
    SnapshotWatchItem<RuntimeConfigWatchEvent>
export type RuntimeAppFlagsWatchItem = SnapshotWatchItem<RuntimeFlagWatchEvent>

export type RuntimeConfigHistoryInput = {
    readonly after?: string | undefined
    readonly limit?: number | undefined
}

export type RuntimeConfigWatchPollInput = {
    readonly after?: string | undefined
    readonly waitMs?: number | undefined
    readonly ifNoneMatch?: string | undefined
    readonly ifModifiedSince?: string | undefined
}

export type RuntimeFlagHistoryInput = {
    readonly after?: string | undefined
    readonly limit?: number | undefined
    readonly subjectId?: string | undefined
}

export type RuntimeFlagWatchPollInput = {
    readonly after?: string | undefined
    readonly waitMs?: number | undefined
    readonly subjectId?: string | undefined
    readonly ifNoneMatch?: string | undefined
    readonly ifModifiedSince?: string | undefined
}

export type RuntimeLogHistoryStreamItem = {
    readonly cursor: string
    readonly line: RuntimeLogHistoryLine
}

export type RuntimeLogHistoryQueryInput = {
    readonly cursor?: string | undefined
    readonly limit?: number | undefined
    readonly since?: Date | undefined
    readonly until?: Date | undefined
    readonly level?: 'debug' | 'info' | 'warn' | 'error' | undefined
    readonly stream?: 'stdout' | 'stderr' | undefined
    readonly text?: string | undefined
    readonly fields?: string | undefined
}

export type RuntimeLogHistoryStreamQueryInput = {
    readonly after?: string | undefined
    readonly tail?: number | undefined
    readonly level?: 'debug' | 'info' | 'warn' | 'error' | undefined
    readonly stream?: 'stdout' | 'stderr' | undefined
    readonly text?: string | undefined
    readonly fields?: string | undefined
}

export type RuntimeMetricCatalog = {
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly metrics: {
        readonly name: string
        readonly kind: RuntimeMetricKind
        readonly seriesCount: number
        readonly oldestAt: string | null
        readonly newestAt: string | null
    }[]
    readonly generatedAt: string
}

export type RuntimeMetricSeriesQueryInput = {
    readonly metric: string
    readonly range?: '1h' | '6h' | '24h' | '7d' | '30d' | undefined
    readonly stepSeconds?: number | undefined
    readonly from?: Date | undefined
    readonly to?: Date | undefined
    readonly labels?: string | undefined
}

export type RuntimeMetricsSeriesResult = {
    readonly metric: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly from: string
    readonly to: string
    readonly stepSeconds: number
    readonly aggregation: 'avg'
    readonly source: 'raw' | 'rollup' | 'none'
    readonly coverage: 'full' | 'partial' | 'none'
    readonly sampleCount: number
    readonly points: {
        readonly at: string
        readonly min: number
        readonly max: number
        readonly avg: number
        readonly sum: number
        readonly samples: number
    }[]
    readonly retentionFrom: string | null
    readonly generatedAt: string
}

export type RuntimeMetricsScrapeResult = {
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly configured: true
    readonly descriptor: {
        readonly enabled: boolean
        readonly path: string
        readonly port: number
        readonly scheme: 'http' | 'https'
        readonly intervalSeconds: number
        readonly labels: Record<string, string>
    }
    readonly source: 'service' | 'project' | 'none'
    readonly generatedAt: string
}

export type RuntimeUsageRecordInput = {
    readonly samples: readonly RuntimeUsageSampleInput[]
}

export type RuntimeUsageQueryInput = {
    readonly range?: '1h' | '24h' | '7d' | '30d' | undefined
}

export type RuntimeUsageRead = {
    readonly range: '1h' | '24h' | '7d' | '30d'
    readonly bucketSeconds: 60
    readonly series: RuntimeUsageBucket[]
    readonly totals: {
        readonly requests: number
        readonly mutations: number
        readonly streamOpens: number
        readonly rateLimitRefusals: number
        readonly bytesIn: number
        readonly bytesOut: number
        readonly sampleCount: number
    } | null
    readonly sampleCount: number
    readonly generatedAt: string
}

type RuntimeAppServiceRequirements = RuntimeAppRepository

export type RuntimeAppServiceShape = {
    readonly context: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<DomainAppContext, never>
    readonly deployment: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeDeployment,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly configSnapshot: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeConfigSnapshot,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly flagsSnapshot: (
        claims: WorkloadAssertionClaims,
        subjectId?: string | null
    ) => Effect.Effect<
        RuntimeFlagSnapshot,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly flagsEvaluate: (
        claims: WorkloadAssertionClaims,
        input: RuntimeFlagEvaluateInput,
        headerSubject?: string | null
    ) => Effect.Effect<
        RuntimeFlagEvaluation,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly flagsEvaluateBatch: (
        claims: WorkloadAssertionClaims,
        input: RuntimeFlagEvaluateBatchInput,
        headerSubject?: string | null
    ) => Effect.Effect<
        RuntimeFlagEvaluateBatchOutput,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly configHistory: (
        claims: WorkloadAssertionClaims,
        query?: RuntimeConfigHistoryInput
    ) => Effect.Effect<
        RuntimeConfigHistoryPage,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly configWatchPoll: (
        claims: WorkloadAssertionClaims,
        query?: RuntimeConfigWatchPollInput
    ) => Effect.Effect<
        RuntimeConfigWatchPollResponse,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly flagsHistory: (
        claims: WorkloadAssertionClaims,
        query?: RuntimeFlagHistoryInput
    ) => Effect.Effect<
        RuntimeFlagHistoryPage,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly flagsWatchPoll: (
        claims: WorkloadAssertionClaims,
        query?: RuntimeFlagWatchPollInput
    ) => Effect.Effect<
        RuntimeFlagWatchPollResponse,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly effectivePolicy: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        DomainAppPolicy,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly watchConfig: (
        claims: WorkloadAssertionClaims,
        after?: string | null
    ) => Effect.Effect<
        AsyncIterableIterator<RuntimeAppConfigWatchItem>,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly watchFlags: (
        claims: WorkloadAssertionClaims,
        after?: string | null,
        subjectId?: string | null
    ) => Effect.Effect<
        AsyncIterableIterator<RuntimeAppFlagsWatchItem>,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly logsEmit: (
        claims: WorkloadAssertionClaims,
        input: RuntimeLogEmitInput
    ) => Effect.Effect<
        RuntimeLogEmitResult,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly logsHistory: (
        claims: WorkloadAssertionClaims,
        query: RuntimeLogHistoryQueryInput
    ) => Effect.Effect<
        RuntimeLogHistoryPage,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly logsHistoryStream: (
        claims: WorkloadAssertionClaims,
        query: RuntimeLogHistoryStreamQueryInput
    ) => Effect.Effect<
        AsyncIterableIterator<RuntimeLogHistoryStreamItem>,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly metricsCatalog: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeMetricCatalog,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly metricsSeries: (
        claims: WorkloadAssertionClaims,
        query: RuntimeMetricSeriesQueryInput
    ) => Effect.Effect<
        RuntimeMetricsSeriesResult,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly metricsScrape: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeMetricsScrapeResult,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly usageRecord: (
        claims: WorkloadAssertionClaims,
        input: RuntimeUsageRecordInput
    ) => Effect.Effect<
        { readonly recorded: number },
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
    readonly usageGet: (
        claims: WorkloadAssertionClaims,
        query: RuntimeUsageQueryInput
    ) => Effect.Effect<
        RuntimeUsageRead,
        RuntimeAppServiceError,
        RuntimeAppServiceRequirements
    >
}

export type RuntimeAppServiceOptions = {
    readonly hub?: SnapshotWatchHub
    readonly waitHub?: WatchWaitHub
    readonly now?: () => Date
    readonly env?: RuntimeAppWatchEnv
}

function toServiceError(cause: unknown): RuntimeAppServiceError {
    if (cause instanceof RuntimeAppNotFoundError) return cause
    if (cause instanceof RuntimeAppInvalidSubjectError) return cause
    if (cause instanceof RuntimeAppWatchCursorError) return cause
    if (cause instanceof RuntimeAppUnavailableError) return cause
    if (cause instanceof RuntimeAppInvalidArgumentError) return cause
    if (cause instanceof RuntimeAppCursorError) return cause
    if (cause instanceof RuntimeAppPreconditionError) return cause
    if (cause instanceof RuntimeAppPayloadTooLargeError) return cause
    return new RuntimeAppUnavailableError('runtime_app_unavailable')
}

function attemptApp<T>(
    fn: (signal: AbortSignal) => Promise<T>
): Effect.Effect<T, RuntimeAppServiceError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn(signal)
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => toServiceError(cause),
    })
}

function attemptAppSync<T>(
    fn: () => T
): Effect.Effect<T, RuntimeAppServiceError> {
    return Effect.try({
        try: fn,
        catch: (cause) => toServiceError(cause),
    })
}

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppServiceError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppNotFoundError ||
            cause instanceof RuntimeAppInvalidArgumentError ||
            cause instanceof RuntimeAppCursorError ||
            cause instanceof RuntimeAppPreconditionError ||
            cause instanceof RuntimeAppUnavailableError
                ? cause
                : new RuntimeAppUnavailableError('runtime_store_unavailable'),
    })
}

function missingManifest(cause: unknown): boolean {
    return cause === null || typeof cause !== 'object' || Array.isArray(cause)
}

const RUNTIME_USAGE_RANGE_MS = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
} as const

function configWatchEventFromSnapshot(
    snapshot: RuntimeConfigSnapshot
): RuntimeConfigWatchEvent {
    return {
        revision: snapshot.revision,
        etag: snapshot.etag,
        updatedAt: snapshot.updatedAt,
        changedKeys: [],
        env: snapshot.env,
        settings: snapshot.settings,
        redactedKeys: snapshot.redactedKeys,
    }
}

function configWatchEventFromRecord(
    record: RuntimeAppWatchEventRecord
): RuntimeConfigWatchEvent {
    const payload = record.event as unknown as RuntimeConfigWatchEvent
    return {
        revision: payload.revision ?? record.revision,
        etag: payload.etag ?? record.etag,
        updatedAt: payload.updatedAt,
        changedKeys: record.changedKeys,
        env: payload.env ?? {},
        settings: payload.settings ?? {},
        redactedKeys: payload.redactedKeys ?? [],
    }
}

function configHistoryEventFromRecord(
    record: RuntimeAppWatchEventRecord,
    cursor: string
): RuntimeConfigWatchHistoryEvent {
    return {
        ...configWatchEventFromRecord(record),
        sequence: record.sequence,
        cursor,
        lastModified: record.lastModified.toISOString(),
    }
}

function flagsWatchEventFromSnapshot(
    snapshot: RuntimeFlagSnapshot
): RuntimeFlagWatchEvent {
    return {
        version: snapshot.version,
        etag: snapshot.etag,
        generatedAt: snapshot.generatedAt,
        subjectId: snapshot.subjectId,
        changedKeys: [],
        flags: snapshot.flags,
    }
}

function flagsWatchEventFromRecord(
    record: RuntimeAppWatchEventRecord
): RuntimeFlagWatchEvent {
    const payload = record.event as unknown as RuntimeFlagWatchEvent
    return {
        version: payload.version ?? record.revision,
        etag: payload.etag ?? record.etag,
        generatedAt: payload.generatedAt,
        subjectId: payload.subjectId ?? null,
        changedKeys: record.changedKeys,
        flags: payload.flags ?? [],
    }
}

function flagsHistoryEventFromRecord(
    record: RuntimeAppWatchEventRecord,
    cursor: string
): RuntimeFlagWatchHistoryEvent {
    return {
        ...flagsWatchEventFromRecord(record),
        sequence: record.sequence,
        cursor,
        lastModified: record.lastModified.toISOString(),
    }
}

function retentionFromFor(
    policy: StoredRuntimeLogPolicy | null,
    now: Date
): Date {
    const resolved = resolveRuntimeLogRetention(policy, process.env)
    return resolved.enabled
        ? runtimeLogRetentionCutoffFor(now, resolved.days)
        : new Date(0)
}

function readRetentionPolicy(
    repository: Pick<RuntimeAppRepositoryShape, 'readLogRetentionPolicy'>
): Effect.Effect<StoredRuntimeLogPolicy | null> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const policy = await repository.readLogRetentionPolicy()
            signal.throwIfAborted()
            return policy
        },
        catch: (cause) => cause,
    }).pipe(Effect.catch(() => Effect.succeed(null)))
}

function decodeHistoryCursor(
    raw: string | undefined | null,
    retentionFrom: Date
): RuntimeLogHistoryCursor | null {
    if (raw === undefined || raw === null) return null
    const cursor = decodeLogHistoryCursor(raw)
    if (cursor === null) throw new RuntimeAppCursorError('invalid')
    if (cursor.atMs < retentionFrom.getTime()) {
        throw new RuntimeAppCursorError('expired')
    }
    return cursor
}

function cursorForRow(row: RuntimeLogRow): RuntimeLogHistoryCursor {
    return {
        at: row.occurredAt.toISOString(),
        atMs: row.occurredAt.getTime(),
        id: row.id,
    }
}

function epochCursor(): RuntimeLogHistoryCursor {
    return {
        at: new Date(0).toISOString(),
        atMs: 0,
        id: RUNTIME_LOG_HISTORY_NIL_ID,
    }
}

class LogChangeSignal {
    private pending = false
    private waiter: ((active: boolean) => void) | null = null
    private disposed = false

    get isDisposed(): boolean {
        return this.disposed
    }

    notify(): void {
        if (this.disposed) return
        if (this.waiter !== null) {
            const resume = this.waiter
            this.waiter = null
            resume(true)
            return
        }
        this.pending = true
    }

    wait(): Promise<boolean> {
        if (this.disposed) return Promise.resolve(false)
        if (this.pending) {
            this.pending = false
            return Promise.resolve(true)
        }
        return new Promise((resolve) => {
            this.waiter = resolve
        })
    }

    dispose(): void {
        this.disposed = true
        if (this.waiter !== null) {
            const resume = this.waiter
            this.waiter = null
            resume(false)
        }
    }
}

/**
 * Runtime-domain app service: owns deployment metadata, sanitized config and
 * versioned flag snapshots/evaluation, the effective capability policy, and
 * event-driven watch streams. Repository failures degrade to typed 503s.
 */
export class RuntimeAppService extends Context.Service<
    RuntimeAppService,
    RuntimeAppServiceShape
>()('runtime/RuntimeAppService') {
    static readonly live = class RuntimeAppServiceImpl implements RuntimeAppServiceShape {
        private readonly hub: SnapshotWatchHub
        private readonly waitHub: WatchWaitHub
        private readonly now: () => Date
        private readonly env: RuntimeAppWatchEnv

        constructor(options: RuntimeAppServiceOptions = {}) {
            this.hub = options.hub ?? new SnapshotWatchHub()
            this.waitHub = options.waitHub ?? new WatchWaitHub()
            this.now = options.now ?? (() => new Date())
            this.env = options.env ?? process.env
        }

        private async loadConfigSnapshot(
            repository: RuntimeAppRepositoryShape,
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeConfigSnapshot> {
            const record = await repository.deployment(claims)
            if (record === null) {
                throw new RuntimeAppNotFoundError('deployment_not_found')
            }
            buildDeploymentMetadata({
                claims,
                deployment: record.deployment,
                service: record.service,
                manifest: record.deployment.releaseManifest,
            })
            const manifest = record.deployment.releaseManifest
            if (missingManifest(manifest)) {
                throw new RuntimeAppNotFoundError('release_manifest_missing')
            }
            const environmentValues =
                await repository.nonSecretEnvironmentValues(claims)
            return buildConfigSnapshot({
                manifest,
                deployment: record.deployment,
                environmentValues,
                injectedEnv: runtimeInjectedEnv(claims),
            })
        }

        private async commitConfigSnapshot(
            repository: RuntimeAppRepositoryShape,
            claims: WorkloadAssertionClaims,
            now: Date
        ): Promise<{
            readonly scope: RuntimeAppWatchScopeDescriptor
            readonly snapshot: RuntimeConfigSnapshot
            readonly head: RuntimeAppWatchHead
            readonly event: RuntimeAppWatchEventRecord | null
        }> {
            const scope = watchScopeForConfig(claims)
            const snapshot = await this.loadConfigSnapshot(repository, claims)
            const eventPayload = configWatchEventFromSnapshot(snapshot)
            const committed = await commitWatchSnapshot(repository, {
                scope,
                revision: snapshot.revision,
                etag: snapshot.etag,
                lastModified: now,
                now,
                event: eventPayload as unknown as Record<string, unknown>,
                initialChangedKeys: initialConfigChangedKeys(snapshot),
                diff: (previous) =>
                    diffConfigKeys(
                        previous as unknown as RuntimeConfigWatchEvent,
                        eventPayload
                    ),
                env: this.env,
            })
            return {
                scope,
                snapshot,
                head: committed.head,
                event: committed.event,
            }
        }

        private async loadFlagsSnapshot(
            repository: RuntimeAppRepositoryShape,
            claims: WorkloadAssertionClaims,
            subject: string | null,
            now: Date
        ): Promise<RuntimeFlagSnapshot> {
            const rows = await repository.flagsForWorkload(claims)
            return buildFlagsSnapshot({
                claims,
                rows,
                subjectId: subject,
                now,
            })
        }

        private async commitFlagsSnapshot(
            repository: RuntimeAppRepositoryShape,
            claims: WorkloadAssertionClaims,
            subject: string | null,
            now: Date
        ): Promise<{
            readonly scope: RuntimeAppWatchScopeDescriptor
            readonly snapshot: RuntimeFlagSnapshot
            readonly head: RuntimeAppWatchHead
            readonly event: RuntimeAppWatchEventRecord | null
        }> {
            const scope = watchScopeForFlags(claims, subject)
            const snapshot = await this.loadFlagsSnapshot(
                repository,
                claims,
                subject,
                now
            )
            const eventPayload = flagsWatchEventFromSnapshot(snapshot)
            const committed = await commitWatchSnapshot(repository, {
                scope,
                revision: snapshot.version,
                etag: snapshot.etag,
                lastModified: now,
                now,
                event: eventPayload as unknown as Record<string, unknown>,
                initialChangedKeys: [
                    ...new Set(snapshot.flags.map((flag) => flag.key)),
                ],
                diff: (previous) =>
                    diffFlagKeys(
                        previous as unknown as RuntimeFlagWatchEvent,
                        eventPayload
                    ),
                env: this.env,
            })
            return {
                scope,
                snapshot,
                head: committed.head,
                event: committed.event,
            }
        }

        context(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppServiceShape['context']> {
            return Effect.sync(() =>
                domainAppContextSchema.parse({
                    service: 'runtime',
                    audience: 'runtime',
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    deploymentId: claims.deploymentId,
                    serviceId: claims.serviceId,
                    workloadId: claims.sub,
                    scopes: claims.scopes,
                    requestId: claims.requestId,
                    traceparent: claims.traceparent,
                })
            )
        }

        deployment(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppServiceShape['deployment']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const record = yield* attemptApp(() =>
                    repository.deployment(claims)
                )
                if (record === null) {
                    return yield* Effect.fail(
                        new RuntimeAppNotFoundError('deployment_not_found')
                    )
                }
                return yield* attemptAppSync(() =>
                    buildDeploymentMetadata({
                        claims,
                        deployment: record.deployment,
                        service: record.service,
                        manifest: record.deployment.releaseManifest,
                    })
                )
            })
        }

        configSnapshot(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppServiceShape['configSnapshot']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const record = yield* attemptApp(() =>
                    repository.deployment(claims)
                )
                if (record === null) {
                    return yield* Effect.fail(
                        new RuntimeAppNotFoundError('deployment_not_found')
                    )
                }
                yield* attemptAppSync(() =>
                    buildDeploymentMetadata({
                        claims,
                        deployment: record.deployment,
                        service: record.service,
                        manifest: record.deployment.releaseManifest,
                    })
                )
                const manifest = record.deployment.releaseManifest
                if (missingManifest(manifest)) {
                    return yield* Effect.fail(
                        new RuntimeAppNotFoundError('release_manifest_missing')
                    )
                }
                const environmentValues = yield* attemptApp(() =>
                    repository.nonSecretEnvironmentValues(claims)
                )
                return yield* attemptAppSync(() =>
                    buildConfigSnapshot({
                        manifest,
                        deployment: record.deployment,
                        environmentValues,
                        injectedEnv: runtimeInjectedEnv(claims),
                    })
                )
            })
        }

        flagsSnapshot(
            claims: WorkloadAssertionClaims,
            subjectId?: string | null
        ): ReturnType<RuntimeAppServiceShape['flagsSnapshot']> {
            return Effect.gen({ self: this }, function* () {
                const subject = yield* attemptAppSync(() =>
                    normalizeFlagSubject(subjectId)
                )
                const repository = yield* RuntimeAppRepository
                const rows = yield* attemptApp(() =>
                    repository.flagsForWorkload(claims)
                )
                return yield* attemptAppSync(() =>
                    buildFlagsSnapshot({
                        claims,
                        rows,
                        subjectId: subject,
                        now: this.now(),
                    })
                )
            })
        }

        flagsEvaluate(
            claims: WorkloadAssertionClaims,
            input: RuntimeFlagEvaluateInput,
            headerSubject?: string | null
        ): ReturnType<RuntimeAppServiceShape['flagsEvaluate']> {
            return Effect.gen({ self: this }, function* () {
                const rawSubject = input.subjectId ?? headerSubject ?? undefined
                const subject = yield* attemptAppSync(() =>
                    normalizeFlagSubject(rawSubject)
                )
                const repository = yield* RuntimeAppRepository
                const rows = yield* attemptApp(() =>
                    repository.flagsForKey(claims, input.key)
                )
                return yield* attemptAppSync(() =>
                    evaluateFlags({
                        claims,
                        rows,
                        input: {
                            key: input.key,
                            fallback: input.fallback,
                            ...(subject === null ? {} : { subjectId: subject }),
                        },
                        headerSubject: subject,
                    })
                )
            })
        }

        flagsEvaluateBatch(
            claims: WorkloadAssertionClaims,
            input: RuntimeFlagEvaluateBatchInput,
            headerSubject?: string | null
        ): ReturnType<RuntimeAppServiceShape['flagsEvaluateBatch']> {
            return Effect.gen({ self: this }, function* () {
                if (
                    !Array.isArray(input.items) ||
                    input.items.length === 0 ||
                    input.items.length > RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppInvalidArgumentError(
                            'invalid_batch_size',
                            `Flag evaluation batches must contain 1–${RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS} items`
                        )
                    )
                }
                const topSubject = yield* attemptAppSync(() =>
                    normalizeFlagSubject(
                        input.subjectId ?? headerSubject ?? undefined
                    )
                )
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const rows = yield* attemptApp(() =>
                    repository.flagsForWorkload(claims)
                )
                const snapshot = yield* attemptAppSync(() =>
                    buildFlagsSnapshot({
                        claims,
                        rows,
                        subjectId: topSubject,
                        now,
                    })
                )
                const rowsByKey = new Map<string, typeof rows>()
                for (const row of rows) {
                    const existing = rowsByKey.get(row.key)
                    if (existing === undefined) rowsByKey.set(row.key, [row])
                    else existing.push(row)
                }
                const results = input.items.map((item, index) => {
                    const key = runtimeFlagKeySchema.safeParse(item.key)
                    if (!key.success) {
                        return {
                            index,
                            key: item.key,
                            ok: false as const,
                            error: {
                                code: 'INVALID_ARGUMENT' as const,
                                reason: 'invalid_flag_key' as const,
                                message:
                                    'Use lowercase letters, digits, dots, dashes or underscores (1–120 characters, starting with a letter or digit).',
                            },
                        }
                    }
                    let subject: string | null
                    try {
                        subject = normalizeFlagSubject(
                            item.subjectId ?? topSubject ?? undefined
                        )
                    } catch (error) {
                        if (!(error instanceof RuntimeAppInvalidSubjectError)) {
                            throw error
                        }
                        return {
                            index,
                            key: item.key,
                            ok: false as const,
                            error: {
                                code: 'INVALID_ARGUMENT' as const,
                                reason: 'invalid_subject' as const,
                                message: 'Invalid flag subject identifier',
                            },
                        }
                    }
                    try {
                        const evaluation = evaluateFlags({
                            claims,
                            rows: rowsByKey.get(item.key) ?? [],
                            input: {
                                key: item.key,
                                fallback: item.fallback,
                                ...(subject === null
                                    ? {}
                                    : { subjectId: subject }),
                            },
                            headerSubject: subject,
                        })
                        return {
                            index,
                            key: item.key,
                            ok: true as const,
                            evaluation,
                        }
                    } catch (error) {
                        if (error instanceof RuntimeAppInvalidSubjectError) {
                            return {
                                index,
                                key: item.key,
                                ok: false as const,
                                error: {
                                    code: 'INVALID_ARGUMENT' as const,
                                    reason: 'invalid_subject' as const,
                                    message: 'Invalid flag subject identifier',
                                },
                            }
                        }
                        return {
                            index,
                            key: item.key,
                            ok: false as const,
                            error: {
                                code: 'FAILED_PRECONDITION' as const,
                                reason: 'evaluation_failed' as const,
                                message: 'Flag evaluation failed',
                            },
                        }
                    }
                })
                return yield* attemptAppSync(() =>
                    runtimeFlagEvaluateBatchOutputSchema.parse({
                        etag: snapshot.etag,
                        version: snapshot.version,
                        generatedAt: snapshot.generatedAt,
                        subjectId: topSubject,
                        results,
                    })
                )
            })
        }

        configHistory(
            claims: WorkloadAssertionClaims,
            query: RuntimeConfigHistoryInput = {}
        ): ReturnType<RuntimeAppServiceShape['configHistory']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const scope = watchScopeForConfig(claims)
                const now = this.now()
                const env = this.env
                const page = yield* attemptApp(async () =>
                    readWatchHistory<RuntimeConfigWatchHistoryEvent>({
                        persistence: repository,
                        scope,
                        after: query.after ?? null,
                        limit: query.limit,
                        now,
                        env,
                        ensureCurrent: async () =>
                            (
                                await this.commitConfigSnapshot(
                                    repository,
                                    claims,
                                    now
                                )
                            ).head,
                        toHistoryEvent: (record, cursor) =>
                            configHistoryEventFromRecord(record, cursor),
                    })
                )
                return {
                    events: page.events,
                    nextCursor: page.nextCursor,
                    hasMore: page.hasMore,
                    retentionFrom: page.retentionFrom,
                    generatedAt: page.generatedAt,
                }
            })
        }

        configWatchPoll(
            claims: WorkloadAssertionClaims,
            query: RuntimeConfigWatchPollInput = {}
        ): ReturnType<RuntimeAppServiceShape['configWatchPoll']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const scope = watchScopeForConfig(claims)
                const env = this.env
                const now = this.now
                const waitMs = resolveWatchWaitMs(query.waitMs, env)
                const outcome = yield* attemptApp((signal) =>
                    pollWatch<
                        RuntimeConfigSnapshot,
                        RuntimeConfigWatchHistoryEvent
                    >({
                        persistence: repository,
                        scope,
                        after: query.after ?? null,
                        waitMs,
                        ifNoneMatch: query.ifNoneMatch ?? null,
                        ifModifiedSince: query.ifModifiedSince ?? null,
                        now,
                        env,
                        waitHub: this.waitHub,
                        listen: (onChange) =>
                            repository.listenRuntimeAppChanges(onChange),
                        signal,
                        loadCurrent: async () => {
                            const committed = await this.commitConfigSnapshot(
                                repository,
                                claims,
                                now()
                            )
                            return {
                                head: committed.head,
                                snapshot: committed.snapshot,
                            }
                        },
                        toHistoryEvent: (record, cursor) =>
                            configHistoryEventFromRecord(record, cursor),
                    })
                )
                return {
                    httpStatus: outcome.httpStatus,
                    notModified: outcome.notModified,
                    timedOut: outcome.timedOut,
                    cursor: outcome.cursor,
                    revision: outcome.head.revision,
                    etag: outcome.head.etag,
                    lastModified: outcome.head.lastModified.toISOString(),
                    ...(outcome.event === undefined
                        ? {}
                        : { event: outcome.event }),
                    ...(outcome.snapshot === undefined
                        ? {}
                        : { snapshot: outcome.snapshot }),
                    ...(outcome.changedKeys === undefined
                        ? {}
                        : { changedKeys: outcome.changedKeys }),
                }
            })
        }

        flagsHistory(
            claims: WorkloadAssertionClaims,
            query: RuntimeFlagHistoryInput = {}
        ): ReturnType<RuntimeAppServiceShape['flagsHistory']> {
            return Effect.gen({ self: this }, function* () {
                const subject = yield* attemptAppSync(() =>
                    normalizeFlagSubject(query.subjectId ?? null)
                )
                const repository = yield* RuntimeAppRepository
                const scope = watchScopeForFlags(claims, subject)
                const now = this.now()
                const env = this.env
                const page = yield* attemptApp(async () =>
                    readWatchHistory<RuntimeFlagWatchHistoryEvent>({
                        persistence: repository,
                        scope,
                        after: query.after ?? null,
                        limit: query.limit,
                        now,
                        env,
                        ensureCurrent: async () =>
                            (
                                await this.commitFlagsSnapshot(
                                    repository,
                                    claims,
                                    subject,
                                    now
                                )
                            ).head,
                        toHistoryEvent: (record, cursor) =>
                            flagsHistoryEventFromRecord(record, cursor),
                    })
                )
                return {
                    events: page.events,
                    nextCursor: page.nextCursor,
                    hasMore: page.hasMore,
                    retentionFrom: page.retentionFrom,
                    generatedAt: page.generatedAt,
                }
            })
        }

        flagsWatchPoll(
            claims: WorkloadAssertionClaims,
            query: RuntimeFlagWatchPollInput = {}
        ): ReturnType<RuntimeAppServiceShape['flagsWatchPoll']> {
            return Effect.gen({ self: this }, function* () {
                const subject = yield* attemptAppSync(() =>
                    normalizeFlagSubject(query.subjectId ?? null)
                )
                const repository = yield* RuntimeAppRepository
                const scope = watchScopeForFlags(claims, subject)
                const env = this.env
                const now = this.now
                const waitMs = resolveWatchWaitMs(query.waitMs, env)
                const outcome = yield* attemptApp((signal) =>
                    pollWatch<
                        RuntimeFlagSnapshot,
                        RuntimeFlagWatchHistoryEvent
                    >({
                        persistence: repository,
                        scope,
                        after: query.after ?? null,
                        waitMs,
                        ifNoneMatch: query.ifNoneMatch ?? null,
                        ifModifiedSince: query.ifModifiedSince ?? null,
                        now,
                        env,
                        waitHub: this.waitHub,
                        listen: (onChange) =>
                            repository.listenRuntimeAppChanges(onChange),
                        signal,
                        loadCurrent: async () => {
                            const committed = await this.commitFlagsSnapshot(
                                repository,
                                claims,
                                subject,
                                now()
                            )
                            return {
                                head: committed.head,
                                snapshot: committed.snapshot,
                            }
                        },
                        toHistoryEvent: (record, cursor) =>
                            flagsHistoryEventFromRecord(record, cursor),
                    })
                )
                return {
                    httpStatus: outcome.httpStatus,
                    notModified: outcome.notModified,
                    timedOut: outcome.timedOut,
                    cursor: outcome.cursor,
                    version: outcome.head.revision,
                    etag: outcome.head.etag,
                    lastModified: outcome.head.lastModified.toISOString(),
                    ...(outcome.event === undefined
                        ? {}
                        : { event: outcome.event }),
                    ...(outcome.snapshot === undefined
                        ? {}
                        : { snapshot: outcome.snapshot }),
                    ...(outcome.changedKeys === undefined
                        ? {}
                        : { changedKeys: outcome.changedKeys }),
                }
            })
        }

        effectivePolicy(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppServiceShape['effectivePolicy']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const rows = yield* attemptApp(() =>
                    repository.policiesForWorkload(claims)
                )
                return yield* attemptAppSync(() =>
                    effectivePolicy({ claims, rows })
                )
            })
        }

        watchConfig(
            claims: WorkloadAssertionClaims,
            after?: string | null
        ): ReturnType<RuntimeAppServiceShape['watchConfig']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const hub = this.hub
                const env = this.env
                const now = this.now
                const scope = watchScopeForConfig(claims)
                const iterator = yield* attemptApp(async () => {
                    let cursorRow: RuntimeAppWatchCursorRecord | null = null
                    if (after !== undefined && after !== null) {
                        cursorRow = await resolveWatchCursorRow(
                            repository,
                            scope,
                            after,
                            now()
                        )
                    }
                    const initial = await this.commitConfigSnapshot(
                        repository,
                        claims,
                        now()
                    )
                    if (cursorRow !== null) {
                        await validateWatchCursorSequence(
                            repository,
                            scope,
                            cursorRow,
                            initial.head,
                            now()
                        )
                    }
                    return hub.open<RuntimeConfigWatchEvent>({
                        scopeKey: scope.scopeKey,
                        afterSequence: cursorRow?.lastSequence ?? null,
                        commit: async () => {
                            const committed = await this.commitConfigSnapshot(
                                repository,
                                claims,
                                now()
                            )
                            return {
                                headSequence: committed.head.sequence,
                                event:
                                    committed.event === null
                                        ? null
                                        : {
                                              sequence:
                                                  committed.event.sequence,
                                              event: configWatchEventFromRecord(
                                                  committed.event
                                              ),
                                          },
                            }
                        },
                        latestEvent: async () => {
                            const record = await repository.latestWatchEvent(
                                scope.scopeKey
                            )
                            return record === null
                                ? null
                                : {
                                      sequence: record.sequence,
                                      event: configWatchEventFromRecord(record),
                                  }
                        },
                        listEventsAfter: async (afterSequence, limit) => {
                            const rows = await repository.listWatchEventsAfter(
                                scope.scopeKey,
                                afterSequence,
                                limit
                            )
                            return rows.map((record) => ({
                                sequence: record.sequence,
                                event: configWatchEventFromRecord(record),
                            }))
                        },
                        issueCursor: (sequence) =>
                            issueWatchCursor(
                                repository,
                                scope,
                                sequence,
                                now(),
                                env
                            ),
                        listen: (onChange) =>
                            repository.listenRuntimeAppChanges(onChange),
                    })
                })
                return iterator
            })
        }

        watchFlags(
            claims: WorkloadAssertionClaims,
            after?: string | null,
            subjectId?: string | null
        ): ReturnType<RuntimeAppServiceShape['watchFlags']> {
            return Effect.gen({ self: this }, function* () {
                const subject = yield* attemptAppSync(() =>
                    normalizeFlagSubject(subjectId)
                )
                const repository = yield* RuntimeAppRepository
                const hub = this.hub
                const env = this.env
                const now = this.now
                const scope = watchScopeForFlags(claims, subject)
                const iterator = yield* attemptApp(async () => {
                    let cursorRow: RuntimeAppWatchCursorRecord | null = null
                    if (after !== undefined && after !== null) {
                        cursorRow = await resolveWatchCursorRow(
                            repository,
                            scope,
                            after,
                            now()
                        )
                    }
                    const initial = await this.commitFlagsSnapshot(
                        repository,
                        claims,
                        subject,
                        now()
                    )
                    if (cursorRow !== null) {
                        await validateWatchCursorSequence(
                            repository,
                            scope,
                            cursorRow,
                            initial.head,
                            now()
                        )
                    }
                    return hub.open<RuntimeFlagWatchEvent>({
                        scopeKey: scope.scopeKey,
                        afterSequence: cursorRow?.lastSequence ?? null,
                        commit: async () => {
                            const committed = await this.commitFlagsSnapshot(
                                repository,
                                claims,
                                subject,
                                now()
                            )
                            return {
                                headSequence: committed.head.sequence,
                                event:
                                    committed.event === null
                                        ? null
                                        : {
                                              sequence:
                                                  committed.event.sequence,
                                              event: flagsWatchEventFromRecord(
                                                  committed.event
                                              ),
                                          },
                            }
                        },
                        latestEvent: async () => {
                            const record = await repository.latestWatchEvent(
                                scope.scopeKey
                            )
                            return record === null
                                ? null
                                : {
                                      sequence: record.sequence,
                                      event: flagsWatchEventFromRecord(record),
                                  }
                        },
                        listEventsAfter: async (afterSequence, limit) => {
                            const rows = await repository.listWatchEventsAfter(
                                scope.scopeKey,
                                afterSequence,
                                limit
                            )
                            return rows.map((record) => ({
                                sequence: record.sequence,
                                event: flagsWatchEventFromRecord(record),
                            }))
                        },
                        issueCursor: (sequence) =>
                            issueWatchCursor(
                                repository,
                                scope,
                                sequence,
                                now(),
                                env
                            ),
                        listen: (onChange) =>
                            repository.listenRuntimeAppChanges(onChange),
                    })
                })
                return iterator
            })
        }

        logsEmit(
            claims: WorkloadAssertionClaims,
            input: RuntimeLogEmitInput
        ): ReturnType<RuntimeAppServiceShape['logsEmit']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const records = yield* attemptAppSync(() =>
                    prepareLogEmit({ claims, input, now })
                )
                const inserted = yield* attemptStore(() =>
                    repository.emitLogs(claims, records)
                )
                const summary = summarizeLogEmit(records, inserted)
                return {
                    ...summary,
                    receivedAt: now.toISOString(),
                }
            })
        }

        logsHistory(
            claims: WorkloadAssertionClaims,
            query: RuntimeLogHistoryQueryInput
        ): ReturnType<RuntimeAppServiceShape['logsHistory']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const policy = yield* readRetentionPolicy(repository)
                const retentionFrom = retentionFromFor(policy, now)
                const filters = yield* attemptAppSync(() =>
                    resolveLogHistoryFilters({
                        level: query.level,
                        stream: query.stream,
                        text: query.text,
                        fields: query.fields,
                    })
                )
                const cursor = yield* attemptAppSync(() =>
                    decodeHistoryCursor(query.cursor, retentionFrom)
                )
                const limit = Math.min(Math.max(query.limit ?? 100, 1), 500)
                const page = yield* attemptStore(() =>
                    repository.logHistoryPage(claims, {
                        cursor,
                        limit,
                        since: query.since,
                        until: query.until,
                        filters,
                        retentionFrom,
                    })
                )
                const lastRow = page.rows[page.rows.length - 1]
                const nextCursor =
                    page.truncated && lastRow !== undefined
                        ? encodeLogHistoryCursor(cursorForRow(lastRow))
                        : null
                return {
                    lines: page.rows.map((row) => toHistoryLine(row)),
                    nextCursor,
                    truncated: page.truncated,
                    retentionFrom: retentionFrom.toISOString(),
                    generatedAt: now.toISOString(),
                }
            })
        }

        logsHistoryStream(
            claims: WorkloadAssertionClaims,
            query: RuntimeLogHistoryStreamQueryInput
        ): ReturnType<RuntimeAppServiceShape['logsHistoryStream']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const policy = yield* readRetentionPolicy(repository)
                const retentionFrom = retentionFromFor(policy, now)
                const filters = yield* attemptAppSync(() =>
                    resolveLogHistoryFilters({
                        level: query.level,
                        stream: query.stream,
                        text: query.text,
                        fields: query.fields,
                    })
                )
                const after = yield* attemptAppSync(() =>
                    decodeHistoryCursor(query.after, retentionFrom)
                )
                const tail = Math.min(Math.max(query.tail ?? 100, 0), 500)

                // Replay (or seed a tail=0 stream at the newest row) BEFORE
                // opening LISTEN: rows arriving in between are found by the
                // initial catch-up query, so nothing falls through the gap.
                let initialRows: RuntimeLogRow[]
                let lastCursor: RuntimeLogHistoryCursor
                if (tail === 0) {
                    const latest = yield* attemptStore(() =>
                        repository.logHistoryTail(claims, {
                            after,
                            limit: 1,
                            filters,
                            retentionFrom,
                        })
                    )
                    initialRows = []
                    const latestRow = latest[latest.length - 1]
                    if (latestRow !== undefined) {
                        lastCursor = cursorForRow(latestRow)
                    } else if (after !== null) {
                        lastCursor = after
                    } else {
                        lastCursor = epochCursor()
                    }
                } else {
                    initialRows = yield* attemptStore(() =>
                        repository.logHistoryTail(claims, {
                            after,
                            limit: tail,
                            filters,
                            retentionFrom,
                        })
                    )
                    const lastRow = initialRows[initialRows.length - 1]
                    if (lastRow !== undefined) {
                        lastCursor = cursorForRow(lastRow)
                    } else if (after !== null) {
                        lastCursor = after
                    } else {
                        lastCursor = epochCursor()
                    }
                }

                const signal = new LogChangeSignal()
                const close = yield* attemptStore(() =>
                    repository.listenLogChanges(() => signal.notify())
                )
                const initial = initialRows
                const queryLimit = 100
                let closed = false
                const closeOnce = async (): Promise<void> => {
                    if (closed) return
                    closed = true
                    try {
                        await close()
                    } catch {
                        // Closing a LISTEN connection is best effort.
                    }
                }

                async function* streamLines(): AsyncGenerator<RuntimeLogHistoryStreamItem> {
                    try {
                        for (const row of initial) {
                            lastCursor = cursorForRow(row)
                            yield {
                                cursor: encodeLogHistoryCursor(lastCursor),
                                line: toHistoryLine(row),
                            }
                        }
                        // Catch up from the replay position, then stay live
                        // on LISTEN notifications (event-driven, no polling).
                        for (;;) {
                            if (signal.isDisposed) return
                            const rows = await repository.logHistoryAfter(
                                claims,
                                {
                                    cursor: lastCursor,
                                    limit: queryLimit,
                                    filters,
                                    retentionFrom,
                                }
                            )
                            if (rows.length === 0) break
                            for (const row of rows) {
                                lastCursor = cursorForRow(row)
                                yield {
                                    cursor: encodeLogHistoryCursor(lastCursor),
                                    line: toHistoryLine(row),
                                }
                            }
                        }
                        for (;;) {
                            const active = await signal.wait()
                            if (!active) return
                            for (;;) {
                                if (signal.isDisposed) return
                                const rows = await repository.logHistoryAfter(
                                    claims,
                                    {
                                        cursor: lastCursor,
                                        limit: queryLimit,
                                        filters,
                                        retentionFrom,
                                    }
                                )
                                if (rows.length === 0) break
                                for (const row of rows) {
                                    lastCursor = cursorForRow(row)
                                    yield {
                                        cursor: encodeLogHistoryCursor(
                                            lastCursor
                                        ),
                                        line: toHistoryLine(row),
                                    }
                                }
                            }
                        }
                    } finally {
                        signal.dispose()
                        await closeOnce()
                    }
                }
                const generator = streamLines()
                const iterator: AsyncIterableIterator<RuntimeLogHistoryStreamItem> =
                    {
                        next: () => generator.next(),
                        return: async (value) => {
                            signal.dispose()
                            await closeOnce()
                            return generator.return(
                                value as RuntimeLogHistoryStreamItem | undefined
                            )
                        },
                        throw: async (error) => {
                            signal.dispose()
                            await closeOnce()
                            return generator.throw(error)
                        },
                        [Symbol.asyncIterator]() {
                            return this
                        },
                    }
                return iterator
            })
        }

        metricsCatalog(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppServiceShape['metricsCatalog']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const rows = yield* attemptStore(() =>
                    repository.metricCatalog(claims)
                )
                const metrics = [...rows]
                    .sort((left, right) =>
                        left.name === right.name
                            ? left.kind.localeCompare(right.kind)
                            : left.name.localeCompare(right.name)
                    )
                    .map((row: RuntimeMetricCatalogRow) => ({
                        name: row.name,
                        kind: row.kind,
                        seriesCount: row.seriesCount,
                        oldestAt: row.oldestAt?.toISOString() ?? null,
                        newestAt: row.newestAt?.toISOString() ?? null,
                    }))
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    metrics,
                    generatedAt: now.toISOString(),
                }
            })
        }

        metricsSeries(
            claims: WorkloadAssertionClaims,
            query: RuntimeMetricSeriesQueryInput
        ): ReturnType<RuntimeAppServiceShape['metricsSeries']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const parsedLabels = yield* attemptAppSync(() =>
                    parseMetricLabels(query.labels)
                )
                if (!parsedLabels.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppInvalidArgumentError(
                            'invalid_labels',
                            'Metric labels must be a JSON object of string values'
                        )
                    )
                }
                const resolved = yield* attemptAppSync(() =>
                    resolveMetricSeriesWindow(
                        {
                            range: query.range,
                            stepSeconds: query.stepSeconds,
                            from: query.from,
                            to: query.to,
                        },
                        now
                    )
                )
                if (!resolved.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppInvalidArgumentError(
                            'invalid_range',
                            'Metric series range is invalid'
                        )
                    )
                }
                const window = resolved.window
                const catalog = yield* attemptStore(() =>
                    repository.metricCatalog(claims)
                )
                if (!catalog.some((entry) => entry.name === query.metric)) {
                    return yield* Effect.fail(
                        new RuntimeAppNotFoundError('unknown_metric')
                    )
                }
                const data = yield* attemptStore(() =>
                    repository.metricSeriesData(claims, {
                        metric: query.metric,
                        from: window.from,
                        to: window.to,
                        stepSeconds: window.stepSeconds,
                        labels: parsedLabels.labels,
                    })
                )
                const points = data.points.map((point) =>
                    normalizeMetricPoint(point)
                )
                const sampleCount = points.reduce(
                    (total, point) => total + point.samples,
                    0
                )
                return {
                    metric: query.metric,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    from: window.from.toISOString(),
                    to: window.to.toISOString(),
                    stepSeconds: window.stepSeconds,
                    aggregation: 'avg',
                    source: data.source,
                    coverage: seriesCoverage(points, window),
                    sampleCount,
                    points,
                    retentionFrom: data.retentionFrom?.toISOString() ?? null,
                    generatedAt: now.toISOString(),
                }
            })
        }

        metricsScrape(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppServiceShape['metricsScrape']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const seed = yield* attemptStore(() =>
                    repository.scrapeSettings(claims)
                )
                if (seed === null) {
                    return yield* Effect.fail(
                        new RuntimeAppPreconditionError(
                            'scrape_unconfigured',
                            'Scrape configuration unavailable: observability.metrics settings not found',
                            {
                                descriptorReason:
                                    'observability.metrics settings not found',
                            }
                        )
                    )
                }
                const resolved = yield* attemptAppSync(() =>
                    resolveLogScrapeDescriptor(seed.settings, {
                        serviceId: claims.serviceId,
                        projectId: seed.projectId,
                        serviceName: seed.serviceName,
                        environment: claims.environment,
                    })
                )
                if (!resolved.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppPreconditionError(
                            'scrape_unconfigured',
                            `Scrape configuration unavailable: ${resolved.reason}`,
                            { descriptorReason: resolved.reason }
                        )
                    )
                }
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    configured: true,
                    descriptor: {
                        enabled: resolved.descriptor.enabled,
                        path: resolved.descriptor.path,
                        port: resolved.descriptor.port,
                        scheme: resolved.descriptor.scheme,
                        intervalSeconds: resolved.descriptor.intervalSeconds,
                        labels: { ...resolved.descriptor.labels },
                    },
                    source: resolved.source,
                    generatedAt: now.toISOString(),
                }
            })
        }

        usageRecord(
            claims: WorkloadAssertionClaims,
            input: RuntimeUsageRecordInput
        ): ReturnType<RuntimeAppServiceShape['usageRecord']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const prepared = yield* attemptAppSync(() =>
                    prepareUsageSamples(claims, input.samples, now)
                )
                const recorded = yield* attemptStore(() =>
                    repository.recordUsageSamples(claims, prepared)
                )
                return { recorded }
            })
        }

        usageGet(
            claims: WorkloadAssertionClaims,
            query: RuntimeUsageQueryInput
        ): ReturnType<RuntimeAppServiceShape['usageGet']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppRepository
                const now = this.now()
                const range = query.range ?? '24h'
                const from = new Date(
                    now.getTime() - RUNTIME_USAGE_RANGE_MS[range]
                )
                const rows = yield* attemptStore(() =>
                    repository.usageSeries(claims, from)
                )
                const aggregated = aggregateUsageRows(rows, from)
                return {
                    range,
                    bucketSeconds: 60,
                    series: aggregated.series,
                    totals: aggregated.totals,
                    sampleCount: aggregated.sampleCount,
                    generatedAt: now.toISOString(),
                }
            })
        }
    }
}

// Keeps the repository shape referenced in type space for fakes consumed by
// tests that construct a plain object satisfying the tag.
export type { RuntimeAppRepositoryShape }
