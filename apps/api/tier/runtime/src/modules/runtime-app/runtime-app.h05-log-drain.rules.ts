import { redactLogFields } from './runtime-app.observability'

import type { LogDrainLevel } from '@deployer/runtime-contracts'
import type { LogDrainRecord } from '../deployment/log-drains/log-drain/log-drain.types'

export const RUNTIME_APP_LOG_DRAIN_DEPENDENCY = 'log-drains'
export const RUNTIME_APP_LOG_DRAIN_REFUSAL_REASON = 'log_drain_unavailable'
export const RUNTIME_APP_LOG_DRAIN_MANUAL_PATH =
    'Configure an enabled log drain in Settings → Log drains (POST /v1/log-drains) and verify its destination health. App-emitted logs remain persisted in runtime_logs; no delivery is claimed until the drain accepts the batch.'

export const RUNTIME_APP_LOG_DRAIN_DEFAULT_INTERVAL_MS = 10_000
export const RUNTIME_APP_LOG_DRAIN_MIN_INTERVAL_MS = 1_000
export const RUNTIME_APP_LOG_DRAIN_MAX_INTERVAL_MS = 3_600_000
export const RUNTIME_APP_LOG_DRAIN_DEFAULT_BATCH_SIZE = 200
export const RUNTIME_APP_LOG_DRAIN_MAX_BATCH_SIZE = 1_000
export const RUNTIME_APP_LOG_DRAIN_DEFAULT_LEASE_MS = 30_000
export const RUNTIME_APP_LOG_DRAIN_MIN_LEASE_MS = 1_000
export const RUNTIME_APP_LOG_DRAIN_MAX_LEASE_MS = 600_000
export const RUNTIME_APP_LOG_DRAIN_STATE_ID = 'app-log-drain'

export type RuntimeAppLogDrainConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly batchSize: number
    readonly leaseMs: number
    /** `null` means all sources; default is `emit`. */
    readonly source: string | null
}

function trimmed(value: string | undefined): string | undefined {
    if (typeof value !== 'string') return undefined
    const result = value.trim()
    return result.length > 0 ? result : undefined
}

function boundedInt(
    raw: string | undefined,
    fallback: number,
    min: number,
    max: number
): number {
    const value = trimmed(raw)
    if (value === undefined || !/^\d+$/.test(value)) return fallback
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback
    return Math.min(max, Math.max(min, parsed))
}

/** Resolve worker env; invalid values fall back safely. Default enabled=true. */
export function resolveRuntimeAppLogDrainConfig(
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- worker environment read, not a build input
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppLogDrainConfig {
    const enabledRaw = trimmed(env.RUNTIME_APP_LOG_DRAIN_ENABLED)?.toLowerCase()
    const sourceRaw = trimmed(env.RUNTIME_APP_LOG_DRAIN_SOURCE)
    const source =
        sourceRaw === undefined ||
        sourceRaw === '' ||
        sourceRaw.toLowerCase() === 'all' ||
        sourceRaw === '*'
            ? sourceRaw === undefined || sourceRaw === ''
                ? 'emit'
                : null
            : sourceRaw
    return {
        enabled: enabledRaw !== 'false',
        intervalMs: boundedInt(
            env.RUNTIME_APP_LOG_DRAIN_INTERVAL_MS,
            RUNTIME_APP_LOG_DRAIN_DEFAULT_INTERVAL_MS,
            RUNTIME_APP_LOG_DRAIN_MIN_INTERVAL_MS,
            RUNTIME_APP_LOG_DRAIN_MAX_INTERVAL_MS
        ),
        batchSize: boundedInt(
            env.RUNTIME_APP_LOG_DRAIN_BATCH_SIZE,
            RUNTIME_APP_LOG_DRAIN_DEFAULT_BATCH_SIZE,
            1,
            RUNTIME_APP_LOG_DRAIN_MAX_BATCH_SIZE
        ),
        leaseMs: boundedInt(
            env.RUNTIME_APP_LOG_DRAIN_LEASE_MS,
            RUNTIME_APP_LOG_DRAIN_DEFAULT_LEASE_MS,
            RUNTIME_APP_LOG_DRAIN_MIN_LEASE_MS,
            RUNTIME_APP_LOG_DRAIN_MAX_LEASE_MS
        ),
        source,
    }
}

export type RuntimeAppLogDrainCursor = {
    readonly receivedAt: Date
    readonly id: string
}

export type RuntimeAppLogDrainSourceRow = {
    readonly id: string
    readonly fingerprint: string
    readonly containerId: string
    readonly containerName: string
    readonly nodeId: string | null
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly deploymentId: string | null
    readonly environment: string | null
    readonly stream: string
    readonly level: string
    readonly message: string
    readonly fields: Record<string, unknown> | null
    readonly traceparent: string | null
    readonly traceId: string | null
    readonly spanId: string | null
    readonly organizationId: string | null
    readonly source: string
    readonly occurredAt: Date
    readonly receivedAt: Date
}

export type RuntimeAppLogDrainRunStatus =
    'succeeded' | 'partial' | 'failed' | 'refused' | 'skipped'

export type RuntimeAppLogDrainRunResult = {
    readonly status: RuntimeAppLogDrainRunStatus
    readonly scanned: number
    readonly enqueued: number
    readonly batches: number
    readonly cursor: RuntimeAppLogDrainCursor | null
    readonly reason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
}

export type RuntimeAppLogDrainRefusal = {
    readonly status: 'refused'
    readonly reason: typeof RUNTIME_APP_LOG_DRAIN_REFUSAL_REASON
    readonly dependency: typeof RUNTIME_APP_LOG_DRAIN_DEPENDENCY
    readonly manualPath: string
}

export function logDrainRefusalResult(
    error: string | null = null
): RuntimeAppLogDrainRunResult & RuntimeAppLogDrainRefusal {
    return {
        status: 'refused',
        reason: RUNTIME_APP_LOG_DRAIN_REFUSAL_REASON,
        dependency: RUNTIME_APP_LOG_DRAIN_DEPENDENCY,
        manualPath: RUNTIME_APP_LOG_DRAIN_MANUAL_PATH,
        scanned: 0,
        enqueued: 0,
        batches: 0,
        cursor: null,
        error,
    }
}

function drainLevelOf(value: string): LogDrainLevel {
    if (value === 'debug' || value === 'warn' || value === 'error') {
        return value
    }
    return 'info'
}

function boundedText(value: string | null, max: number): string | null {
    if (value === null || value === '') return null
    return value.length <= max ? value : value.slice(0, max)
}

/** Map one persisted `runtime_logs` row to the outbound drain shape. */
export function toAppLogDrainRecord(
    row: RuntimeAppLogDrainSourceRow
): LogDrainRecord {
    const redactedFields =
        row.fields === null
            ? null
            : (redactLogFields(row.fields) as Record<string, unknown>)
    return {
        id: row.id,
        deploymentId: row.deploymentId,
        serviceId: row.serviceId,
        projectId: row.projectId,
        serviceName: null,
        environment: row.environment,
        level: drainLevelOf(row.level),
        message: row.message,
        phase: null,
        step: null,
        stage: null,
        timestamp: row.occurredAt,
        source: row.source,
        stream: row.stream,
        fields: redactedFields,
        traceId: boundedText(row.traceId, 128),
        traceparent: boundedText(row.traceparent, 128),
        organizationId: boundedText(row.organizationId, 128),
    }
}

export function cursorOfRow(
    row: Pick<RuntimeAppLogDrainSourceRow, 'receivedAt' | 'id'>
): RuntimeAppLogDrainCursor {
    return { receivedAt: row.receivedAt, id: row.id }
}

export function sameCursor(
    left: RuntimeAppLogDrainCursor | null,
    right: RuntimeAppLogDrainCursor | null
): boolean {
    if (left === null || right === null) return left === right
    return (
        left.id === right.id &&
        left.receivedAt.getTime() === right.receivedAt.getTime()
    )
}
