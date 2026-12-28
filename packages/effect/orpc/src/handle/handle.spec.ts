import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    Correlation,
    CurrentActor,
    domainError,
} from '@n0safe-labs/effect-core'

import {
    describeCause,
    handle,
    isExpectedDownstreamCause,
} from './handle'
import {
    actorFromContext,
    correlationFromContext,
    provideRequest,
} from '../request-context'

class Missing extends domainError('Missing', 'not_found')() {}

const headers = (map: Record<string, string>) => ({
    get: (name: string) => map[name] ?? null,
})
const run = <A, E>(effect: Effect.Effect<A, E, Correlation>) =>
    Effect.runPromise(
        Effect.flip(
            effect.pipe(Effect.provideService(Correlation, { id: 'cid-1' }))
        )
    )

describe('handle', () => {
    it('maps a domain error to its oRPC error and does not log it', async () => {
        const onDefect = vi.fn()
        const error = await run(handle(onDefect)(Effect.fail(new Missing({}))))
        expect(error).toBeInstanceOf(ORPCError)
        expect(error.code).toBe('NOT_FOUND')
        expect(onDefect).not.toHaveBeenCalled()
    })

    it('carries status, code, message and the correlation id on a mapped refusal', async () => {
        const error = await run(handle(vi.fn())(Effect.fail(new Missing({}))))
        expect(error.data).toMatchObject({
            statusCode: 404,
            code: 'NOT_FOUND',
            message: 'Missing',
            orpcCode: 'NOT_FOUND',
            correlationId: 'cid-1',
        })
    })

    it('never puts the cause or the request body on a mapped refusal', async () => {
        class Refused extends domainError('Refused', 'conflict')<{
            readonly body: { readonly password: string }
        }>() {}

        const secret = 'hunter2'
        const error = await run(
            handle(vi.fn(), { onDomainCause: () => undefined })(
                Effect.fail(
                    new Refused({
                        body: { password: secret },
                        cause: new Error(`unique constraint failed: ${secret}`),
                    })
                )
            )
        )

        expect(error.code).toBe('CONFLICT')
        expect(error.data).toMatchObject({ correlationId: 'cid-1' })
        const wire = JSON.stringify(error)
        expect(wire).not.toContain(secret)
        expect(wire).not.toContain('unique constraint')
        expect(wire).not.toContain('body')
    })

    it('keeps the mapped refusal when an observer throws', async () => {
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined)
        try {
            const error = await run(
                handle(() => undefined, {
                    onDomainCause: () => {
                        throw new Error('reporter is down')
                    },
                    onDomainFailure: () => {
                        throw new Error('audit sink is down')
                    },
                })(Effect.fail(new Missing({ cause: new Error('db down') })))
            )
            // The refusal the caller earned, not a 500 from the observer that was told about it.
            expect(error.code).toBe('NOT_FOUND')
        } finally {
            consoleError.mockRestore()
        }
    })

    it('logs an observer failure as one structured line without the raw error', async () => {
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined)
        try {
            const error = await run(
                handle(() => undefined, {
                    onDomainCause: () => {
                        throw new Error('reporter is down')
                    },
                })(Effect.fail(new Missing({ cause: new Error('db down') })))
            )
            expect(error.code).toBe('NOT_FOUND')
            expect(consoleError).toHaveBeenCalledTimes(1)
            const args = consoleError.mock.calls[0] ?? []
            expect(args).toHaveLength(1)
            expect(typeof args[0]).toBe('string')
            const line = args[0] as string
            expect(line).not.toContain('\n')
            const event = JSON.parse(line) as {
                ts: string
                level: string
                event: string
                observer: string
                message: string
            }
            expect(event).toMatchObject({
                level: 'error',
                event: 'domain.observer-failed',
                observer: 'onDomainCause',
                message: 'reporter is down',
            })
            expect(new Date(event.ts).toISOString()).toBe(event.ts)
        } finally {
            consoleError.mockRestore()
        }
    })

    it('logs one structured, secret-free event for a nested cause and keeps the stack at debug', async () => {
        class StorageFailure extends domainError(
            'StorageFailure',
            'dependency_missing'
        )() {
            override publicMessage() {
                return 'The store is unavailable.'
            }
        }
        const secret = 'hunter2-token'
        const pg = Object.assign(
            new Error('relation "projects" does not exist'),
            {
                name: 'DatabaseError',
                code: '42P01',
                constraint: 'projects_pkey',
                table: 'projects',
                request: {
                    headers: { authorization: `Bearer ${secret}` },
                },
                headers: { cookie: `session=${secret}` },
                cookie: `session=${secret}`,
                body: { password: secret },
            }
        )
        const drizzle = Object.assign(
            new Error(
                `Failed query: select * from "projects"\nparams: [${secret}]`
            ),
            {
                name: 'DrizzleQueryError',
                cause: pg,
                request: {
                    headers: { authorization: `Bearer ${secret}` },
                },
                headers: { cookie: `session=${secret}` },
                cookies: { session: secret },
                body: { password: secret },
            }
        )
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined)
        const consoleWarn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined)
        const consoleDebug = vi
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined)
        try {
            const error = await run(
                handle(vi.fn())(
                    Effect.fail(new StorageFailure({ cause: drizzle }))
                )
            )
            expect(error.code).toBe('FAILED_DEPENDENCY')
            expect(JSON.stringify(error)).not.toContain(secret)
            expect(consoleError).not.toHaveBeenCalled()
            expect(consoleWarn).toHaveBeenCalledTimes(1)
            const args = consoleWarn.mock.calls[0] ?? []
            expect(args).toHaveLength(1)
            expect(typeof args[0]).toBe('string')
            const line = args[0] as string
            expect(line).not.toContain('\n')
            const event = JSON.parse(line) as {
                ts: string
                level: string
                event: string
                code: string
                correlationId: string
                cause: readonly Record<string, unknown>[]
            }
            expect(event).toMatchObject({
                level: 'warn',
                event: 'domain.failure',
                code: 'StorageFailure',
                correlationId: 'cid-1',
            })
            expect(new Date(event.ts).toISOString()).toBe(event.ts)
            expect(line).not.toContain('stack')
            expect(event.cause).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        name: 'DatabaseError',
                        code: '42P01',
                        constraint: 'projects_pkey',
                        table: 'projects',
                        message: 'relation "projects" does not exist',
                    }),
                ])
            )
            expect(line).not.toContain('Failed query')
            expect(line).not.toContain('params:')
            expect(line).not.toContain(secret)
            expect(line).not.toContain('cookie')
            expect(line).not.toContain('authorization')
            expect(line).not.toContain('password')
            expect(consoleDebug).toHaveBeenCalledTimes(1)
            expect(consoleDebug.mock.calls[0]?.[0]).toBe(drizzle.stack)
        } finally {
            consoleError.mockRestore()
            consoleWarn.mockRestore()
            consoleDebug.mockRestore()
        }
    })

    it('logs an expected downstream 401 / expired claim failure at warn, single line, stack only at debug', async () => {
        class StorageFailure extends domainError(
            'StorageFailure',
            'dependency_missing'
        )() {
            override publicMessage() {
                return 'The store is unavailable.'
            }
        }
        const secret = 'hunter2-secret'
        const unauthorized = Object.assign(
            new ORPCError('UNAUTHORIZED', {
                message: 'Invalid or expired system actor claim',
            }),
            {
                headers: { cookie: `session=${secret}` },
                cookie: `session=${secret}`,
                body: { password: secret },
            }
        )
        const consoleWarn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined)
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined)
        const consoleDebug = vi
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined)
        try {
            const error = await run(
                handle(vi.fn())(
                    Effect.fail(new StorageFailure({ cause: unauthorized }))
                )
            )
            expect(error.code).toBe('FAILED_DEPENDENCY')
            expect(consoleError).not.toHaveBeenCalled()
            expect(consoleWarn).toHaveBeenCalledTimes(1)
            const args = consoleWarn.mock.calls[0] ?? []
            expect(args).toHaveLength(1)
            expect(typeof args[0]).toBe('string')
            const line = args[0] as string
            expect(line).not.toContain('\n')
            const event = JSON.parse(line) as {
                ts: string
                level: string
                event: string
                code: string
                correlationId: string
                cause: readonly Record<string, unknown>[]
            }
            expect(event).toMatchObject({
                level: 'warn',
                event: 'domain.failure',
                code: 'StorageFailure',
                correlationId: 'cid-1',
            })
            expect(new Date(event.ts).toISOString()).toBe(event.ts)
            expect(event.cause).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        code: 'UNAUTHORIZED',
                        message: 'Invalid or expired system actor claim',
                    }),
                ])
            )
            expect(line).not.toContain(secret)
            expect(line).not.toContain('cookie')
            expect(line).not.toContain('password')
            expect(consoleDebug).toHaveBeenCalledTimes(1)
            expect(consoleDebug.mock.calls[0]?.[0]).toBe(unauthorized.stack)
        } finally {
            consoleWarn.mockRestore()
            consoleError.mockRestore()
            consoleDebug.mockRestore()
        }
    })

    it('logs a chain carrying an Invalid or expired system actor claim message at warn', async () => {
        const consoleWarn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined)
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined)
        try {
            const error = await run(
                handle(vi.fn())(
                    Effect.fail(
                        new Missing({
                            cause: new Error(
                                'Invalid or expired system actor claim'
                            ),
                        })
                    )
                )
            )
            expect(error.code).toBe('NOT_FOUND')
            expect(consoleError).not.toHaveBeenCalled()
            expect(consoleWarn).toHaveBeenCalledTimes(1)
            const event = JSON.parse(
                String(consoleWarn.mock.calls[0]?.[0])
            ) as { level: string; code: string }
            expect(event).toMatchObject({ level: 'warn', code: 'Missing' })
        } finally {
            consoleWarn.mockRestore()
            consoleError.mockRestore()
        }
    })

    it('classifies expected downstream causes purely and boundedly', () => {
        expect(
            isExpectedDownstreamCause(
                new ORPCError('UNAUTHORIZED', { message: 'Unauthorized' })
            )
        ).toBe(true)
        expect(isExpectedDownstreamCause(new Error('HTTP 401'))).toBe(true)
        expect(isExpectedDownstreamCause({ status: 401 })).toBe(true)
        expect(
            isExpectedDownstreamCause(
                new Error('Invalid or expired system actor claim')
            )
        ).toBe(true)
        expect(
            isExpectedDownstreamCause({
                cause: new ORPCError('UNAUTHORIZED', {
                    message: 'Unauthorized',
                }),
            })
        ).toBe(true)
        expect(isExpectedDownstreamCause(undefined, 'StorageFailure')).toBe(
            true
        )
        expect(isExpectedDownstreamCause(new Error('db exploded'))).toBe(false)
        expect(
            isExpectedDownstreamCause(
                Object.assign(new Error('DatabaseError'), { code: '42P01' })
            )
        ).toBe(false)

        const cycle = new Error('a')
        Object.assign(cycle, { cause: cycle })
        expect(isExpectedDownstreamCause(cycle)).toBe(false)
    })

    it('hides a defect behind the correlation id and logs the cause', async () => {
        const onDefect = vi.fn()
        const error = await run(
            handle(onDefect)(Effect.die(new Error('db password is hunter2')))
        )
        expect(error.code).toBe('INTERNAL_SERVER_ERROR')
        expect(error.data).toEqual({ correlationId: 'cid-1' })
        expect(error.cause).toBeUndefined()
        expect(JSON.stringify(error)).not.toContain('hunter2')
        expect(onDefect).toHaveBeenCalledWith(expect.anything(), 'cid-1')
    })

    it('treats an unexpected typed failure like a defect', async () => {
        const error = await run(handle(vi.fn())(Effect.fail(new Error('raw'))))
        expect(error.code).toBe('INTERNAL_SERVER_ERROR')
    })

    it("reports a domain error's cause server-side, never on the wire", async () => {
        class Failed extends domainError('Failed', 'dependency_missing')() {}
        const onDomainCause = vi.fn()

        const error = await run(
            handle(vi.fn(), { onDomainCause })(
                Effect.fail(new Failed({ cause: new Error('db down') }))
            )
        )

        expect(error.code).toBe('FAILED_DEPENDENCY')
        expect(JSON.stringify(error)).not.toContain('db down')
        expect(onDomainCause).toHaveBeenCalledWith(
            expect.any(Error),
            'Failed',
            'cid-1'
        )
    })

    it('does not report a domain error without a cause', async () => {
        const onDomainCause = vi.fn()
        await run(
            handle(vi.fn(), { onDomainCause })(Effect.fail(new Missing({})))
        )
        expect(onDomainCause).not.toHaveBeenCalled()
    })

    it('passes an existing ORPCError through', async () => {
        const original = new ORPCError('FORBIDDEN')
        expect(await run(handle(vi.fn())(Effect.fail(original)))).toBe(original)
    })
})

describe('handle with passThroughFailures', () => {
    class Legacy extends Error {}

    it('lets a typed non-domain failure through unchanged, without logging a defect', async () => {
        const onDefect = vi.fn()
        const legacy = new Legacy('from a platform service')
        const error = await run(
            handle(onDefect, { passThroughFailures: true })(Effect.fail(legacy))
        )
        expect(error).toBe(legacy)
        expect(onDefect).not.toHaveBeenCalled()
    })

    it('still maps domain errors and still hides defects', async () => {
        const options = { passThroughFailures: true }
        expect(
            (await run(handle(vi.fn(), options)(Effect.fail(new Missing({})))))
                .code
        ).toBe('NOT_FOUND')
        const hidden = await run(
            handle(vi.fn(), options)(Effect.die(new Error('secret')))
        )
        expect(hidden.code).toBe('INTERNAL_SERVER_ERROR')
    })
})

describe('describeCause', () => {
    it('bounds deep chains and tolerates cycles', () => {
        const cycle = new Error('a')
        const other = new Error('b')
        Object.assign(cycle, { cause: other })
        Object.assign(other, { cause: cycle })
        const cyclic = describeCause(cycle)
        expect(cyclic).toHaveLength(2)
        expect(cyclic.map((link) => link.message)).toEqual(['a', 'b'])

        let deep = new Error('leaf')
        for (let index = 0; index < 10; index += 1) {
            const next = new Error(`hop-${index}`)
            Object.assign(next, { cause: deep })
            deep = next
        }
        const bounded = describeCause(deep)
        expect(bounded).toHaveLength(6)
        expect(bounded[0]?.message).toBe('hop-9')
    })

    it('keeps a generic StorageFailure public message and the deeper cause', () => {
        class StorageFailure extends domainError(
            'StorageFailure',
            'dependency_missing'
        )() {
            override publicMessage() {
                return 'The store is unavailable.'
            }
        }
        const pg = Object.assign(
            new Error('relation "projects" does not exist'),
            {
                name: 'DatabaseError',
                code: '42P01',
                constraint: 'projects_pkey',
                table: 'projects',
            }
        )
        const described = describeCause(new StorageFailure({ cause: pg }))
        expect(described[0]).toMatchObject({
            message: 'The store is unavailable.',
        })
        expect(described[1]).toMatchObject({
            name: 'DatabaseError',
            code: '42P01',
            constraint: 'projects_pkey',
            table: 'projects',
            message: 'relation "projects" does not exist',
        })
    })
})

describe('request context', () => {
    it('prefers a system claim over a user session', () => {
        const actor = actorFromContext({
            systemActor: { kind: 'system', source: 'github-push' },
            auth: { user: { id: 'u1', role: 'admin' } },
        })
        expect(actor).toEqual({ kind: 'system', id: 'github-push' })
    })

    it('reads the user, defaulting the role', () => {
        expect(actorFromContext({ auth: { user: { id: 'u1' } } })).toEqual({
            sessionId: null,
            kind: 'user',
            id: 'u1',
            role: 'user',
        })
        expect(actorFromContext({})).toBeNull()
    })

    it("reuses the caller's correlation id or mints one", () => {
        expect(
            correlationFromContext({
                request: { headers: headers({ 'x-correlation-id': 'abc' }) },
            })
        ).toBe('abc')
        expect(
            correlationFromContext({ request: { headers: headers({}) } })
        ).toMatch(/[0-9a-f-]{36}/)
    })

    it('reads the correlation id from a plain Node header record too', () => {
        expect(
            correlationFromContext({
                request: { headers: { 'x-correlation-id': 'node-1' } },
            })
        ).toBe('node-1')
        expect(
            correlationFromContext({
                request: { headers: { 'x-correlation-id': ['a', 'b'] } },
            })
        ).toBe('a')
    })

    it('drops a caller id that could forge a log line, keeping a minted one', () => {
        const minted =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        // Newline + space would break a text-mode log line in two.
        expect(
            correlationFromContext({
                request: {
                    headers: headers({
                        'x-correlation-id': 'ok\nERROR forged',
                    }),
                },
            })
        ).toMatch(minted)
        // Unbounded: the header is copied into every line of the request.
        expect(
            correlationFromContext({
                request: {
                    headers: headers({ 'x-correlation-id': 'x'.repeat(129) }),
                },
            })
        ).toMatch(minted)
        // A real trace id (W3C `traceparent` ids, UUIDs, dotted keys) still passes through.
        expect(
            correlationFromContext({
                request: {
                    headers: headers({ 'x-correlation-id': '00-4bf92f.01' }),
                },
            })
        ).toBe('00-4bf92f.01')
    })

    it('provides the ambient services, and fails through onAnonymous without an actor', async () => {
        const read = Effect.gen(function* () {
            const actor = yield* CurrentActor
            const { id } = yield* Correlation
            return `${actor.id}:${id}`
        })
        const ctx = {
            auth: { user: { id: 'u1' } },
            request: { headers: headers({ 'x-correlation-id': 'c9' }) },
        }
        const onAnonymous = () => Effect.fail('anon' as const)
        await expect(
            Effect.runPromise(read.pipe(provideRequest(ctx, onAnonymous)))
        ).resolves.toBe('u1:c9')
        await expect(
            Effect.runPromise(
                Effect.flip(read.pipe(provideRequest({}, onAnonymous)))
            )
        ).resolves.toBe('anon')
    })
})
