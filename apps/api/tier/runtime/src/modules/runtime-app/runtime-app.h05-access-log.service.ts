import { Context, Effect, Option } from 'effect'

import type { AccessLogSource } from '@deployer/runtime-app-contracts/modules/access-log/index'

import {
    RuntimeAccessLogAdapters,
    type AccessLogSourceCollection,
} from './runtime-app.h05-access-log.adapters'
import {
    RuntimeAccessLogRepository,
    accessLogEventToInsert,
} from './runtime-app.h05-access-log.repository'
import {
    RUNTIME_ACCESS_LOG_INITIAL_LOOKBACK_MS,
    RUNTIME_ACCESS_LOG_OVERLAP_MS,
    resolveRuntimeAccessLogCollectorConfig,
    type AccessLogNormalizedEvent,
    type RuntimeAccessLogCollectorConfig,
} from './runtime-app.h05-access-log.rules'
import { RUNTIME_APP_LOG_DRAIN_MANUAL_PATH } from './runtime-app.h05-log-drain.rules'

import type { LogDrainRecord } from '../deployment/log-drains/log-drain/log-drain.types'
import type {
    RuntimeAccessLogSourceRunInsert,
    RuntimeAccessLogSourceStateRecord,
} from './runtime-app.h05-access-log.repository'

export type RuntimeAccessLogDrainPortShape = {
    readonly available?: boolean
    readonly record: (records: readonly LogDrainRecord[]) => void
}

export class RuntimeAccessLogDrainPort extends Context.Service<
    RuntimeAccessLogDrainPort,
    RuntimeAccessLogDrainPortShape
>()('runtime/RuntimeAccessLogDrainPort') {}

export type RuntimeAccessLogDrainReport = {
    readonly configured: boolean
    readonly enqueued: number
    readonly dependency?: string
    readonly manualPath?: string
    readonly error?: string | null
}

export type RuntimeAccessLogSourceCollectResult = {
    readonly source: AccessLogSource
    readonly status: 'succeeded' | 'partial' | 'failed' | 'refused' | 'skipped'
    readonly parsed: number
    readonly persisted: number
    readonly skipped: number
    readonly malformed: number
    readonly bytesRead: number
    readonly truncated: boolean
    readonly reason: string | null
    readonly error: string | null
    readonly refusal: {
        readonly reason: string
        readonly dependency: string
        readonly manualPath: string
    } | null
    readonly drain: RuntimeAccessLogDrainReport
}

export type RuntimeAccessLogServiceOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
}

export type RuntimeAccessLogCollectInput = {
    readonly now?: Date
    readonly config?: RuntimeAccessLogCollectorConfig
    readonly leaseOwner?: string
}

export type RuntimeAccessLogServiceShape = {
    readonly collectSource: (
        source: AccessLogSource,
        input?: RuntimeAccessLogCollectInput
    ) => Effect.Effect<
        RuntimeAccessLogSourceCollectResult,
        never,
        RuntimeAccessLogAdapters | RuntimeAccessLogRepository
    >
}

function errorText(cause: unknown): string {
    return (cause instanceof Error ? cause.message : String(cause)).slice(
        0,
        500
    )
}

function drainUnavailable(): RuntimeAccessLogDrainReport {
    return {
        configured: false,
        enqueued: 0,
        dependency: 'log-drains',
        manualPath: RUNTIME_APP_LOG_DRAIN_MANUAL_PATH,
    }
}

function toAccessLogDrainRecords(
    events: readonly AccessLogNormalizedEvent[]
): LogDrainRecord[] {
    return events.map((event) => ({
        id: `access-log:${event.source}:${event.fingerprint}`,
        deploymentId: null,
        serviceId: null,
        projectId: null,
        serviceName: event.service ?? event.upstream,
        environment: null,
        level:
            event.status >= 500
                ? 'error'
                : event.status >= 400
                  ? 'warn'
                  : 'info',
        message: `${event.method} ${event.hostname}${event.path} ${String(event.status)}`,
        phase: null,
        step: null,
        stage: null,
        timestamp: event.occurredAt,
        source: `access_log:${event.source}`,
        stream: 'access',
        fields: {
            method: event.method,
            hostname: event.hostname,
            path: event.path,
            status: event.status,
            statusClass: event.statusClass,
            durationMs: event.durationMs,
            bytes: event.bytes,
            upstream: event.upstream,
            service: event.service,
            requestId: event.requestId,
            router: event.router,
            entryPoint: event.entryPoint,
            source: event.source,
        },
        traceId: null,
        traceparent: null,
        organizationId: null,
    }))
}

/**
 * Collects one access-log source: adapter fetch/parse (bounded), persist events
 * with source, update source state/run ledger, optionally emit to log drains.
 * Per-source failures are recorded honestly and never fake success.
 */
export class RuntimeAccessLogService extends Context.Service<
    RuntimeAccessLogService,
    RuntimeAccessLogServiceShape
>()('runtime/RuntimeAccessLogService') {
    static readonly live = class RuntimeAccessLogServiceImpl implements RuntimeAccessLogServiceShape {
        private readonly env: Readonly<Record<string, string | undefined>>
        private readonly now: () => Date

        constructor(options: RuntimeAccessLogServiceOptions = {}) {
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- collector environment read, not a build input
            this.env = options.env ?? process.env
            this.now = options.now ?? (() => new Date())
        }

        collectSource(
            source: AccessLogSource,
            input: RuntimeAccessLogCollectInput = {}
        ): ReturnType<RuntimeAccessLogServiceShape['collectSource']> {
            const self = this
            return Effect.gen(function* () {
                const adapters = yield* RuntimeAccessLogAdapters
                const repository = yield* RuntimeAccessLogRepository
                const portOption = yield* Effect.serviceOption(
                    RuntimeAccessLogDrainPort
                )
                const port = Option.isSome(portOption) ? portOption.value : null
                const config =
                    input.config ??
                    resolveRuntimeAccessLogCollectorConfig(self.env)
                const now = input.now ?? self.now()
                const owner =
                    input.leaseOwner ?? `access-log:${String(process.pid)}`
                const drainReport = async (
                    events: readonly AccessLogNormalizedEvent[]
                ): Promise<RuntimeAccessLogDrainReport> => {
                    if (port === null || port.available === false) {
                        return drainUnavailable()
                    }
                    if (events.length === 0) {
                        return { configured: true, enqueued: 0 }
                    }
                    try {
                        port.record(toAccessLogDrainRecords(events))
                        return { configured: true, enqueued: events.length }
                    } catch (cause) {
                        return {
                            configured: true,
                            enqueued: 0,
                            dependency: 'log-drains',
                            error: errorText(cause),
                        }
                    }
                }

                const result = yield* Effect.promise(
                    async (): Promise<RuntimeAccessLogSourceCollectResult> => {
                        const adapter = adapters.adapters[source]
                        const startedAt = now
                        let leased = false
                        let previous: RuntimeAccessLogSourceStateRecord | null =
                            null
                        const release = async (): Promise<void> => {
                            if (!leased) return
                            try {
                                await repository.releaseSourceLease({
                                    source,
                                    owner,
                                    now,
                                })
                            } catch {
                                // Lease expiry remains the fallback; never throw into the loop.
                            }
                            leased = false
                        }
                        const finish = async (params: {
                            readonly status: RuntimeAccessLogSourceCollectResult['status']
                            readonly parsed: number
                            readonly persisted: number
                            readonly skipped: number
                            readonly malformed: number
                            readonly bytesRead: number
                            readonly truncated: boolean
                            readonly reason: string | null
                            readonly error: string | null
                            readonly refusal: RuntimeAccessLogSourceCollectResult['refusal']
                            readonly events: readonly AccessLogNormalizedEvent[]
                            readonly drain?: RuntimeAccessLogDrainReport
                        }): Promise<RuntimeAccessLogSourceCollectResult> => {
                            const successful =
                                params.status === 'succeeded' ||
                                params.status === 'partial'
                            const state = {
                                source,
                                enabled: config.sourcesEnabled[source],
                                lastRunAt: now,
                                lastSuccessAt: successful
                                    ? now
                                    : (previous?.lastSuccessAt ?? null),
                                lastError:
                                    params.status === 'failed' ||
                                    params.status === 'partial'
                                        ? params.error
                                        : null,
                                refusalReason:
                                    params.status === 'refused'
                                        ? (params.refusal?.reason ??
                                          params.reason)
                                        : null,
                                dependency:
                                    params.refusal?.dependency ??
                                    (params.status === 'failed' ||
                                    params.status === 'partial'
                                        ? (previous?.dependency ?? null)
                                        : null),
                                manualPath:
                                    params.refusal?.manualPath ??
                                    (params.status === 'failed' ||
                                    params.status === 'partial'
                                        ? (previous?.manualPath ?? null)
                                        : null),
                                cursor: successful
                                    ? { since: now.toISOString() }
                                    : (previous?.cursor ?? null),
                                now,
                            }
                            const run: RuntimeAccessLogSourceRunInsert = {
                                source,
                                startedAt,
                                finishedAt: now,
                                status: params.status,
                                parsed: params.parsed,
                                persisted: params.persisted,
                                skipped: params.skipped,
                                malformed: params.malformed,
                                error: params.error,
                                refusalReason:
                                    params.status === 'refused'
                                        ? (params.refusal?.reason ??
                                          params.reason)
                                        : null,
                                dependency: params.refusal?.dependency ?? null,
                                manualPath: params.refusal?.manualPath ?? null,
                            }
                            try {
                                await repository.saveSourceState(state)
                                await repository.insertSourceRun(run)
                            } catch (cause) {
                                const persistenceError = errorText(cause)
                                return {
                                    source,
                                    status: 'failed',
                                    parsed: params.parsed,
                                    persisted: params.persisted,
                                    skipped: params.skipped,
                                    malformed: params.malformed,
                                    bytesRead: params.bytesRead,
                                    truncated: params.truncated,
                                    reason: 'state_persistence_failed',
                                    error: persistenceError,
                                    refusal: null,
                                    drain:
                                        params.drain ??
                                        (await drainReport(params.events)),
                                }
                            }
                            return {
                                source,
                                status: params.status,
                                parsed: params.parsed,
                                persisted: params.persisted,
                                skipped: params.skipped,
                                malformed: params.malformed,
                                bytesRead: params.bytesRead,
                                truncated: params.truncated,
                                reason: params.reason,
                                error: params.error,
                                refusal: params.refusal,
                                drain:
                                    params.drain ??
                                    (await drainReport(params.events)),
                            }
                        }

                        try {
                            previous = await repository.getSourceState(source)
                            if (!config.sourcesEnabled[source]) {
                                return await finish({
                                    status: 'skipped',
                                    parsed: 0,
                                    persisted: 0,
                                    skipped: 0,
                                    malformed: 0,
                                    bytesRead: 0,
                                    truncated: false,
                                    reason: 'source_disabled',
                                    error: null,
                                    refusal: null,
                                    events: [],
                                    drain: drainUnavailable(),
                                })
                            }
                            const claimed = await repository.claimSourceLease({
                                source,
                                owner,
                                now,
                                leaseMs: config.leaseMs,
                            })
                            if (!claimed) {
                                return {
                                    source,
                                    status: 'skipped',
                                    parsed: 0,
                                    persisted: 0,
                                    skipped: 0,
                                    malformed: 0,
                                    bytesRead: 0,
                                    truncated: false,
                                    reason: 'lease_held',
                                    error: null,
                                    refusal: null,
                                    drain: drainUnavailable(),
                                }
                            }
                            leased = true
                            if (adapter === undefined) {
                                return await finish({
                                    status: 'failed',
                                    parsed: 0,
                                    persisted: 0,
                                    skipped: 0,
                                    malformed: 0,
                                    bytesRead: 0,
                                    truncated: false,
                                    reason: 'adapter_missing',
                                    error: 'Access-log adapter is not registered',
                                    refusal: null,
                                    events: [],
                                })
                            }
                            const since =
                                previous?.cursor !== null &&
                                previous?.cursor !== undefined &&
                                typeof previous.cursor.since === 'string'
                                    ? new Date(
                                          new Date(
                                              previous.cursor.since
                                          ).getTime() -
                                              RUNTIME_ACCESS_LOG_OVERLAP_MS
                                      )
                                    : new Date(
                                          now.getTime() -
                                              RUNTIME_ACCESS_LOG_INITIAL_LOOKBACK_MS
                                      )
                            let collected: AccessLogSourceCollection
                            try {
                                collected = await adapter.collectOnce({
                                    now,
                                    since:
                                        Number.isNaN(since.getTime()) ||
                                        since.getTime() > now.getTime()
                                            ? new Date(
                                                  now.getTime() -
                                                      RUNTIME_ACCESS_LOG_INITIAL_LOOKBACK_MS
                                              )
                                            : since,
                                    config,
                                    maxLines: config.maxLines,
                                    maxBytes: config.maxBytes,
                                })
                            } catch (cause) {
                                return await finish({
                                    status: 'failed',
                                    parsed: 0,
                                    persisted: 0,
                                    skipped: 0,
                                    malformed: 0,
                                    bytesRead: 0,
                                    truncated: false,
                                    reason: 'adapter_failed',
                                    error: errorText(cause),
                                    refusal: null,
                                    events: [],
                                })
                            }
                            if (collected.status === 'refused') {
                                const refusal = {
                                    reason:
                                        collected.refusalReason ??
                                        collected.reason ??
                                        'source_refused',
                                    dependency:
                                        collected.dependency ??
                                        'access-log-source',
                                    manualPath: collected.manualPath ?? '',
                                }
                                return await finish({
                                    status: 'refused',
                                    parsed: 0,
                                    persisted: 0,
                                    skipped: collected.skipped,
                                    malformed: collected.malformed,
                                    bytesRead: collected.bytesRead,
                                    truncated: collected.truncated,
                                    reason: refusal.reason,
                                    error: null,
                                    refusal,
                                    events: [],
                                })
                            }
                            if (collected.status === 'failed') {
                                return await finish({
                                    status: 'failed',
                                    parsed: 0,
                                    persisted: 0,
                                    skipped: collected.skipped,
                                    malformed: collected.malformed,
                                    bytesRead: collected.bytesRead,
                                    truncated: collected.truncated,
                                    reason:
                                        collected.reason ?? 'adapter_failed',
                                    error:
                                        collected.error ??
                                        'Access-log source failed',
                                    refusal: null,
                                    events: [],
                                })
                            }
                            let persisted = 0
                            if (collected.events.length > 0) {
                                try {
                                    persisted = await repository.insertEvents(
                                        collected.events.map((event) =>
                                            accessLogEventToInsert(event)
                                        )
                                    )
                                } catch (cause) {
                                    return await finish({
                                        status: 'failed',
                                        parsed: collected.parsed,
                                        persisted: 0,
                                        skipped: collected.skipped,
                                        malformed: collected.malformed,
                                        bytesRead: collected.bytesRead,
                                        truncated: collected.truncated,
                                        reason: 'access_log_store_unavailable',
                                        error: errorText(cause),
                                        refusal: null,
                                        events: [],
                                    })
                                }
                            }
                            const duplicates =
                                collected.events.length - persisted
                            const skipped =
                                collected.skipped + Math.max(0, duplicates)
                            return await finish({
                                status:
                                    collected.status === 'partial'
                                        ? 'partial'
                                        : 'succeeded',
                                parsed: collected.parsed,
                                persisted,
                                skipped,
                                malformed: collected.malformed,
                                bytesRead: collected.bytesRead,
                                truncated: collected.truncated,
                                reason: null,
                                error: collected.error,
                                refusal: null,
                                events: collected.events,
                                ...(collected.events.length === 0
                                    ? {
                                          drain: {
                                              configured:
                                                  port !== null &&
                                                  port.available !== false,
                                              enqueued: 0,
                                              ...(port === null ||
                                              port.available === false
                                                  ? {
                                                        dependency:
                                                            'log-drains',
                                                        manualPath:
                                                            RUNTIME_APP_LOG_DRAIN_MANUAL_PATH,
                                                    }
                                                  : {}),
                                          },
                                      }
                                    : {}),
                            })
                        } catch (cause) {
                            return {
                                source,
                                status: 'failed' as const,
                                parsed: 0,
                                persisted: 0,
                                skipped: 0,
                                malformed: 0,
                                bytesRead: 0,
                                truncated: false,
                                reason: 'collector_error',
                                error: errorText(cause),
                                refusal: null,
                                drain: drainUnavailable(),
                            }
                        } finally {
                            await release()
                        }
                    }
                )
                return result
            })
        }
    }
}
