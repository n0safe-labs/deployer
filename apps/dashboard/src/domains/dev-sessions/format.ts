import type { Tone } from '@deployer/ui/dashboard'

import type { DevSessionCapability, DevSessionState } from './types'

/**
 * Pure display helpers for the dev-mode console. Every time helper takes an
 * injected `now` and nothing here polls: the panel computes age/expiry at
 * render, and a mutation invalidates the `current` read to refresh.
 */

// ─── Session state ───────────────────────────────────────────────────────────

const STATE_MARKS: Record<DevSessionState, { tone: Tone; word: string }> = {
    requested: { tone: 'idle', word: 'Requested' },
    provisioning: { tone: 'motion', word: 'Provisioning' },
    running: { tone: 'live', word: 'Running' },
    degraded: { tone: 'fault', word: 'Degraded' },
    stopping: { tone: 'idle', word: 'Stopping' },
    stopped: { tone: 'idle', word: 'Stopped' },
    expired: { tone: 'idle', word: 'Expired' },
    failed: { tone: 'fault', word: 'Failed' },
}

export function devSessionStateMark(state: DevSessionState): {
    tone: Tone
    word: string
} {
    return STATE_MARKS[state]
}

/** States in which the session still owns a workload (stop is meaningful). */
export function isLiveDevSessionState(state: DevSessionState): boolean {
    return (
        state === 'requested' ||
        state === 'provisioning' ||
        state === 'running' ||
        state === 'degraded'
    )
}

/** Terminal states: shown as history, and a new session may be started. */
export function isTerminalDevSessionState(state: DevSessionState): boolean {
    return state === 'stopped' || state === 'expired' || state === 'failed'
}

// ─── Durations (all pure; `now` injected) ────────────────────────────────────

function parseTime(value: string | null | undefined): number | null {
    if (value === null || value === undefined || value === '') return null
    const parsed = new Date(value).getTime()
    return Number.isFinite(parsed) ? parsed : null
}

/** `3723000` -> "1h 2m"; sub-second and negative spans clamp to "0s". */
export function formatDurationMs(ms: number): string {
    if (!Number.isFinite(ms) || ms < 0) return '0s'
    const totalSeconds = Math.floor(ms / 1000)
    if (totalSeconds < 60) return `${String(totalSeconds)}s`
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    if (minutes < 60) return `${String(minutes)}m ${String(seconds)}s`
    const hours = Math.floor(minutes / 60)
    const restMinutes = minutes % 60
    if (hours < 24) return `${String(hours)}h ${String(restMinutes)}m`
    const days = Math.floor(hours / 24)
    const restHours = hours % 24
    return `${String(days)}d ${String(restHours)}h`
}

/** Age from `startedAt` to `now`; "Not started yet" before the workload runs. */
export function formatSessionAge(startedAt: string | null, now: Date): string {
    const start = parseTime(startedAt)
    if (start === null) return 'Not started yet'
    return formatDurationMs(now.getTime() - start)
}

/** TTL left until `expiresAt`; an already-past expiry reads "Expired". */
export function formatExpiresIn(expiresAt: string | null, now: Date): string {
    const expiry = parseTime(expiresAt)
    if (expiry === null) return 'Not recorded'
    const remaining = expiry - now.getTime()
    if (remaining <= 0) return 'Expired'
    return formatDurationMs(remaining)
}

/** Heartbeat freshness: "No heartbeat yet", or how long ago it landed. */
export function formatHeartbeatFreshness(
    lastHeartbeatAt: string | null,
    now: Date
): string {
    const heartbeat = parseTime(lastHeartbeatAt)
    if (heartbeat === null) return 'No heartbeat yet'
    const ago = formatDurationMs(now.getTime() - heartbeat)
    return `${ago} ago`
}

// ─── Capability ──────────────────────────────────────────────────────────────

/** Start is allowed only when the capability row enables dev sessions. */
export function devSessionCapabilityAllowsStart(
    capability: DevSessionCapability | null | undefined
): boolean {
    return (
        capability !== null &&
        capability !== undefined &&
        capability.enabled &&
        capability.allowDevSession
    )
}

/** "Enabled by X at Y" when the ledger recorded who turned it on. */
export function capabilityAttribution(
    capability: DevSessionCapability | null | undefined
): string | null {
    if (capability === null || capability === undefined) return null
    if (capability.enabledBy !== null && capability.enabledBy !== '') {
        return capability.enabledAt !== null && capability.enabledAt !== ''
            ? `Enabled by ${capability.enabledBy} at ${capability.enabledAt}`
            : `Enabled by ${capability.enabledBy}`
    }
    if (capability.updatedBy !== null && capability.updatedBy !== '') {
        return capability.updatedAt !== null && capability.updatedAt !== ''
            ? `Updated by ${capability.updatedBy} at ${capability.updatedAt}`
            : `Updated by ${capability.updatedBy}`
    }
    return null
}

// ─── Developer commands (non-secret by construction) ─────────────────────────

/**
 * Copyable commands derived ONLY from non-secret fields. The signature takes
 * no token at all, so a real token can never be interpolated here: the
 * heartbeat command carries the literal `<token>` placeholder.
 */
export function buildDevSessionCommands(session: {
    id: string
    environmentSuffix: string
}): { attach: string; heartbeat: string } {
    return {
        attach: `devsession attach ${session.id} --env ${session.environmentSuffix}`,
        heartbeat: `devsession heartbeat ${session.id} --token <token>`,
    }
}

// ─── Typed refusals ──────────────────────────────────────────────────────────

export const DEV_SESSION_REFUSAL_CODES = [
    'dev_sessions_unsupported',
    'development_not_enabled',
    'environment_forbids_deployment',
    'environment_not_found',
    'dev_session_not_found',
    'dev_session_token_expired',
    'dev_session_token_revoked',
    'dev_session_provisioning_failed',
    'service_not_found',
] as const

export type DevSessionRefusalCode = (typeof DEV_SESSION_REFUSAL_CODES)[number]

export const DEV_SESSION_REFUSAL_COPY: Record<DevSessionRefusalCode, string> = {
    dev_sessions_unsupported:
        'This runtime cannot isolate a development workload',
    development_not_enabled:
        'Development is not enabled for this service. An operator must turn it on per service.',
    environment_forbids_deployment: 'This environment forbids deployments.',
    environment_not_found: 'This environment was not found.',
    dev_session_not_found: 'This development session was not found.',
    dev_session_token_expired:
        'The development session token has expired. Stop the session and start a new one to issue a new token.',
    dev_session_token_revoked:
        'The development session token was revoked. Stop the session and start a new one to issue a new token.',
    dev_session_provisioning_failed:
        'The isolated development workload could not be provisioned.',
    service_not_found: 'This service was not found.',
}

export interface DevSessionRefusal {
    code: DevSessionRefusalCode
    /** Exact UI text for the code. */
    text: string
    /** Server reason/detail when present (always shown for unsupported). */
    reason: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function stringField(record: Record<string, unknown> | null): string | null {
    const value = record?.code
    return typeof value === 'string' && value !== '' ? value : null
}

function reasonField(record: Record<string, unknown> | null): string | null {
    if (record === null) return null
    for (const key of ['reason', 'detail']) {
        const value = record[key]
        if (typeof value === 'string' && value.trim() !== '') return value
    }
    return null
}

/**
 * The typed refusal a failed call carried, wherever the transport put it:
 * oRPC `code`, `data.code`, a `data.reason` naming the code, or the message
 * text. The code is retained for support; the reason passes through verbatim.
 */
export function devSessionRefusalFromError(
    error: unknown
): DevSessionRefusal | null {
    const record = asRecord(error)
    if (record === null) return null
    const data = asRecord(record.data)
    const candidates = [
        stringField(record),
        stringField(data),
        reasonField(data),
        typeof record.message === 'string' ? record.message : null,
        reasonField(record),
    ]
    let code: DevSessionRefusalCode | null = null
    for (const candidate of candidates) {
        if (candidate === null) continue
        const found = DEV_SESSION_REFUSAL_CODES.find(
            (known) => candidate === known || candidate.includes(known)
        )
        if (found !== undefined) {
            code = found
            break
        }
    }
    if (code === null) return null
    const rawReason = reasonField(data) ?? reasonField(record)
    const reason = rawReason !== null && rawReason !== code ? rawReason : null
    return { code, text: DEV_SESSION_REFUSAL_COPY[code], reason }
}
