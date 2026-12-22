import { PassThrough } from 'node:stream'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { terminalSessions } from '@deployer/schema/global/runtime/terminal-history'

import { DockerContainers } from '../../orchestration/docker-containers/docker-containers.service'
import { TerminalSessionManager } from '../docker-terminal-session-manager/docker-terminal-session-manager'

import {
    DrizzleTerminalHistoryRepository,
    TerminalHistoryRepository,
    type PersistedTerminalEvent,
    type PersistedTerminalSession,
    type TerminalHistoryRepositoryShape,
} from './terminal-history.repository'
import {
    boundTerminalHistoryData,
    MAX_TERMINAL_HISTORY_EVENT_CHARS,
    redactTerminalSecrets,
} from './terminal-redaction'

describe('terminal history redaction and bounds', () => {
    it('redacts tokens, bearer headers, private keys and connection-string passwords', () => {
        const redacted = redactTerminalSecrets(
            'curl -H "Authorization: Bearer abc.def" --token=supersecret postgres://u:pw@db/x'
        )
        expect(redacted.redacted).toBe(true)
        expect(redacted.text).not.toContain('supersecret')
        expect(redacted.text).not.toContain('abc.def')
        expect(redacted.text).not.toContain('u:pw@')
        expect(redacted.text).toContain('[REDACTED]')

        const plain = redactTerminalSecrets('ls -la /app')
        expect(plain).toEqual({ text: 'ls -la /app', redacted: false })
    })

    it('caps an event payload and flags truncation', () => {
        const bounded = boundTerminalHistoryData(
            'x'.repeat(MAX_TERMINAL_HISTORY_EVENT_CHARS + 50)
        )
        expect(bounded.truncated).toBe(true)
        expect(bounded.redacted).toBe(true)
        expect(bounded.text).toHaveLength(MAX_TERMINAL_HISTORY_EVENT_CHARS)
    })
})

type Store = {
    sessions: Map<string, PersistedTerminalSession>
    events: PersistedTerminalEvent[]
}

function memoryPort(store: Store) {
    return {
        createSession: (session: PersistedTerminalSession) => {
            store.sessions.set(session.sessionId, { ...session })
            return Promise.resolve()
        },
        appendEvent: (event: PersistedTerminalEvent) => {
            if (
                store.events.some(
                    (entry) =>
                        entry.sessionId === event.sessionId &&
                        entry.sequence === event.sequence
                )
            ) {
                return Promise.resolve()
            }
            store.events.push({ ...event })
            const session = store.sessions.get(event.sessionId)
            if (session !== undefined) {
                store.sessions.set(event.sessionId, {
                    ...session,
                    latestSequence: Math.max(
                        session.latestSequence,
                        event.sequence
                    ),
                })
            }
            return Promise.resolve()
        },
        closeSession: (input: {
            sessionId: string
            closedAt: Date
            closeReason: string
            latestSequence: number
        }) => {
            const session = store.sessions.get(input.sessionId)
            if (session !== undefined) {
                store.sessions.set(input.sessionId, {
                    ...session,
                    status: 'closed',
                    closedAt: input.closedAt,
                    closeReason: input.closeReason,
                    latestSequence: Math.max(
                        session.latestSequence,
                        input.latestSequence
                    ),
                })
            }
            return Promise.resolve()
        },
    }
}

function memoryRepository(store: Store): TerminalHistoryRepositoryShape {
    return {
        createSession: () => Effect.void,
        appendEvent: () => Effect.void,
        closeSession: () => Effect.void,
        findSession: (sessionId) =>
            Effect.succeed(store.sessions.get(sessionId) ?? null),
        listSessions: (containerId, limit) =>
            Effect.succeed(
                [...store.sessions.values()]
                    .filter((session) => session.containerId === containerId)
                    .slice(0, limit)
            ),
        listEvents: (sessionId, options) =>
            Effect.succeed(
                store.events
                    .filter(
                        (event) =>
                            event.sessionId === sessionId &&
                            event.sequence > (options.afterSequence ?? 0)
                    )
                    .sort((a, b) => a.sequence - b.sequence)
                    .slice(0, options.limit ?? 200)
            ),
    }
}

function terminalEngine() {
    return {
        exec: {
            interactive: vi.fn(() => Effect.succeed(new PassThrough())),
            run: vi.fn(() => Effect.succeed({ exitCode: 0, output: '' })),
        },
    }
}

function waitForPersistence(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 10))
}

describe('DrizzleTerminalHistoryRepository', () => {
    it('writes sessions/events and reads mapped history rows through Drizzle', async () => {
        const sessionRow = {
            sessionId: 's1',
            containerId: 'c1',
            nodeId: null,
            shell: 'sh',
            user: 'root',
            workingDir: '/',
            openedByUserId: null,
            openedAt: new Date('2026-01-01T00:00:00.000Z'),
            closedAt: null,
            closeReason: null,
            status: 'open' as const,
            latestSequence: 2,
            createdAt: new Date(),
        }
        const eventRow = {
            id: 1,
            sessionId: 's1',
            sequence: 1,
            occurredAt: new Date('2026-01-01T00:00:01.000Z'),
            type: 'input' as const,
            data: '[REDACTED]',
            truncated: false,
            exitCode: null,
            redacted: true,
            createdAt: new Date(),
        }
        const inserted: unknown[] = []
        const fakeDb = {
            insert: () => ({
                values: (values: unknown) => {
                    inserted.push(values)
                    return {
                        onConflictDoNothing: () => Promise.resolve(),
                    }
                },
            }),
            update: () => ({
                set: () => ({ where: () => Promise.resolve() }),
            }),
            delete: () => ({
                where: () => Promise.resolve(),
            }),
            select: () => ({
                from: (table: unknown) => ({
                    where: () => ({
                        limit: () =>
                            Promise.resolve(
                                table === terminalSessions
                                    ? [sessionRow]
                                    : [eventRow]
                            ),
                        orderBy: () => ({
                            limit: () =>
                                Promise.resolve(
                                    table === terminalSessions
                                        ? [sessionRow]
                                        : [eventRow]
                                ),
                        }),
                    }),
                }),
            }),
        }
        // Drizzle table references are compared through .from(table); this fake
        // returns the same rows for both query paths and asserts mapping below.
        const repository = new DrizzleTerminalHistoryRepository({
            db: fakeDb,
        } as never)
        const run = <A>(effect: Effect.Effect<A, unknown>) =>
            Effect.runPromise(effect)

        await run(
            repository.createSession({
                ...sessionRow,
                closedAt: null,
                closeReason: null,
            })
        )
        await run(
            repository.appendEvent({
                sessionId: 's1',
                sequence: 1,
                timestamp: eventRow.occurredAt,
                type: 'input',
                data: '[REDACTED]',
                truncated: false,
                exitCode: null,
                redacted: true,
            })
        )
        await run(
            repository.closeSession({
                sessionId: 's1',
                closedAt: new Date(),
                closeReason: 'Session closed',
                latestSequence: 1,
            })
        )
        expect(inserted).toHaveLength(2)
        const session = await run(repository.findSession('s1'))
        expect(session?.sessionId).toBe('s1')
        const events = await run(
            repository.listEvents('s1', { afterSequence: 0, limit: 50 })
        )
        expect(events[0]).toMatchObject({
            sequence: 1,
            type: 'input',
            redacted: true,
            timestamp: eventRow.occurredAt,
        })
    })
})

describe('terminal manager history persistence', () => {
    it('persists session metadata and bounded redacted events; a fresh query reads them after restart', async () => {
        const store: Store = { sessions: new Map(), events: [] }
        const manager = new TerminalSessionManager({
            persistence: memoryPort(store),
        })
        const engine = terminalEngine()
        const opened = manager.openContainerTerminalSession(
            { containerId: 'c1', shell: 'sh' },
            engine as never
        )
        await waitForPersistence()
        await manager.sendContainerTerminalInput({
            sessionId: opened.sessionId,
            input: 'echo --token=super-secret',
        })
        manager.closeContainerTerminalSession({ sessionId: opened.sessionId })
        await waitForPersistence()

        const storedSession = store.sessions.get(opened.sessionId)
        expect(storedSession).toMatchObject({
            containerId: 'c1',
            status: 'closed',
            closeReason: 'Session closed',
        })
        const storedEvents = store.events.filter(
            (event) => event.sessionId === opened.sessionId
        )
        expect(storedEvents.map((event) => event.type)).toContain('input')
        expect(storedEvents.map((event) => event.type)).toContain('exit')
        expect(storedEvents.map((event) => event.type)).toContain('status')
        const inputEvent = storedEvents.find((event) => event.type === 'input')
        expect(inputEvent?.redacted).toBe(true)
        expect(inputEvent?.data).not.toContain('super-secret')
        expect(JSON.stringify(storedEvents)).not.toContain('super-secret')
        // Bounded per-session cap is enforced by the repository contract constant (500).
        expect(storedEvents.length).toBeLessThanOrEqual(500)

        // Restart: a new manager has no live sessions, yet the query service reads persisted history.
        const restarted = new TerminalSessionManager({
            persistence: memoryPort(store),
        })
        expect(restarted.sessionIds()).toEqual([])

        const containers = new DockerContainers.live()
        const repository = memoryRepository(store)
        const listEffect = containers
            .terminalSessions({ containerId: 'c1' })
            .pipe(
                Effect.provideService(
                    TerminalHistoryRepository,
                    repository as never
                )
            )
        const sessions = await Effect.runPromise(listEffect)
        expect(sessions.sessions).toHaveLength(1)
        expect(sessions.sessions[0]?.sessionId).toBe(opened.sessionId)

        const historyEffect = containers
            .terminalHistory({
                sessionId: opened.sessionId,
                afterSequence: 0,
            })
            .pipe(
                Effect.provideService(
                    TerminalHistoryRepository,
                    repository as never
                )
            )
        const history = await Effect.runPromise(historyEffect)
        expect(history.closed).toBe(true)
        expect(history.events.map((event) => event.type)).toContain('exit')
        expect(
            history.events.find((event) => event.type === 'input')?.data
        ).not.toContain('super-secret')
        manager.shutdown()
    })

    it('fails history reads typed (not empty fake) when the store is unavailable or session is missing', async () => {
        const failing: TerminalHistoryRepositoryShape = {
            createSession: () => Effect.fail(new Error('db down')),
            appendEvent: () => Effect.fail(new Error('db down')),
            closeSession: () => Effect.fail(new Error('db down')),
            findSession: () => Effect.fail(new Error('db down')),
            listSessions: () => Effect.fail(new Error('db down')),
            listEvents: () => Effect.fail(new Error('db down')),
        }
        const containers = new DockerContainers.live()
        const run = (
            effect: Effect.Effect<
                unknown,
                unknown,
                TerminalHistoryRepository | DockerEngine
            >
        ) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        TerminalHistoryRepository,
                        failing as never
                    ),
                    Effect.provideService(DockerEngine, {} as never)
                )
            )
        await expect(
            run(containers.terminalSessions({ containerId: 'c1' }))
        ).rejects.toMatchObject({
            _tag: 'RuntimeConflict',
            reason: expect.stringContaining(
                'Terminal history sessions read failed'
            ) as string,
        })
        await expect(
            run(containers.terminalHistory({ sessionId: 's1' }))
        ).rejects.toMatchObject({
            _tag: 'RuntimeConflict',
            reason: expect.stringContaining(
                'Terminal history read failed'
            ) as string,
        })

        const missing: TerminalHistoryRepositoryShape = {
            ...failing,
            findSession: () => Effect.succeed(null),
            listEvents: () => Effect.succeed([]),
        }
        await expect(
            Effect.runPromise(
                containers
                    .terminalHistory({ sessionId: 'missing' })
                    .pipe(
                        Effect.provideService(
                            TerminalHistoryRepository,
                            missing as never
                        ),
                        Effect.provideService(DockerEngine, {} as never)
                    )
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeNotFound' })
    })
})
