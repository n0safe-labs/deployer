import { describe, expect, it } from 'vitest'

import {
    clearReveal,
    emptyRevealState,
    isAlreadyRunningReveal,
    revealFromStartResult,
    revealOnSessionChange,
    visibleRevealToken,
} from './reveal'

import type { DevSession } from './types'

function session(id: string): DevSession {
    return {
        id,
        serviceId: 'svc-1',
        projectId: 'proj-1',
        environment: 'development',
        environmentSuffix: 'dev-abc123',
        imageTag: 'app:dev-abc123',
        workloadRef: 'swarm/dev-abc123',
        state: 'running',
        subjectUserId: 'user-1',
        tokenId: 'tok-1',
        tokenExpiresAt: '2026-12-13T13:00:00.000Z',
        startedAt: '2026-12-13T11:00:00.000Z',
        lastHeartbeatAt: null,
        expiresAt: '2026-12-13T13:00:00.000Z',
        stoppedAt: null,
        stopReason: null,
        createdAt: '2026-12-13T11:00:00.000Z',
        updatedAt: '2026-12-13T11:00:00.000Z',
        logTail: [],
    }
}

describe('revealFromStartResult', () => {
    it('installs the one-time token for its session', () => {
        const state = revealFromStartResult({
            session: session('devsess-1'),
            token: 'one-time-token',
            alreadyRunning: false,
        })
        expect(state.token).toBe('one-time-token')
        expect(state.sessionId).toBe('devsess-1')
        expect(visibleRevealToken(state, 'devsess-1')).toBe('one-time-token')
    })

    it('stores no token when the session was already running', () => {
        const state = revealFromStartResult({
            session: session('devsess-1'),
            token: null,
            alreadyRunning: true,
        })
        expect(state.token).toBeNull()
        expect(isAlreadyRunningReveal(state, 'devsess-1')).toBe(true)
        expect(isAlreadyRunningReveal(state, 'devsess-2')).toBe(false)
    })

    it('never installs a token for an already-running session', () => {
        const state = revealFromStartResult({
            session: session('devsess-1'),
            token: 'stale-token',
            alreadyRunning: true,
        })
        expect(state.token).toBeNull()
    })
})

describe('clearing the reveal', () => {
    it('clears on dismiss', () => {
        const shown = revealFromStartResult({
            session: session('devsess-1'),
            token: 'one-time-token',
            alreadyRunning: false,
        })
        const cleared = clearReveal(shown)
        expect(cleared).toEqual(emptyRevealState())
        expect(visibleRevealToken(cleared, 'devsess-1')).toBeNull()
    })

    it('clears when the session on screen changes', () => {
        const shown = revealFromStartResult({
            session: session('devsess-1'),
            token: 'one-time-token',
            alreadyRunning: false,
        })
        expect(revealOnSessionChange(shown, 'devsess-2')).toEqual(
            emptyRevealState()
        )
        expect(revealOnSessionChange(shown, null)).toEqual(emptyRevealState())
    })

    it('clears the already-running note when the session changes', () => {
        const noted = revealFromStartResult({
            session: session('devsess-1'),
            token: null,
            alreadyRunning: true,
        })
        expect(
            isAlreadyRunningReveal(revealOnSessionChange(noted, null), null)
        ).toBe(false)
    })

    it('keeps the reveal while the same session is on screen', () => {
        const shown = revealFromStartResult({
            session: session('devsess-1'),
            token: 'one-time-token',
            alreadyRunning: false,
        })
        expect(revealOnSessionChange(shown, 'devsess-1')).toBe(shown)
        expect(visibleRevealToken(shown, 'devsess-1')).toBe('one-time-token')
    })

    it('does not show a token bound to another session', () => {
        const shown = revealFromStartResult({
            session: session('devsess-1'),
            token: 'one-time-token',
            alreadyRunning: false,
        })
        expect(visibleRevealToken(shown, 'devsess-2')).toBeNull()
        expect(visibleRevealToken(shown, null)).toBeNull()
    })
})
