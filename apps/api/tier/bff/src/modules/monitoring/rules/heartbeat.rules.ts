import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import type { HeartbeatMonitorState } from '@deployer/bff-contracts/modules/monitors'

/**
 * Pure dead-man's-switch rules: state boundaries, grace, recovery, token
 * digesting and ping request metadata bounds. No clock, database or Effect.
 *
 * ── THE STATE CONTRACT ──────────────────────────────────────────────────────
 * - A monitor that has never pinged is `unknown` forever; the evaluator never
 *   invents a deadline for a monitor with no ping.
 * - With a ping at `lastPingAt` and `age = max(0, now - lastPingAt)`:
 *   `age <= interval` is healthy (exactly at the boundary is still healthy),
 *   `interval < age <= interval + grace` is late, and `age > interval + grace`
 *   is down.
 * - A ping moves an active monitor to healthy; from `late` or `down` the
 *   transition is a `recovered` event, from `healthy` it is a normal `ping`,
 *   and the first ping from `unknown` records the `ping` that establishes the
 *   first deadline.
 * - Paused and revoked monitors never transition; the evaluator skips them and
 *   the public ping route refuses them.
 */

export const HEARTBEAT_INTERVAL_SECONDS_MIN = 1
export const HEARTBEAT_INTERVAL_SECONDS_MAX = 86_400
export const HEARTBEAT_GRACE_SECONDS_MIN = 0
export const HEARTBEAT_GRACE_SECONDS_MAX = 86_400
export const HEARTBEAT_NAME_MAX = 200
export const HEARTBEAT_DESCRIPTION_MAX = 4_000

/** 32 random bytes encoded as unpadded base64url = 43 URL-safe characters. */
export const HEARTBEAT_PING_TOKEN_BYTES = 32
export const HEARTBEAT_PING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/
export const HEARTBEAT_PING_TOKEN_MAX_LENGTH = 128
export const HEARTBEAT_PING_SOURCE_MAX = 200
export const HEARTBEAT_PING_USER_AGENT_MAX = 500
export const HEARTBEAT_PING_PATH_PREFIX = '/monitors/heartbeat/'

/** Rolling window and per-monitor cap for the persisted public-ping throttle. */
export const HEARTBEAT_PING_RATE_WINDOW_MS = 60_000
export const HEARTBEAT_PING_RATE_LIMIT = 120
/** Per-monitor ping rows kept after each accepted ping (deterministic keep-last-N). */
export const HEARTBEAT_PING_HISTORY_CAP = 500
/** Matches the heartbeat_monitor_events detail CHECK in migration 0356. */
export const HEARTBEAT_EVENT_DETAIL_MAX_BYTES = 4_096

export function isHeartbeatPingRateLimited(recentCount: number): boolean {
    return (
        Number.isFinite(recentCount) &&
        Math.trunc(recentCount) >= HEARTBEAT_PING_RATE_LIMIT
    )
}

export type HeartbeatEvaluatorTransitionKind = 'late' | 'down' | 'recovered'

export type HeartbeatEvaluation = {
    readonly nextState: HeartbeatMonitorState
    readonly changed: boolean
    /** Only set when a persisted transition event should be written. */
    readonly transitionKind: HeartbeatEvaluatorTransitionKind | null
    readonly action:
        | 'skip_inactive'
        | 'never_pinged'
        | 'within_interval'
        | 'within_grace'
        | 'past_grace'
    /** Elapsed milliseconds since last ping, clamped to >= 0; null if never pinged. */
    readonly ageMs: number | null
}

export type HeartbeatEvaluationInput = {
    readonly status: 'active' | 'paused' | 'revoked'
    readonly state: HeartbeatMonitorState
    readonly lastPingAt: Date | null
    readonly expectedIntervalSeconds: number
    readonly graceSeconds: number
}

export function evaluateHeartbeatState(
    monitor: HeartbeatEvaluationInput,
    now: Date
): HeartbeatEvaluation {
    if (monitor.status !== 'active') {
        return {
            nextState: monitor.state,
            changed: false,
            transitionKind: null,
            action: 'skip_inactive',
            ageMs: null,
        }
    }
    if (monitor.lastPingAt === null) {
        return {
            nextState: 'unknown',
            changed: monitor.state !== 'unknown',
            transitionKind: null,
            action: 'never_pinged',
            ageMs: null,
        }
    }
    const ageMs = Math.max(0, now.getTime() - monitor.lastPingAt.getTime())
    const intervalMs = monitor.expectedIntervalSeconds * 1_000
    const graceMs = monitor.graceSeconds * 1_000
    const boundary = intervalMs + graceMs
    let nextState: HeartbeatMonitorState
    let action: HeartbeatEvaluation['action']
    if (ageMs <= intervalMs) {
        nextState = 'healthy'
        action = 'within_interval'
    } else if (ageMs <= boundary) {
        nextState = 'late'
        action = 'within_grace'
    } else {
        nextState = 'down'
        action = 'past_grace'
    }
    const changed = nextState !== monitor.state
    let transitionKind: HeartbeatEvaluatorTransitionKind | null = null
    if (changed && nextState === 'late') transitionKind = 'late'
    if (changed && nextState === 'down') transitionKind = 'down'
    if (changed && nextState === 'healthy') transitionKind = 'recovered'
    return { nextState, changed, transitionKind, action, ageMs }
}

export function recoveryAfterPing(previousState: HeartbeatMonitorState): {
    readonly nextState: 'healthy'
    readonly eventKind: 'ping' | 'recovered'
    readonly recovered: boolean
} {
    if (previousState === 'late' || previousState === 'down') {
        return { nextState: 'healthy', eventKind: 'recovered', recovered: true }
    }
    return { nextState: 'healthy', eventKind: 'ping', recovered: false }
}

export type HeartbeatValidationProblem = {
    readonly field:
        'name' | 'description' | 'expectedIntervalSeconds' | 'graceSeconds'
    readonly reason: string
}

export function validateHeartbeatMonitorValues(input: {
    readonly name: string
    readonly description?: string | null
    readonly expectedIntervalSeconds: number
    readonly graceSeconds: number
}): HeartbeatValidationProblem | null {
    const name = input.name.trim()
    if (name.length === 0 || name.length > HEARTBEAT_NAME_MAX) {
        return {
            field: 'name',
            reason: `Name must be 1–${String(HEARTBEAT_NAME_MAX)} characters.`,
        }
    }
    if (
        input.description !== undefined &&
        input.description !== null &&
        input.description.length > HEARTBEAT_DESCRIPTION_MAX
    ) {
        return {
            field: 'description',
            reason: `Description must be at most ${String(HEARTBEAT_DESCRIPTION_MAX)} characters.`,
        }
    }
    if (
        !Number.isInteger(input.expectedIntervalSeconds) ||
        input.expectedIntervalSeconds < HEARTBEAT_INTERVAL_SECONDS_MIN ||
        input.expectedIntervalSeconds > HEARTBEAT_INTERVAL_SECONDS_MAX
    ) {
        return {
            field: 'expectedIntervalSeconds',
            reason: `Expected interval must be an integer between ${String(HEARTBEAT_INTERVAL_SECONDS_MIN)} and ${String(HEARTBEAT_INTERVAL_SECONDS_MAX)} seconds.`,
        }
    }
    if (
        !Number.isInteger(input.graceSeconds) ||
        input.graceSeconds < HEARTBEAT_GRACE_SECONDS_MIN ||
        input.graceSeconds > HEARTBEAT_GRACE_SECONDS_MAX
    ) {
        return {
            field: 'graceSeconds',
            reason: `Grace must be an integer between ${String(HEARTBEAT_GRACE_SECONDS_MIN)} and ${String(HEARTBEAT_GRACE_SECONDS_MAX)} seconds.`,
        }
    }
    return null
}

/** High-entropy secret for the public ping route; never stored in plaintext. */
export function generateHeartbeatPingToken(): string {
    return randomBytes(HEARTBEAT_PING_TOKEN_BYTES).toString('base64url')
}

/** SHA-256 hex digest stored in `heartbeat_monitors.token_hash`. */
export function hashHeartbeatPingToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Bounded shape check: rejects oversized/empty tokens before hashing/lookup. */
export function isHeartbeatPingTokenShape(token: string): boolean {
    return (
        token.length >= 16 &&
        token.length <= HEARTBEAT_PING_TOKEN_MAX_LENGTH &&
        HEARTBEAT_PING_TOKEN_PATTERN.test(token)
    )
}

/**
 * Constant-time digest comparison. Both sides must be 64 lowercase hex chars;
 * anything else is false without calling `timingSafeEqual` on unequal buffers.
 */
export function heartbeatTokenHashMatches(
    storedHash: string,
    computedHash: string
): boolean {
    const hex = /^[0-9a-f]{64}$/
    if (!hex.test(storedHash) || !hex.test(computedHash)) return false
    return timingSafeEqual(
        Buffer.from(storedHash, 'hex'),
        Buffer.from(computedHash, 'hex')
    )
}

export function heartbeatPingUrl(token: string): string {
    return `${HEARTBEAT_PING_PATH_PREFIX}${token}`
}

/**
 * Redact an IP-ish source so the ping row never stores a full address:
 * IPv4 keeps the first three octets, IPv6 keeps two groups, and anything else
 * is reduced to a short bounded slug. `::ffff:` IPv4-mapped addresses use the
 * IPv4 rule.
 */
export function sanitizeHeartbeatPingSource(
    raw: string | null | undefined
): string | null {
    if (raw === null || raw === undefined) return null
    const trimmed = raw.trim()
    if (trimmed === '') return null
    const mapped = trimmed.startsWith('::ffff:')
        ? trimmed.slice('::ffff:'.length)
        : trimmed
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(mapped)
    if (ipv4 !== null) {
        return `${ipv4.slice(1, 4).join('.')}.x`
    }
    if (trimmed.includes(':')) {
        const groups = trimmed.split(':').filter((group) => group.length > 0)
        if (groups.length >= 2) {
            return `${groups.slice(0, 2).join(':')}::redacted`.slice(0, 64)
        }
        return 'ipv6:redacted'
    }
    const slug = trimmed.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64)
    return slug === '' ? null : slug
}

export function sanitizeHeartbeatPingUserAgent(
    raw: string | null | undefined
): string | null {
    if (raw === null || raw === undefined) return null
    const cleaned = Array.from(raw, (char) => {
        const code = char.codePointAt(0) ?? 0
        return code <= 0x1f || code === 0x7f ? ' ' : char
    })
        .join('')
        .trim()
        .slice(0, HEARTBEAT_PING_USER_AGENT_MAX)
    return cleaned === '' ? null : cleaned
}
