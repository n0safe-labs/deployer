import { Effect, PubSub } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../../../core/runtime.errors'

import { TERMINAL_SESSION_IDLE_TIMEOUT_MS } from '../container-runtime-helpers/container-runtime-helpers'
import { TerminalSessionManager } from './docker-terminal-session-manager'

import type { TerminalSession } from '../container-runtime-helpers/container-runtime-helpers'

/** The manager's timer is the behaviour under test; a session stub is enough to drive it. */
const session = (): TerminalSession => ({
    sessionId: 'session-1',
    containerId: 'container-1',
    shell: 'sh',
    user: 'root',
    workingDir: '/',
    profiles: [],
    openedAt: new Date().toISOString(),
    engine: {} as never,
    events: Effect.runSync(PubSub.unbounded()),
    eventSequence: 0,
    eventHistory: [],
    stream: null,
    mode: 'stream',
    queue: Promise.resolve(),
    attachPromise: null,
    closed: false,
})

const arm = (manager: TerminalSessionManager, value: TerminalSession) => {
    ;(
        manager as unknown as {
            armIdleTimer: (session: TerminalSession) => void
            terminalSessions: Map<string, TerminalSession>
        }
    ).armIdleTimer(value)
}

describe('terminal idle timeout (CLUSTER-065)', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('closes a session after the idle window', () => {
        vi.useFakeTimers()
        const manager = new TerminalSessionManager()
        const value = session()
        ;(
            manager as unknown as {
                terminalSessions: Map<string, TerminalSession>
            }
        ).terminalSessions.set(value.sessionId, value)

        arm(manager, value)
        vi.advanceTimersByTime(TERMINAL_SESSION_IDLE_TIMEOUT_MS + 1)

        expect(value.closed).toBe(true)
        expect(value.eventHistory.at(-1)).toMatchObject({
            type: 'status',
            data: 'Session closed after inactivity',
        })
    })

    it('does not close a session that keeps producing activity', () => {
        vi.useFakeTimers()
        const manager = new TerminalSessionManager()
        const value = session()
        ;(
            manager as unknown as {
                terminalSessions: Map<string, TerminalSession>
            }
        ).terminalSessions.set(value.sessionId, value)

        arm(manager, value)
        vi.advanceTimersByTime(TERMINAL_SESSION_IDLE_TIMEOUT_MS - 1_000)
        arm(manager, value)
        vi.advanceTimersByTime(TERMINAL_SESSION_IDLE_TIMEOUT_MS - 1_000)

        expect(value.closed).toBe(false)
    })

    it('still refuses to write to a closed session', async () => {
        const manager = new TerminalSessionManager()
        const value = session()
        value.closed = true
        ;(
            manager as unknown as {
                terminalSessions: Map<string, TerminalSession>
            }
        ).terminalSessions.set(value.sessionId, value)

        await expect(
            manager.sendContainerTerminalInput({
                sessionId: value.sessionId,
                input: 'ls',
            })
        ).rejects.toBeInstanceOf(RuntimeNotFound)
    })

    it('refuses terminal resize typed when no docker-exec-resize handle exists, never faking success', async () => {
        const manager = new TerminalSessionManager()
        const value = session()
        value.stream = {
            write: vi.fn(),
            on: vi.fn(),
            destroy: vi.fn(),
        } as never
        ;(
            manager as unknown as {
                terminalSessions: Map<string, TerminalSession>
            }
        ).terminalSessions.set(value.sessionId, value)

        await expect(
            manager.resizeContainerTerminalSession({
                sessionId: value.sessionId,
                cols: 120,
                rows: 30,
            })
        ).rejects.toMatchObject({
            _tag: 'RuntimeInvalid',
            reason: expect.stringContaining('docker-exec-resize') as string,
        })
        await expect(
            manager.resizeContainerTerminalSession({
                sessionId: value.sessionId,
                cols: 120,
                rows: 30,
            })
        ).rejects.toMatchObject({
            reason: expect.stringContaining('Manual path') as string,
        })
    })

    it('resizes through a stream that really exposes resize or setWindow', async () => {
        const manager = new TerminalSessionManager()
        const value = session()
        const resize = vi.fn()
        value.stream = {
            write: vi.fn(),
            on: vi.fn(),
            destroy: vi.fn(),
            resize,
        } as never
        ;(
            manager as unknown as {
                terminalSessions: Map<string, TerminalSession>
            }
        ).terminalSessions.set(value.sessionId, value)

        await expect(
            manager.resizeContainerTerminalSession({
                sessionId: value.sessionId,
                cols: 100,
                rows: 40,
            })
        ).resolves.toMatchObject({ ok: true })
        expect(resize).toHaveBeenCalledWith({ cols: 100, rows: 40 })

        const setWindow = vi.fn()
        value.stream = {
            write: vi.fn(),
            on: vi.fn(),
            destroy: vi.fn(),
            setWindow,
        } as never
        await manager.resizeContainerTerminalSession({
            sessionId: value.sessionId,
            cols: 80,
            rows: 24,
        })
        expect(setWindow).toHaveBeenCalledWith(24, 80)

        await expect(
            manager.resizeContainerTerminalSession({
                sessionId: value.sessionId,
                cols: 1,
                rows: 24,
            })
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })
})
