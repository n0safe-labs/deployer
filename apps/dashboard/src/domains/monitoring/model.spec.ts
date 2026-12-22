import { describe, expect, it } from 'vitest'

import { heartbeatCopy } from './copy'
import {
    absoluteHeartbeatPingUrl,
    formatHeartbeatPing,
    formatHeartbeatTimelineEvent,
    heartbeatEventKindTone,
    heartbeatMonitorStateNote,
    heartbeatStateLabel,
    heartbeatStateTone,
    heartbeatStatusLabel,
    heartbeatStatusTone,
    heartbeatTiming,
    heartbeatTimingLabel,
} from './model'

const NOW = '2026-12-16T12:00:00.000Z'

const monitor = (overrides: Record<string, unknown> = {}) => ({
    id: '11111111-1111-4111-8111-111111111111',
    projectId: null,
    serviceId: null,
    name: 'Backup job',
    description: '',
    expectedIntervalSeconds: 60,
    graceSeconds: 30,
    state: 'healthy' as const,
    status: 'active' as const,
    pausedAt: null,
    revokedAt: null,
    lastPingAt: '2026-12-16T11:59:00.000Z',
    lastStateChangedAt: NOW,
    createdBy: null,
    updatedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

describe('heartbeat monitor model', () => {
    it('labels and tones unknown honestly instead of looking healthy', () => {
        expect(heartbeatStateLabel('unknown')).toBe(heartbeatCopy.stateUnknown)
        expect(heartbeatStateLabel('unknown')).not.toBe(
            heartbeatStateLabel('healthy')
        )
        expect(heartbeatStateTone('unknown')).toBe('idle')
        expect(heartbeatStateTone('healthy')).toBe('live')
        expect(heartbeatStateTone('late')).toBe('motion')
        expect(heartbeatStateTone('down')).toBe('fault')
        expect(heartbeatStatusLabel('active')).toBe(heartbeatCopy.statusActive)
        expect(heartbeatStatusTone('paused')).toBe('idle')
        expect(heartbeatStatusTone('revoked')).toBe('fault')
        expect(
            heartbeatMonitorStateNote(
                monitor({ state: 'unknown', lastPingAt: null })
            )
        ).toBe(heartbeatCopy.noPingYet)
    })

    it('computes grace boundaries and remaining seconds', () => {
        // Exactly at interval: still healthy, zero seconds to late.
        const atBoundary = monitor({ lastPingAt: '2026-12-16T11:59:00.000Z' })
        expect(heartbeatTiming(atBoundary, NOW)).toMatchObject({
            phase: 'healthy',
            healthyUntil: '2026-12-16T12:00:00.000Z',
            downAt: '2026-12-16T12:00:30.000Z',
            secondsUntilLate: 0,
            secondsUntilDown: 30,
        })
        // 1ms into grace is late.
        expect(
            heartbeatTiming(
                monitor({ lastPingAt: '2026-12-16T11:58:59.999Z' }),
                NOW
            )
        ).toMatchObject({ phase: 'late', secondsUntilLate: 0 })
        // Exactly at interval + grace is still late.
        expect(
            heartbeatTiming(
                monitor({ lastPingAt: '2026-12-16T11:58:30.000Z' }),
                NOW
            )
        ).toMatchObject({ phase: 'late', secondsUntilDown: 0 })
        // 1ms past grace is down.
        expect(
            heartbeatTiming(
                monitor({ lastPingAt: '2026-12-16T11:58:29.999Z' }),
                NOW
            )
        ).toMatchObject({ phase: 'down' })
        expect(heartbeatTiming(monitor(), NOW).phase).toBe('healthy')
        expect(heartbeatTimingLabel(monitor(), NOW)).toBe(
            heartbeatCopy.timingHealthy(0)
        )
    })

    it('keeps never-pinged and paused/revoked monitors without invented deadlines', () => {
        const never = monitor({ state: 'unknown', lastPingAt: null })
        expect(heartbeatTiming(never, NOW)).toEqual({
            phase: 'unknown',
            healthyUntil: null,
            downAt: null,
            secondsUntilLate: null,
            secondsUntilDown: null,
        })
        expect(heartbeatTimingLabel(never, NOW)).toBe(
            heartbeatCopy.timingUnknown
        )
        for (const status of ['paused', 'revoked'] as const) {
            const inactive = monitor({ status })
            expect(heartbeatTiming(inactive, NOW)).toEqual({
                phase: status,
                healthyUntil: null,
                downAt: null,
                secondsUntilLate: null,
                secondsUntilDown: null,
            })
        }
    })

    it('formats timeline events and ping rows through copy', () => {
        expect(
            formatHeartbeatTimelineEvent({
                kind: 'recovered',
                previousState: 'down',
                nextState: 'healthy',
                occurredAt: NOW,
            })
        ).toBe(
            heartbeatCopy.timelineLine(
                heartbeatCopy.eventRecovered,
                heartbeatCopy.stateDown,
                heartbeatCopy.stateHealthy,
                NOW
            )
        )
        expect(
            formatHeartbeatTimelineEvent({
                kind: 'created',
                previousState: null,
                nextState: 'unknown',
                occurredAt: NOW,
            })
        ).toContain(heartbeatCopy.timelineNone)
        expect(
            formatHeartbeatPing({
                receivedAt: NOW,
                source: '127.0.0.x',
                userAgent: null,
            })
        ).toContain(heartbeatCopy.historyUserAgentUnknown)
        expect(heartbeatEventKindTone('down')).toBe('fault')
        expect(heartbeatEventKindTone('recovered')).toBe('live')
    })

    it('builds an absolute ping URL without duplicating slashes', () => {
        expect(
            absoluteHeartbeatPingUrl(
                '/monitors/heartbeat/abc',
                'https://api.test/'
            )
        ).toBe('https://api.test/monitors/heartbeat/abc')
        expect(
            absoluteHeartbeatPingUrl(
                'https://public.test/monitors/heartbeat/abc',
                'https://api.test'
            )
        ).toBe('https://public.test/monitors/heartbeat/abc')
        expect(absoluteHeartbeatPingUrl('/monitors/heartbeat/abc', '')).toBe(
            '/monitors/heartbeat/abc'
        )
    })
})
