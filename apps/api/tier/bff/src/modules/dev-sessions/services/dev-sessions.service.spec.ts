import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DevSessionNotFoundError,
    DevSessionRefusedError,
} from '../dev-sessions.errors'
import {
    DevSessionsRuntimePort,
    type DevSessionsRuntimeClient,
} from '../dev-sessions.ports'

import { DevSessionsService } from './dev-sessions.service'

/**
 * The BFF dev-session seam: token discipline, secret stripping, refusal
 * passthrough and actor sourcing. The runtime is faked at the port; these
 * cases pin what the BFF must never do with a token or an actor claim.
 */
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const SESSION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function rawSession(overrides: Record<string, unknown> = {}) {
    return {
        id: SESSION_ID,
        serviceId: SERVICE_ID,
        projectId: 'project-1',
        environment: 'development',
        environmentSuffix: 'dev-abcd1234',
        imageTag: 'ghcr.io/acme/api-dev-dev-abcd1234',
        workloadRef: `wl-${SESSION_ID}`,
        state: 'running',
        subjectUserId: 'user-1',
        tokenId: 'tok-1',
        tokenExpiresAt: '2026-01-01T00:15:00.000Z',
        tokenRevokedAt: null,
        startedAt: '2026-01-01T00:00:00.000Z',
        lastHeartbeatAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2026-01-01T04:00:00.000Z',
        stoppedAt: null,
        stopReason: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        logTail: ['dev boot ok'],
        ...overrides,
    }
}

function rawCapability(overrides: Record<string, unknown> = {}) {
    return {
        serviceId: SERVICE_ID,
        environment: 'development',
        kind: 'development',
        enabled: true,
        allowDeployment: false,
        allowPreview: true,
        allowDevSession: true,
        enabledBy: 'admin-1',
        enabledAt: '2026-01-01T00:00:00.000Z',
        updatedBy: 'admin-1',
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function makeService(client: Partial<DevSessionsRuntimeClient> = {}) {
    const runtime: DevSessionsRuntimeClient = {
        start: vi.fn(() =>
            Effect.succeed({
                session: rawSession(),
                token: 'plain-once',
                tokenExpiresAt: '2026-01-01T00:15:00.000Z',
                alreadyRunning: false,
            })
        ),
        stop: vi.fn(() =>
            Effect.succeed({ session: rawSession({ state: 'stopped' }) })
        ),
        heartbeat: vi.fn(() =>
            Effect.succeed({
                session: rawSession(),
                tokenExpiresAt: '2026-01-01T00:20:00.000Z',
            })
        ),
        current: vi.fn(() => Effect.succeed({ session: rawSession() })),
        history: vi.fn(() =>
            Effect.succeed({
                session: rawSession(),
                events: [],
                commands: [],
            })
        ),
        getCapability: vi.fn(() =>
            Effect.succeed({ capability: rawCapability() })
        ),
        setCapability: vi.fn(() => Effect.succeed(rawCapability())),
        ...client,
    }
    const service = new DevSessionsService.live()
    const provide = <A>(
        effect: Effect.Effect<A, unknown, DevSessionsRuntimePort>
    ) => effect.pipe(Effect.provideService(DevSessionsRuntimePort, runtime))
    const run = <A>(
        effect: Effect.Effect<A, unknown, DevSessionsRuntimePort>
    ) => Effect.runPromise(provide(effect))
    const failure = async <A>(
        effect: Effect.Effect<A, unknown, DevSessionsRuntimePort>
    ) => {
        const exit = await Effect.runPromise(Effect.exit(provide(effect)))
        if (Exit.isSuccess(exit)) {
            throw new Error('expected failure, got success')
        }
        return Cause.squash(exit.cause)
    }
    return { service, runtime, run, failure }
}

describe('start', () => {
    it('returns the one-time token only here, and strips token/hash leaked inside the session', async () => {
        const { service, runtime, run } = makeService({
            start: vi.fn(() =>
                Effect.succeed({
                    session: rawSession({
                        token: 'leaked-token',
                        tokenHash: 'leaked-hash',
                    }),
                    token: 'plain-once',
                    tokenExpiresAt: '2026-01-01T00:15:00.000Z',
                    alreadyRunning: false,
                })
            ),
        })

        const answer = await run(service.start(SERVICE_ID, 'user-1'))

        expect(runtime.start).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            actor: 'user-1',
        })
        expect(answer.token).toBe('plain-once')
        expect(answer.alreadyRunning).toBe(false)
        expect(answer.session).not.toHaveProperty('token')
        expect(answer.session).not.toHaveProperty('tokenHash')
        expect(JSON.stringify(answer.session)).not.toContain('leaked')
        expect(answer.session.state).toBe('running')
    })

    it('passes a null token through when the runtime returns the live session', async () => {
        const { service, run } = makeService({
            start: vi.fn(() =>
                Effect.succeed({
                    session: rawSession(),
                    token: null,
                    tokenExpiresAt: '2026-01-01T00:15:00.000Z',
                    alreadyRunning: true,
                })
            ),
        })
        const answer = await run(service.start(SERVICE_ID, 'user-1'))
        expect(answer.token).toBeNull()
        expect(answer.alreadyRunning).toBe(true)
    })
})

describe('current / stop / heartbeat token discipline', () => {
    it('current strips token and tokenHash even when the runtime leaks them', async () => {
        const { service, run } = makeService({
            current: vi.fn(() =>
                Effect.succeed({
                    session: rawSession({
                        token: 'leaked-token',
                        tokenHash: 'leaked-hash',
                    }),
                })
            ),
        })
        const answer = await run(service.current(SERVICE_ID, 'user-1'))
        expect(answer.session?.id).toBe(SESSION_ID)
        expect(answer.capability?.allowDevSession).toBe(true)
        expect(JSON.stringify(answer)).not.toContain('leaked-token')
        expect(JSON.stringify(answer)).not.toContain('leaked-hash')
        expect(answer.session).not.toHaveProperty('token')
    })

    it('heartbeat forwards the presented token once and returns no token', async () => {
        const { service, runtime, run } = makeService()
        const answer = await run(
            service.heartbeat(SESSION_ID, 'presented-token', 'user-1')
        )
        expect(runtime.heartbeat).toHaveBeenCalledWith({
            sessionId: SESSION_ID,
            token: 'presented-token',
            actor: 'user-1',
        })
        expect(answer).not.toHaveProperty('token')
        expect(Object.keys(answer).sort()).toEqual([
            'session',
            'tokenExpiresAt',
        ])
        expect(JSON.stringify(answer)).not.toContain('presented-token')
    })

    it('stop returns the stripped public session', async () => {
        const { service, run } = makeService({
            stop: vi.fn(() =>
                Effect.succeed({
                    session: rawSession({
                        state: 'stopped',
                        token: 'leaked-token',
                        tokenHash: 'leaked-hash',
                    }),
                })
            ),
        })
        const answer = await run(service.stop(SERVICE_ID, 'user-1'))
        expect(answer.state).toBe('stopped')
        expect(JSON.stringify(answer)).not.toContain('leaked')
    })
})

describe('history', () => {
    it('forwards the actor separately, maps the timeline and strips token material', async () => {
        const { service, runtime, run } = makeService({
            history: vi.fn(() =>
                Effect.succeed({
                    session: rawSession({
                        token: 'leaked-token',
                        tokenHash: 'leaked-hash',
                    }),
                    events: [
                        {
                            id: 'evt-1',
                            sessionId: SESSION_ID,
                            eventType: 'command',
                            actor: 'user-1',
                            reason: null,
                            at: '2026-01-01T00:00:01.000Z',
                            metadata: {
                                command: 'echo --token=[REDACTED]',
                                tokenHash: 'leaked-hash',
                            },
                        },
                    ],
                    commands: [
                        {
                            id: 'evt-1',
                            sessionId: SESSION_ID,
                            command: 'echo --token=[REDACTED]',
                            exitCode: 0,
                            at: '2026-01-01T00:00:01.000Z',
                        },
                    ],
                })
            ),
        })

        const answer = await run(
            service.history(SERVICE_ID, SESSION_ID, 'user-1', 50)
        )
        expect(runtime.history).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            sessionId: SESSION_ID,
            actor: 'user-1',
            limit: 50,
        })
        expect(answer.session.id).toBe(SESSION_ID)
        expect(answer.events).toHaveLength(1)
        expect(answer.events[0]?.metadata).toEqual({
            command: 'echo --token=[REDACTED]',
        })
        expect(answer.commands).toEqual([
            {
                id: 'evt-1',
                sessionId: SESSION_ID,
                command: 'echo --token=[REDACTED]',
                exitCode: 0,
                at: '2026-01-01T00:00:01.000Z',
            },
        ])
        expect(JSON.stringify(answer)).not.toContain('leaked-token')
        expect(JSON.stringify(answer)).not.toContain('leaked-hash')
    })

    it('preserves a runtime history refusal through the mapper', async () => {
        const refusal = Object.assign(new Error('not found'), {
            code: 'dev_session_not_found',
            reason: `Dev session '${SESSION_ID}' was not found.`,
        })
        const { service, failure } = makeService({
            history: vi.fn(() => Effect.fail(refusal)),
        })
        const error = await failure(
            service.history(SERVICE_ID, SESSION_ID, 'user-1')
        )
        expect(error).toBeInstanceOf(DevSessionNotFoundError)
        expect((error as DevSessionNotFoundError).code).toBe(
            'dev_session_not_found'
        )
    })
})

describe('refusal passthrough', () => {
    it('preserves code and reason for a runtime dev-session refusal', async () => {
        const refusal = Object.assign(new Error('conflict'), {
            _tag: 'DevSessionRefused',
            code: 'development_not_enabled',
            reason: 'Development is not enabled for this service.',
        })
        const { service, failure } = makeService({
            start: vi.fn(() => Effect.fail(refusal)),
        })
        const error = await failure(service.start(SERVICE_ID, 'user-1'))
        expect(error).toBeInstanceOf(DevSessionRefusedError)
        expect((error as DevSessionRefusedError).code).toBe(
            'development_not_enabled'
        )
        expect((error as DevSessionRefusedError).reason).toBe(
            'Development is not enabled for this service.'
        )
    })

    it('maps *_not_found codes to the not-found error class', async () => {
        const refusal = Object.assign(new Error('not found'), {
            code: 'dev_session_not_found',
            reason: `Dev session '${SESSION_ID}' was not found.`,
        })
        const { service, failure } = makeService({
            heartbeat: vi.fn(() => Effect.fail(refusal)),
        })
        const error = await failure(
            service.heartbeat(SESSION_ID, 'token-1', 'user-1')
        )
        expect(error).toBeInstanceOf(DevSessionNotFoundError)
        expect((error as DevSessionNotFoundError).code).toBe(
            'dev_session_not_found'
        )
    })

    it('finds a refusal code nested in an oRPC-style error payload', async () => {
        const refusal = Object.assign(new Error('FORBIDDEN'), {
            code: 'FORBIDDEN',
            data: {
                code: 'dev_sessions_unsupported',
                reason: 'dev_sessions_unsupported: no exec path. Manual path: run locally.',
            },
        })
        const { service, failure } = makeService({
            start: vi.fn(() => Effect.fail(refusal)),
        })
        const error = await failure(service.start(SERVICE_ID, 'user-1'))
        expect(error).toBeInstanceOf(DevSessionRefusedError)
        expect((error as DevSessionRefusedError).code).toBe(
            'dev_sessions_unsupported'
        )
        expect((error as DevSessionRefusedError).reason).toContain(
            'Manual path'
        )
    })

    it('fails unknown errors unchanged instead of inventing a code', async () => {
        const boom = new Error('boom')
        const { service, failure } = makeService({
            start: vi.fn(() => Effect.fail(boom)),
        })
        const error = await failure(service.start(SERVICE_ID, 'user-1'))
        expect(error).toBe(boom)
    })
})

describe('actor sourcing', () => {
    it('setCapability takes the actor from the argument, never from the input object', async () => {
        const setCapability = vi.fn(() => Effect.succeed(rawCapability()))
        const { service, run } = makeService({ setCapability })
        const spoofed = {
            serviceId: SERVICE_ID,
            environment: 'development',
            kind: 'development',
            enabled: true,
            allowDeployment: false,
            allowPreview: true,
            allowDevSession: true,
            // A body smuggling these must be ignored entirely.
            actor: 'spoofed-user',
            updatedBy: 'spoofed-user',
        }
        const answer = await run(
            service.setCapability(spoofed as never, 'real-session-user')
        )
        expect(setCapability).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            environment: 'development',
            kind: 'development',
            enabled: true,
            allowDeployment: false,
            allowPreview: true,
            allowDevSession: true,
            actor: 'real-session-user',
        })
        expect(answer.updatedBy).toBe('admin-1')
    })
})
