import { describe, expect, it } from 'vitest'

import {
    HEARTBEAT_EVENT_DETAIL_MAX_BYTES,
    HEARTBEAT_PING_HISTORY_CAP,
    HEARTBEAT_PING_RATE_LIMIT,
    HEARTBEAT_PING_RATE_WINDOW_MS,
    evaluateHeartbeatState,
    generateHeartbeatPingToken,
    hashHeartbeatPingToken,
    heartbeatPingUrl,
    heartbeatTokenHashMatches,
    isHeartbeatPingRateLimited,
    isHeartbeatPingTokenShape,
    recoveryAfterPing,
    sanitizeHeartbeatPingSource,
    sanitizeHeartbeatPingUserAgent,
    validateHeartbeatMonitorValues,
} from './heartbeat.rules'

const LAST_PING = new Date('2026-12-16T12:00:00.000Z')
const SHAPE = {
    status: 'active' as const,
    state: 'healthy' as const,
    lastPingAt: LAST_PING,
    expectedIntervalSeconds: 60,
    graceSeconds: 30,
}

const at = (offsetMs: number) => new Date(LAST_PING.getTime() + offsetMs)

describe('heartbeat state machine boundaries', () => {
    it('treats exactly interval as healthy and states beyond it per grace', () => {
        expect(evaluateHeartbeatState(SHAPE, at(60_000))).toEqual({
            nextState: 'healthy',
            changed: false,
            transitionKind: null,
            action: 'within_interval',
            ageMs: 60_000,
        })

        const firstLate = evaluateHeartbeatState(SHAPE, at(60_001))
        expect(firstLate).toMatchObject({
            nextState: 'late',
            changed: true,
            transitionKind: 'late',
            action: 'within_grace',
            ageMs: 60_001,
        })

        expect(evaluateHeartbeatState(SHAPE, at(90_000))).toMatchObject({
            nextState: 'late',
            changed: true,
            transitionKind: 'late',
            action: 'within_grace',
        })

        expect(evaluateHeartbeatState(SHAPE, at(90_001))).toMatchObject({
            nextState: 'down',
            changed: true,
            transitionKind: 'down',
            action: 'past_grace',
        })
    })

    it('does not emit a transition when already late or down', () => {
        expect(
            evaluateHeartbeatState({ ...SHAPE, state: 'late' }, at(70_000))
        ).toMatchObject({
            nextState: 'late',
            changed: false,
            transitionKind: null,
        })
        expect(
            evaluateHeartbeatState({ ...SHAPE, state: 'down' }, at(120_000))
        ).toMatchObject({
            nextState: 'down',
            changed: false,
            transitionKind: null,
        })
    })

    it('keeps a never-pinged monitor unknown forever', () => {
        const never = { ...SHAPE, state: 'unknown' as const, lastPingAt: null }
        for (const now of [at(0), at(60_000), at(90_001), at(10_000_000)]) {
            expect(evaluateHeartbeatState(never, now)).toEqual({
                nextState: 'unknown',
                changed: false,
                transitionKind: null,
                action: 'never_pinged',
                ageMs: null,
            })
        }
    })

    it('skips paused and revoked monitors without transitioning', () => {
        for (const status of ['paused', 'revoked'] as const) {
            expect(
                evaluateHeartbeatState({ ...SHAPE, status }, at(10_000_000))
            ).toEqual({
                nextState: 'healthy',
                changed: false,
                transitionKind: null,
                action: 'skip_inactive',
                ageMs: null,
            })
        }
    })

    it('recovers from late/down on ping and records a ping from unknown/healthy', () => {
        expect(recoveryAfterPing('late')).toEqual({
            nextState: 'healthy',
            eventKind: 'recovered',
            recovered: true,
        })
        expect(recoveryAfterPing('down')).toEqual({
            nextState: 'healthy',
            eventKind: 'recovered',
            recovered: true,
        })
        expect(recoveryAfterPing('unknown')).toEqual({
            nextState: 'healthy',
            eventKind: 'ping',
            recovered: false,
        })
        expect(recoveryAfterPing('healthy')).toEqual({
            nextState: 'healthy',
            eventKind: 'ping',
            recovered: false,
        })
    })

    it('enforces the persisted ping throttle threshold at 120 pings per window', () => {
        expect(isHeartbeatPingRateLimited(0)).toBe(false)
        expect(isHeartbeatPingRateLimited(119)).toBe(false)
        expect(isHeartbeatPingRateLimited(120)).toBe(true)
        expect(isHeartbeatPingRateLimited(121)).toBe(true)
        expect(HEARTBEAT_PING_RATE_LIMIT).toBe(120)
        expect(HEARTBEAT_PING_RATE_WINDOW_MS).toBe(60_000)
        expect(HEARTBEAT_PING_HISTORY_CAP).toBe(500)
        expect(HEARTBEAT_EVENT_DETAIL_MAX_BYTES).toBe(4_096)
    })

    it('clamps a future ping timestamp to zero age', () => {
        expect(
            evaluateHeartbeatState(SHAPE, new Date(LAST_PING.getTime() - 5_000))
        ).toMatchObject({ nextState: 'healthy', ageMs: 0, changed: false })
    })
})

describe('heartbeat input validation', () => {
    it('accepts bounds and refuses invalid interval/grace/name', () => {
        expect(
            validateHeartbeatMonitorValues({
                name: 'Backup',
                description: '',
                expectedIntervalSeconds: 1,
                graceSeconds: 0,
            })
        ).toBeNull()
        expect(
            validateHeartbeatMonitorValues({
                name: 'Backup',
                expectedIntervalSeconds: 86_400,
                graceSeconds: 86_400,
            })
        ).toBeNull()
        expect(
            validateHeartbeatMonitorValues({
                name: '   ',
                expectedIntervalSeconds: 60,
                graceSeconds: 0,
            })?.field
        ).toBe('name')
        expect(
            validateHeartbeatMonitorValues({
                name: 'Backup',
                expectedIntervalSeconds: 0,
                graceSeconds: 0,
            })?.field
        ).toBe('expectedIntervalSeconds')
        expect(
            validateHeartbeatMonitorValues({
                name: 'Backup',
                expectedIntervalSeconds: 60,
                graceSeconds: -1,
            })?.field
        ).toBe('graceSeconds')
        expect(
            validateHeartbeatMonitorValues({
                name: 'Backup',
                description: 'x'.repeat(4_001),
                expectedIntervalSeconds: 60,
                graceSeconds: 0,
            })?.field
        ).toBe('description')
    })
})

describe('heartbeat ping token helpers', () => {
    it('generates 32-byte base64url tokens and stores only their sha256 hex', () => {
        const token = generateHeartbeatPingToken()
        expect(token).toHaveLength(43)
        expect(isHeartbeatPingTokenShape(token)).toBe(true)
        const hash = hashHeartbeatPingToken(token)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(hash).not.toContain(token)
        expect(hashHeartbeatPingToken(token)).toBe(hash)
        expect(heartbeatPingUrl(token)).toBe(`/monitors/heartbeat/${token}`)
    })

    it('refuses malformed or oversized tokens before lookup', () => {
        expect(isHeartbeatPingTokenShape('short')).toBe(false)
        expect(isHeartbeatPingTokenShape('a'.repeat(129))).toBe(false)
        expect(isHeartbeatPingTokenShape('a'.repeat(42) + '!')).toBe(false)
        expect(isHeartbeatPingTokenShape('a'.repeat(43))).toBe(true)
    })

    it('compares hashes in constant time and rejects malformed digests', () => {
        const token = generateHeartbeatPingToken()
        const hash = hashHeartbeatPingToken(token)
        expect(heartbeatTokenHashMatches(hash, hash)).toBe(true)
        expect(
            heartbeatTokenHashMatches(hash, hashHeartbeatPingToken(token + 'x'))
        ).toBe(false)
        expect(heartbeatTokenHashMatches('not-hex', hash)).toBe(false)
        expect(heartbeatTokenHashMatches(hash, 'abc')).toBe(false)
    })

    it('sanitizes ping source and user agent to bounded redacted values', () => {
        expect(sanitizeHeartbeatPingSource('127.0.0.1')).toBe('127.0.0.x')
        expect(sanitizeHeartbeatPingSource('::ffff:10.1.2.3')).toBe('10.1.2.x')
        expect(sanitizeHeartbeatPingSource('2001:db8::1')).toBe(
            '2001:db8::redacted'
        )
        expect(sanitizeHeartbeatPingSource('  ')).toBeNull()
        expect(sanitizeHeartbeatPingSource(null)).toBeNull()
        expect(sanitizeHeartbeatPingSource('x'.repeat(500))).toHaveLength(64)
        expect(sanitizeHeartbeatPingUserAgent('curl/8.0\nInjected\u0000')).toBe(
            'curl/8.0 Injected'
        )
        expect(sanitizeHeartbeatPingUserAgent('x'.repeat(800))).toHaveLength(
            500
        )
        expect(sanitizeHeartbeatPingUserAgent('  ')).toBeNull()
    })
})
