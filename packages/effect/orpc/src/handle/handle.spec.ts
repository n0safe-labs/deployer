import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    Correlation,
    CurrentActor,
    domainError,
} from '@n0safe-labs/effect-core'

import {
    actorFromContext,
    correlationFromContext,
    provideRequest,
} from '../request-context'

import { handle } from './handle'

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
