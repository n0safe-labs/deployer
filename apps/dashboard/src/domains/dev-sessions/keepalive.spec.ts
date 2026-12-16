import { describe, expect, it } from 'vitest'

import {
    DEV_SESSION_KEEPALIVE_INTERVAL_MS,
    devSessionKeepaliveDecision,
    keepaliveStatusText,
} from './keepalive'

const NOW = new Date('2026-12-13T12:00:00.000Z')
const base = {
    sessionId: 's1',
    state: 'running' as const,
    token: 'one-time-token',
    tokenExpiresAt: '2026-12-13T12:15:00.000Z',
    lastHeartbeatAt: '2026-12-13T11:59:00.000Z',
    now: NOW,
}

describe('dev session keepalive scheduling', () => {
    it('stays inside the runtime heartbeat timeout window (90s)', () => {
        expect(DEV_SESSION_KEEPALIVE_INTERVAL_MS).toBe(30_000)
        expect(DEV_SESSION_KEEPALIVE_INTERVAL_MS).toBeLessThan(90_000)
    })

    it('sends when live with a held token and the cadence elapsed', () => {
        expect(devSessionKeepaliveDecision(base)).toEqual({
            shouldSend: true,
            reason: 'due',
            nextDueAt: null,
        })
    })

    it('pauses without a session, a live state, a token, or when the token expired', () => {
        expect(
            devSessionKeepaliveDecision({ ...base, sessionId: null }).reason
        ).toBe('no-session')
        expect(
            devSessionKeepaliveDecision({ ...base, state: 'stopped' }).reason
        ).toBe('not-live')
        expect(
            devSessionKeepaliveDecision({ ...base, token: null }).reason
        ).toBe('no-token')
        expect(
            devSessionKeepaliveDecision({
                ...base,
                tokenExpiresAt: NOW.toISOString(),
            }).reason
        ).toBe('token-expired')
    })

    it('waits while a heartbeat is in flight or inside the cadence window', () => {
        expect(
            devSessionKeepaliveDecision({ ...base, inFlight: true }).reason
        ).toBe('in-flight')
        const waitingAttempt = devSessionKeepaliveDecision({
            ...base,
            now: new Date(NOW.getTime() + 1_000),
            lastAttemptAt: new Date(NOW.getTime() - 1_000),
        })
        expect(waitingAttempt.shouldSend).toBe(false)
        expect(waitingAttempt.reason).toBe('waiting')
        const waitingHeartbeat = devSessionKeepaliveDecision({
            ...base,
            lastHeartbeatAt: new Date(NOW.getTime() - 10_000).toISOString(),
        })
        expect(waitingHeartbeat.shouldSend).toBe(false)
        expect(waitingHeartbeat.reason).toBe('waiting')
        expect(waitingHeartbeat.nextDueAt).not.toBeNull()
    })

    it('explains paused status honestly for the panel', () => {
        expect(
            keepaliveStatusText(
                devSessionKeepaliveDecision({ ...base, token: null })
            )
        ).toContain('Paused')
        expect(
            keepaliveStatusText(
                devSessionKeepaliveDecision({
                    ...base,
                    tokenExpiresAt: NOW.toISOString(),
                })
            )
        ).toContain('expired')
    })
})
