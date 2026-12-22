import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { assertAccessDeclared, auditController } from '@deployer/nest-effect'

import { ReleaseGateRefused } from './release-gate.errors'
import { ReleaseGateService } from './release-gate.service'

import { ReleaseGateController } from './release-gate.controller'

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
    gate: Record<string, ReturnType<typeof vi.fn>>
) {
    return Effect.runPromise(
        Effect.gen(function* () {
            return yield* handler(args) as Generator<never, unknown>
        }).pipe(Effect.provideService(ReleaseGateService, gate as never))
    )
}

const runBody = {
    serviceId: ID,
    environment: 'production',
    candidate: { host: 'candidate.internal', port: 8080 },
    checks: [],
}

describe('ReleaseGateController', () => {
    it('exposes a callable handler for every method', () => {
        const controller = new ReleaseGateController()
        const methods: (keyof ReleaseGateController)[] = [
            'runGate',
            'previewGate',
            'getLatest',
            'listRuns',
        ]
        for (const method of methods) {
            const impl = (controller[method] as () => unknown).call(
                controller
            ) as { handler: unknown }
            expect(impl).toBeDefined()
            expect(typeof procedureHandler(impl)).toBe('function')
        }
    })

    it('forwards run input, caller and platform role to the service', async () => {
        const gate = {
            run: vi.fn(() => Effect.succeed({ id: ID, status: 'passed' })),
        }
        const controller = new ReleaseGateController()
        const result = await runHandler(
            procedureHandler(controller.runGate()),
            { input: { params: { deploymentId: ID }, body: runBody }, context },
            gate
        )
        expect(result).toEqual({ id: ID, status: 'passed' })
        expect(gate.run).toHaveBeenCalledWith({
            deploymentId: ID,
            ...runBody,
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
    })

    it('forwards preview, latest and list inputs to the service', async () => {
        const gate = {
            preview: vi.fn(() =>
                Effect.succeed({ deploymentId: ID, ready: true })
            ),
            getLatest: vi.fn(() => Effect.succeed(null)),
            list: vi.fn(() => Effect.succeed([{ id: ID }])),
        }
        const controller = new ReleaseGateController()
        await runHandler(
            procedureHandler(controller.previewGate()),
            { input: { params: { deploymentId: ID }, body: runBody }, context },
            gate
        )
        await runHandler(
            procedureHandler(controller.getLatest()),
            { input: { params: { deploymentId: ID } }, context },
            gate
        )
        const listed = await runHandler(
            procedureHandler(controller.listRuns()),
            {
                input: { params: { deploymentId: ID }, query: { limit: 20 } },
                context,
            },
            gate
        )
        expect(listed).toEqual({ items: [{ id: ID }] })
        expect(gate.preview).toHaveBeenCalledWith(
            expect.objectContaining({
                deploymentId: ID,
                serviceId: ID,
                environment: 'production',
                requesterId: 'user-1',
                requesterPlatformRole: 'admin',
            })
        )
        expect(gate.getLatest).toHaveBeenCalledWith({
            deploymentId: ID,
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
        expect(gate.list).toHaveBeenCalledWith({
            deploymentId: ID,
            limit: 20,
            requesterId: 'user-1',
            requesterPlatformRole: 'admin',
        })
    })

    it('maps a typed refusal to the declared RELEASE_GATE_REFUSED ORPC error', async () => {
        const gate = {
            run: vi.fn(() =>
                Effect.fail(
                    new ReleaseGateRefused({
                        code: 'deployment_scope_mismatch',
                        reason: 'scope mismatch',
                        dependency: null,
                        manualPath: null,
                    })
                )
            ),
        }
        const controller = new ReleaseGateController()
        await expect(
            runHandler(
                procedureHandler(controller.runGate()),
                {
                    input: { params: { deploymentId: ID }, body: runBody },
                    context,
                },
                gate
            )
        ).rejects.toMatchObject({
            code: 'RELEASE_GATE_REFUSED',
            data: {
                code: 'deployment_scope_mismatch',
                reason: 'scope mismatch',
            },
        })
    })

    it('declares access on every procedure it mounts', () => {
        const audit = auditController(
            new ReleaseGateController(),
            'releaseGate'
        )
        const { violations, stale } = assertAccessDeclared(audit)
        expect(violations).toEqual([])
        expect(stale).toEqual([])
        expect(audit.declared).toHaveLength(4)
    })
})
