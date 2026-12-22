import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ElevationService } from '../elevation.service'

import { ElevationController } from './elevation.controller'

/**
 * Capture the generator an implemented procedure hands to `.effect()`.
 * The oRPC/Nest builder is stubbed so the controller's mapping can be tested
 * against a substituted ElevationService.
 */
type Handler = (args: {
    readonly input: unknown
    readonly context: unknown
}) => Generator<unknown, unknown, never>

function capturedHandler(procedure: unknown): Handler {
    const handler = (procedure as { effect?: unknown }).effect
    if (typeof handler !== 'function') {
        throw new TypeError('procedure does not expose an effect handler')
    }
    return handler as Handler
}

vi.mock('@orpc/nest', () => ({
    Implement: vi.fn(() => () => undefined),
}))
vi.mock('@orpc/server', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@orpc/server')>()),
    implement: vi.fn(() => ({
        use: vi.fn().mockReturnThis(),
        effect: vi.fn((fn: unknown) => ({ effect: fn })),
    })),
}))
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    () => ({
        requireAuth: vi.fn(() => ({})),
    })
)

describe('ElevationController', () => {
    const controller = new ElevationController()
    const request = vi.fn()
    const list = vi.fn()
    const get = vi.fn()
    const activate = vi.fn()
    const revoke = vi.fn()

    beforeEach(() => {
        vi.clearAllMocks()
        request.mockImplementation(() => Effect.succeed({ id: 'e-1' }))
        list.mockImplementation(() => Effect.succeed([{ id: 'e-1' }]))
        get.mockImplementation(() => Effect.succeed({ id: 'e-1' }))
        activate.mockImplementation(() =>
            Effect.succeed({ elevation: { id: 'e-1' }, token: 't' })
        )
        revoke.mockImplementation(() =>
            Effect.succeed({ id: 'e-1', status: 'revoked' })
        )
    })

    const run = <A>(procedure: unknown, input: unknown): Promise<A> => {
        const handler = capturedHandler(procedure)
        return Effect.runPromise(
            Effect.gen(() => handler({ input, context: {} }) as never).pipe(
                Effect.provideService(ElevationService, {
                    request,
                    list,
                    get,
                    activate,
                    revoke,
                } as never)
            ) as Effect.Effect<A>
        )
    }

    it('forwards request bodies, list queries and id params to the service', async () => {
        const body = {
            permissions: ['container:exec'],
            scopeType: 'project',
            scopeId: 'p-1',
            reason: 'incident 4711 needs a shell',
            ttlSec: 900,
            breakGlass: false,
        }
        await run(controller.request(), body)
        expect(request).toHaveBeenCalledWith(body)

        await run(controller.list(), {
            query: { status: 'pending', limit: 25 },
        })
        expect(list).toHaveBeenCalledWith({ status: 'pending', limit: 25 })

        await run(controller.get(), { params: { id: 'e-1' } })
        expect(get).toHaveBeenCalledWith('e-1')

        await run(controller.activate(), {
            params: { id: 'e-1' },
            body: {},
        })
        expect(activate).toHaveBeenCalledWith('e-1')

        await run(controller.revoke(), {
            params: { id: 'e-1' },
            body: {},
        })
        expect(revoke).toHaveBeenCalledWith('e-1')
    })

    it('returns the service result shapes unchanged', async () => {
        await expect(
            run(controller.list(), { query: { limit: 50 } })
        ).resolves.toEqual({ data: [{ id: 'e-1' }] })
        await expect(
            run(controller.activate(), {
                params: { id: 'e-1' },
                body: {},
            })
        ).resolves.toEqual({ elevation: { id: 'e-1' }, token: 't' })
        await expect(
            run(controller.revoke(), {
                params: { id: 'e-1' },
                body: {},
            })
        ).resolves.toEqual({ id: 'e-1', status: 'revoked' })
    })
})
