import {
    RUNTIME_WATCH_CURSOR_MAX_LENGTH,
    RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT,
    RUNTIME_WATCH_HISTORY_LIMIT_MAX,
    RUNTIME_WATCH_POLL_WAIT_MAX_MS,
    isOpaqueWatchCursorId,
} from '@deployer/runtime-app-contracts'
import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { RuntimeAppWatchKind } from '@deployer/schema/global/runtime/runtime-app-h05-watch'

export const RUNTIME_APP_WATCH_RETENTION_HOURS_DEFAULT = 168
export const RUNTIME_APP_WATCH_MAX_EVENTS_PER_SCOPE_DEFAULT = 1000
export const RUNTIME_APP_WATCH_CURSOR_TTL_SECONDS_DEFAULT = 3600
export const RUNTIME_APP_WATCH_WAIT_MAX_MS_DEFAULT = 30_000
export const RUNTIME_APP_WATCH_PRUNE_BATCH_LIMIT_DEFAULT = 500

export type RuntimeAppWatchEnv = Readonly<Record<string, string | undefined>>

export type RuntimeAppWatchScopeDescriptor = {
    readonly kind: RuntimeAppWatchKind
    readonly scopeKey: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly workloadId: string | null
    readonly subjectKey: string
}

function positiveInt(
    value: string | undefined,
    fallback: number,
    max?: number
): number {
    if (typeof value !== 'string') return fallback
    const trimmed = value.trim()
    if (trimmed === '') return fallback
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback
    return max === undefined ? parsed : Math.min(parsed, max)
}

export function resolveWatchRetentionHours(
    env: RuntimeAppWatchEnv = process.env
): number {
    return positiveInt(
        env.RUNTIME_APP_WATCH_RETENTION_HOURS,
        RUNTIME_APP_WATCH_RETENTION_HOURS_DEFAULT,
        24 * 3650
    )
}

export function resolveWatchMaxEventsPerScope(
    env: RuntimeAppWatchEnv = process.env
): number {
    return positiveInt(
        env.RUNTIME_APP_WATCH_MAX_EVENTS_PER_SCOPE,
        RUNTIME_APP_WATCH_MAX_EVENTS_PER_SCOPE_DEFAULT,
        1_000_000
    )
}

export function resolveWatchCursorTtlSeconds(
    env: RuntimeAppWatchEnv = process.env
): number {
    return positiveInt(
        env.RUNTIME_APP_WATCH_CURSOR_TTL_SECONDS,
        RUNTIME_APP_WATCH_CURSOR_TTL_SECONDS_DEFAULT,
        30 * 24 * 60 * 60
    )
}

export function resolveWatchWaitMaxMs(
    env: RuntimeAppWatchEnv = process.env
): number {
    return positiveInt(
        env.RUNTIME_APP_WATCH_WAIT_MAX_MS,
        RUNTIME_APP_WATCH_WAIT_MAX_MS_DEFAULT,
        RUNTIME_WATCH_POLL_WAIT_MAX_MS
    )
}

export function resolveWatchWaitMs(
    requested: number | undefined | null,
    env: RuntimeAppWatchEnv = process.env
): number {
    if (typeof requested !== 'number' || !Number.isFinite(requested)) {
        return 0
    }
    const clamped = Math.max(0, Math.trunc(requested))
    return Math.min(clamped, resolveWatchWaitMaxMs(env))
}

export function resolveWatchHistoryLimit(
    requested: number | undefined | null
): number {
    if (typeof requested !== 'number' || !Number.isFinite(requested)) {
        return RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT
    }
    return Math.min(
        Math.max(Math.trunc(requested), 1),
        RUNTIME_WATCH_HISTORY_LIMIT_MAX
    )
}

export function normalizeChangedKeys(keys: readonly string[]): string[] {
    return [...new Set(keys.filter((key) => typeof key === 'string'))].sort()
}

export function watchRetentionFrom(now: Date, retentionHours: number): Date {
    return new Date(now.getTime() - retentionHours * 60 * 60 * 1000)
}

function scopeKeyOf(
    kind: RuntimeAppWatchKind,
    claims: WorkloadAssertionClaims,
    subjectKey: string
): string {
    return [
        kind,
        claims.organizationId,
        claims.deploymentId,
        claims.serviceId,
        claims.projectId,
        claims.environmentId,
        ...(kind === 'flags' ? [subjectKey] : []),
    ].join(':')
}

/** Scope identity derived only from verified workload claims + normalized subject. */
export function watchScopeForConfig(
    claims: WorkloadAssertionClaims
): RuntimeAppWatchScopeDescriptor {
    return {
        kind: 'config',
        scopeKey: scopeKeyOf('config', claims, ''),
        organizationId: claims.organizationId,
        projectId: claims.projectId ?? null,
        environmentId: claims.environmentId ?? null,
        environment: claims.environment ?? null,
        serviceId: claims.serviceId ?? null,
        deploymentId: claims.deploymentId ?? null,
        workloadId: claims.sub ?? null,
        subjectKey: '',
    }
}

export function watchScopeForFlags(
    claims: WorkloadAssertionClaims,
    subject: string | null
): RuntimeAppWatchScopeDescriptor {
    const subjectKey = subject ?? ''
    return {
        kind: 'flags',
        scopeKey: scopeKeyOf('flags', claims, subjectKey),
        organizationId: claims.organizationId,
        projectId: claims.projectId ?? null,
        environmentId: claims.environmentId ?? null,
        environment: claims.environment ?? null,
        serviceId: claims.serviceId ?? null,
        deploymentId: claims.deploymentId ?? null,
        workloadId: claims.sub ?? null,
        subjectKey,
    }
}

export function isValidWatchCursorId(raw: unknown): raw is string {
    return (
        isOpaqueWatchCursorId(raw) &&
        raw.length <= RUNTIME_WATCH_CURSOR_MAX_LENGTH
    )
}
