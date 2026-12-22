import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { assertAccessDeclared, auditController } from '@deployer/nest-effect'

import { TrafficShadowRefused } from './traffic-shadow.errors'
import { TrafficShadowService } from './traffic-shadow.service'

import { TrafficShadowController } from './traffic-shadow.controller'

function procedureHandler(procedure: unknown): (...args: unknown[]) => unknown {
    const p = procedure as {
        handler?: unknown
        '~orpc'?: { handler?: unknown }
    }
    const handler = p.handler ?? p['~orpc']?.handler
    if (typeof handler !== 'function') {
        throw new TypeError('procedure does not expose a handler')
    }
    return handler as (...args: unknown[]) => unknown
}

function createImplementMock() {
    type HandlerFn = (opts: { input: unknown; context: unknown }) => unknown

    const middlewares: unknown[] = []
    const terminal = (fn: HandlerFn) => {
        const descriptor = {
            handler: fn,
            orderedMiddlewares: middlewares.map((middleware) => ({
                middleware,
            })),
        }
        return Object.defineProperty({ handler: fn }, '~orpc', {
            value: descriptor,
            enumerable: true,
        })
    }
    const builder = {
        use: vi.fn((middleware: unknown) => {
            middlewares.push(middleware)
            return builder
        }),
        handler: vi.fn(terminal),
        effect: vi.fn(terminal),
    }
    return builder
}

vi.mock('@orpc/nest', () => ({
    Implement: vi.fn(() => () => {
        /* empty */
    }),
}))
vi.mock('@orpc/server', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@orpc/server')>()),
    implement: vi.fn(() => createImplementMock()),
}))
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    () => ({
        requireAuth: vi.fn(() => ({})),
    })
)

const ID = '00000000-0000-4000-8000-000000000001'

const context = {
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'user-1', role: 'admin' },
    },
    request: { headers: new Headers() },
}

function runHandler(
    handler: (...args: unknown[]) => unknown,
    args: unknown,
    shadow: Record<string, ReturnType<typeof vi.fn>>
) {
    return Effect.runPromise(
        Effect.gen(function* () {
            return yield* handler(args) as Generator<never, unknown>
        }).pipe(Effect.provideService(TrafficShadowService, shadow as never))
    )
}

const policyBody = {
    environment: 'production',
    enabled: true,
    candidate: { containerName: 'candidate-canary', port: 8080 },
    samplePercent: 25,
    headerMatches: null,
    methods: null,
    pathPrefix: null,
}

describe('TrafficShadowController', () => {
    it('exposes a callable handler for every method', () => {
        const controller = new TrafficShadowController()
        const methods: (keyof TrafficShadowController)[] = [
            'getPolicy',
            'upsertPolicy',
            'getState',
            'getDescriptor',
            'observe',
        ]
        for (const method of methods) {
            const impl = (controller[method] as () => unknown).call(
                controller
            ) as { handler: unknown }
            expect(impl).toBeDefined()
            expect(typeof procedureHandler(impl)).toBe('function')
        }
    })

    it('forwards policy upsert input, caller and platform role', async () => {
        const shadow = {
            upsertPolicy: vi.fn(() =>
                Effect.succeed({ policy: { id: ID }, state: { id: ID } })
            ),
        }
        const controller = new TrafficShadowController()
        const result = await runHandler(
            procedureHandler(controller.upsertPolicy()),
            {
                input: { params: { serviceId: ID }, body: policyBody },
                context,
            },
            shadow
        )
        expect(result).toEqual({ policy: { id: ID }, state: { id: ID } })
        expect(shadow.upsertPolicy).toHaveBeenCalledWith({
            serviceId: ID,
            ...policyBody,
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
    })

    it('forwards read, descriptor and observe inputs to the service', async () => {
        const shadow = {
            getPolicy: vi.fn(() => Effect.succeed(null)),
            getState: vi.fn(() => Effect.succeed(null)),
            getDescriptor: vi.fn(() =>
                Effect.succeed({ serviceId: ID, descriptor: null })
            ),
            recordObservation: vi.fn(() => Effect.succeed({ id: ID })),
        }
        const controller = new TrafficShadowController()
        await runHandler(
            procedureHandler(controller.getPolicy()),
            {
                input: {
                    params: { serviceId: ID },
                    query: { environment: 'production' },
                },
                context,
            },
            shadow
        )
        await runHandler(
            procedureHandler(controller.getState()),
            {
                input: {
                    params: { serviceId: ID },
                    query: { environment: 'production' },
                },
                context,
            },
            shadow
        )
        await runHandler(
            procedureHandler(controller.getDescriptor()),
            {
                input: {
                    params: { serviceId: ID },
                    query: {
                        environment: 'production',
                        primaryServiceName: 'route-svc',
                    },
                },
                context,
            },
            shadow
        )
        await runHandler(
            procedureHandler(controller.observe()),
            {
                input: {
                    params: { serviceId: ID },
                    body: { environment: 'production', windowSeconds: 300 },
                },
                context,
            },
            shadow
        )
        expect(shadow.getPolicy).toHaveBeenCalledWith({
            serviceId: ID,
            environment: 'production',
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
        expect(shadow.getState).toHaveBeenCalledWith({
            serviceId: ID,
            environment: 'production',
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
        expect(shadow.getDescriptor).toHaveBeenCalledWith({
            serviceId: ID,
            environment: 'production',
            primaryServiceName: 'route-svc',
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
        expect(shadow.recordObservation).toHaveBeenCalledWith({
            serviceId: ID,
            environment: 'production',
            windowSeconds: 300,
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
    })

    it('maps a typed shadow refusal to TRAFFIC_SHADOW_REFUSED', async () => {
        const shadow = {
            getDescriptor: vi.fn(() =>
                Effect.fail(
                    new TrafficShadowRefused({
                        code: 'shadow_target_unavailable',
                        reason: 'candidate is gone',
                        dependency: 'DockerEngine',
                        manualPath: 'start candidate',
                    })
                )
            ),
        }
        const controller = new TrafficShadowController()
        await expect(
            runHandler(
                procedureHandler(controller.getDescriptor()),
                {
                    input: {
                        params: { serviceId: ID },
                        query: { environment: 'production' },
                    },
                    context,
                },
                shadow
            )
        ).rejects.toMatchObject({
            code: 'TRAFFIC_SHADOW_REFUSED',
            data: {
                code: 'shadow_target_unavailable',
                reason: 'candidate is gone',
                dependency: 'DockerEngine',
                manualPath: 'start candidate',
            },
        })
    })

    it('declares access on every procedure it mounts', () => {
        const audit = auditController(
            new TrafficShadowController(),
            'trafficShadow'
        )
        const { violations, stale } = assertAccessDeclared(audit)
        expect(violations).toEqual([])
        expect(stale).toEqual([])
        expect(audit.declared).toHaveLength(5)
    })
})
