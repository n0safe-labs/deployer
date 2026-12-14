import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { assertAccessDeclared, auditController } from '@deployer/nest-effect'

import { DeploymentReleaseSetService } from '../services/deployment-release-set/deployment-release-set.service'

import { DeploymentReleaseSetController } from './deployment-release-set.controller'

/**
 * oRPC v2 keeps the handler on the `~orpc` descriptor; v1 exposed it as a top-level property.
 * Reading both keeps the assertion about the CONTRACT ("the controller exposes a callable
 * handler") rather than about the internal shape of whichever oRPC version is installed.
 */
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
        // oRPC v2 also exposes the descriptor; `auditController` reads the ordered
        // middlewares from it, so the mocked terminal carries the same shape.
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

/** Drive an Effect handler with the release-set service faked in the context. */
function runHandler(
    handler: (...args: unknown[]) => unknown,
    args: unknown,
    sets: Record<string, ReturnType<typeof vi.fn>>
) {
    return Effect.runPromise(
        Effect.gen(function* () {
            return yield* handler(args) as Generator<never, unknown>
        }).pipe(
            Effect.provideService(DeploymentReleaseSetService, sets as never)
        )
    )
}

describe('DeploymentReleaseSetController', () => {
    it('exposes a callable handler for every method', () => {
        const controller = new DeploymentReleaseSetController()
        const methods: (keyof DeploymentReleaseSetController)[] = [
            'createReleaseSet',
            'getReleaseSet',
            'listReleaseSets',
        ]

        for (const method of methods) {
            const impl = (controller[method] as () => unknown).call(
                controller
            ) as { handler: unknown }
            expect(impl).toBeDefined()
            expect(typeof procedureHandler(impl)).toBe('function')
        }
    })

    it('forwards create input, caller and platform role to the service', async () => {
        const expected = { releaseSetId: ID }
        const sets = {
            create: vi.fn(() => Effect.succeed(expected)),
        }
        const controller = new DeploymentReleaseSetController()

        const result = await runHandler(
            procedureHandler(controller.createReleaseSet()),
            {
                input: {
                    serviceIds: [ID],
                    environment: 'production',
                    idempotencyKey: 'release-set-controller-run-a',
                },
                context,
            },
            sets
        )

        expect(result).toEqual(expected)
        expect(sets.create).toHaveBeenCalledWith(
            {
                serviceIds: [ID],
                environment: 'production',
                idempotencyKey: 'release-set-controller-run-a',
            },
            'user-1',
            'admin'
        )
    })

    it('forwards the set id and query to the service', async () => {
        const sets = {
            get: vi.fn(() => Effect.succeed({ releaseSetId: ID })),
            list: vi.fn(() => Effect.succeed({ items: [] })),
        }
        const controller = new DeploymentReleaseSetController()

        await runHandler(
            procedureHandler(controller.getReleaseSet()),
            { input: { params: { releaseSetId: ID } }, context },
            sets
        )
        await runHandler(
            procedureHandler(controller.listReleaseSets()),
            {
                input: {
                    query: { environment: 'production', limit: 20, offset: 0 },
                },
                context,
            },
            sets
        )

        expect(sets.get).toHaveBeenCalledWith(ID, 'user-1', 'admin')
        expect(sets.list).toHaveBeenCalledWith(
            { environment: 'production', limit: 20, offset: 0 },
            'user-1',
            'admin'
        )
    })

    it('declares access on every procedure it mounts', () => {
        const audit = auditController(
            new DeploymentReleaseSetController(),
            'deploymentReleaseSet'
        )
        const { violations, stale } = assertAccessDeclared(audit)

        expect(violations).toEqual([])
        expect(stale).toEqual([])
        expect(audit.declared).toHaveLength(3)
    })
})
