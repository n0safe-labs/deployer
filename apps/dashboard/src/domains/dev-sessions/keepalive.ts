import { isLiveDevSessionState } from './format'

import type { DevSessionState } from './types'

/** Keepalive cadence; must stay below the runtime heartbeat timeout (90s). */
export const DEV_SESSION_KEEPALIVE_INTERVAL_MS = 30_000

export type KeepaliveReason =
    | 'no-session'
    | 'not-live'
    | 'no-token'
    | 'token-expired'
    | 'in-flight'
    | 'waiting'
    | 'due'

export type KeepaliveDecision = {
    readonly shouldSend: boolean
    readonly reason: KeepaliveReason
    readonly nextDueAt: string | null
}

export type KeepaliveInput = {
    readonly sessionId: string | null
    readonly state: DevSessionState | null
    readonly token: string | null
    readonly tokenExpiresAt: string | null
    readonly lastHeartbeatAt: string | null
    readonly now: Date
    readonly lastAttemptAt?: Date | null
    readonly inFlight?: boolean
}

const parseTime = (value: string | null): number | null => {
    if (value === null || value === '') return null
    const parsed = new Date(value).getTime()
    return Number.isFinite(parsed) ? parsed : null
}

/**
 * Pure scheduling decision for the bounded keepalive hook.
 *
 * Paused when there is no live session or no token in component state; stops
 * when the token is expired; sends at most once per cadence window and never
 * while a heartbeat is already in flight.
 */
export function devSessionKeepaliveDecision(
    input: KeepaliveInput
): KeepaliveDecision {
    if (input.sessionId === null || input.state === null) {
        return { shouldSend: false, reason: 'no-session', nextDueAt: null }
    }
    if (!isLiveDevSessionState(input.state)) {
        return { shouldSend: false, reason: 'not-live', nextDueAt: null }
    }
    if (input.token === null || input.token === '') {
        return { shouldSend: false, reason: 'no-token', nextDueAt: null }
    }
    const nowMs = input.now.getTime()
    const expiresMs = parseTime(input.tokenExpiresAt)
    if (expiresMs !== null && expiresMs <= nowMs) {
        return {
            shouldSend: false,
            reason: 'token-expired',
            nextDueAt: null,
        }
    }
    if (input.inFlight === true) {
        return { shouldSend: false, reason: 'in-flight', nextDueAt: null }
    }
    const lastAttemptMs = input.lastAttemptAt?.getTime() ?? null
    if (
        lastAttemptMs !== null &&
        nowMs - lastAttemptMs < DEV_SESSION_KEEPALIVE_INTERVAL_MS
    ) {
        return {
            shouldSend: false,
            reason: 'waiting',
            nextDueAt: new Date(
                lastAttemptMs + DEV_SESSION_KEEPALIVE_INTERVAL_MS
            ).toISOString(),
        }
    }
    const heartbeatMs = parseTime(input.lastHeartbeatAt)
    if (
        heartbeatMs !== null &&
        nowMs - heartbeatMs < DEV_SESSION_KEEPALIVE_INTERVAL_MS
    ) {
        return {
            shouldSend: false,
            reason: 'waiting',
            nextDueAt: new Date(
                heartbeatMs + DEV_SESSION_KEEPALIVE_INTERVAL_MS
            ).toISOString(),
        }
    }
    return { shouldSend: true, reason: 'due', nextDueAt: null }
}

/** One-line status for the panel's Heartbeat/Keepalive row. */
export function keepaliveStatusText(decision: KeepaliveDecision): string {
    switch (decision.reason) {
        case 'due':
            return 'Sending heartbeat…'
        case 'in-flight':
            return 'Heartbeat in flight'
        case 'waiting':
            return decision.nextDueAt === null
                ? 'Keepalive scheduled'
                : `Keepalive scheduled · next ${decision.nextDueAt}`
        case 'no-session':
            return 'No live session'
        case 'not-live':
            return 'Session is not live'
        case 'no-token':
            return 'Paused: the one-time token is no longer held in this tab'
        case 'token-expired':
            return 'Paused: the one-time token has expired — start a new session'
    }
}
