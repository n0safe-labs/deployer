import { Controller, Get, Module, Res, UseInterceptors } from '@nestjs/common'
import { oc } from '@orpc/contract'
import { ImplementInterceptor } from '@orpc/nest'
import { logger } from '@n0safe-labs/logger'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import z from 'zod/v4'

import { procedure, type AuthenticatedContext } from '@deployer/nest-effect'

import {
    DEPENDENCIES,
    DependencyNotReadyError,
    PreflightModule,
    ServiceHealthModule,
    bootstrapApiServer,
} from '@deployer/shared/server'

import type { Response } from 'express'

/**
 * Boot gating, end to end — the behaviour every service depends on.
 *
 * These tests exist because the ORDER inside `bootstrapApiServer` is load-bearing
 * and invisible to `tsc`: the port must bind BEFORE the dependency checks, so a
 * probe always gets an answer and a still-starting app is not reported as dead
 * and restarted in a loop. A unit test of the checks cannot catch a regression in
 * that ordering; only starting a real app can.
 */
@Module({
    imports: [
        ServiceHealthModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
    ],
})
class NoDepsModule {}

@Module({
    imports: [
        ServiceHealthModule,
        // A dependency that cannot possibly be satisfied: nothing is listening on
        // port 1, and the URL is malformed on purpose so the check fails FAST rather
        // than waiting out its retry budget.
        PreflightModule.forRoot({
            dependencies: DEPENDENCIES.database,
            policy: { waitMs: 0, retryEveryMs: 0 },
        }),
    ],
})
class MissingDepsModule {}

/**
 * A procedure with NO access declaration — the fixture `access-audit.spec.ts` uses, booted for real.
 *
 * The modules above mount no `@Implement` procedure, so a `report` and a `strict` boot look identical on
 * them; this is the module that separates the two. The method carries only the `ImplementInterceptor`
 * metadata the audit reads (applied by hand, as in `access-audit.spec.ts`) and no HTTP route.
 */
const sneakyContract = oc.input(z.object({}))

@Controller('sneaky-fixture')
class SneakyController {
    sneaky() {
        return procedure<typeof sneakyContract, AuthenticatedContext>(
            sneakyContract
        ).effect(function* () {
            yield* Effect.void
            return 1
        })
    }
}
UseInterceptors(ImplementInterceptor)(
    SneakyController.prototype,
    'sneaky',
    Object.getOwnPropertyDescriptor(SneakyController.prototype, 'sneaky') ?? {}
)

@Module({
    imports: [
        ServiceHealthModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
    ],
    controllers: [SneakyController],
})
class SneakyModule {}

@Controller('edge-fixture')
class EdgeFixtureController {
    @Get('ok')
    ok(): { ok: boolean } {
        return { ok: true }
    }

    @Get('ok-again')
    okAgain(): { ok: boolean } {
        return { ok: true }
    }

    @Get('missing')
    missing(@Res() res: Response): void {
        res.status(404).json({ ok: false })
    }

    @Get('boom')
    boom(@Res() res: Response): void {
        res.status(503).json({ ok: false })
    }
}

@Module({
    imports: [
        ServiceHealthModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
    ],
    controllers: [EdgeFixtureController],
})
class EdgeFixtureModule {}

type HttpLogEvent = {
    level: 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'trace'
    message: unknown
    fields: Record<string, unknown>
}

function captureHttpLogs() {
    const events: HttpLogEvent[] = []
    const record =
        (level: HttpLogEvent['level']) =>
        (message: unknown, fields?: unknown) => {
            events.push({
                level,
                message,
                fields: (fields ?? {}) as Record<string, unknown>,
            })
        }
    const fakeLog = {
        debug: record('debug'),
        info: record('info'),
        warn: record('warn'),
        error: record('error'),
        fatal: record('fatal'),
        trace: record('trace'),
        child: vi.fn(),
        scope: vi.fn(),
    }
    const originalScope = logger.scope.bind(logger)
    vi.spyOn(logger, 'scope').mockImplementation((namespace) =>
        namespace === 'http' ? (fakeLog as never) : originalScope(namespace)
    )
    const waitForPath = async (path: string): Promise<HttpLogEvent> => {
        await vi.waitFor(() => {
            expect(events.some((event) => event.fields.path === path)).toBe(
                true
            )
        })
        const event = events.find((candidate) => candidate.fields.path === path)
        if (event === undefined) throw new Error(`no access log for ${path}`)
        return event
    }
    return { events, waitForPath }
}

/** Boot on an ephemeral port and return where it landed. */
async function bootAndWhere(
    module: unknown
): Promise<{ app: { close: () => Promise<void> }; base: string }> {
    const app = await bootstrapApiServer({
        rootModule: module as never,
        // `0` lets the OS pick, so the test never collides with a live dev stack.
        port: 0,
        name: 'test-app',
    })
    const address = app.getHttpServer().address() as { port: number }
    return { app, base: `http://127.0.0.1:${String(address.port)}` }
}

describe('bootstrapApiServer', () => {
    let started: { app: { close: () => Promise<void> } } | null = null

    afterEach(async () => {
        if (started !== null) {
            await started.app.close()
            started = null
        }
    })

    it('answers liveness and readiness when it has no dependencies', async () => {
        const { app, base } = await bootAndWhere(NoDepsModule)
        started = { app }

        const liveness = await fetch(`${base}/health`)
        expect(liveness.status).toBe(200)
        expect(await liveness.json()).toMatchObject({ status: 'ok' })

        // Nothing to wait for, so readiness is immediately satisfied — and it comes
        // from preflight, not from a second implementation.
        const readiness = await fetch(`${base}/health/ready`)
        expect(readiness.status).toBe(200)
    })

    describe('default HTTP edge', () => {
        let captured: ReturnType<typeof captureHttpLogs>

        beforeEach(() => {
            captured = captureHttpLogs()
        })

        afterEach(() => {
            vi.restoreAllMocks()
        })

        it('echoes request ids and logs one structured record per request', async () => {
            const { app, base } = await bootAndWhere(EdgeFixtureModule)
            started = { app }

            const provided = await fetch(
                `${base}/edge-fixture/ok?token=secret-query&password=hunter2`,
                {
                    headers: {
                        'x-request-id': 'req-provided',
                        'x-correlation-id': 'corr-provided',
                        authorization: 'Bearer secret-token',
                        cookie: 'session=secret-cookie',
                        referer: 'https://example.test/secret-referer',
                        'user-agent': 'secret-agent',
                    },
                }
            )
            expect(provided.status).toBe(200)
            expect(provided.headers.get('x-request-id')).toBe('req-provided')
            expect(provided.headers.get('x-correlation-id')).toBe(
                'corr-provided'
            )

            const providedEvent = await captured.waitForPath('/edge-fixture/ok')
            expect(providedEvent.level).toBe('debug')
            expect(providedEvent.fields).toMatchObject({
                method: 'GET',
                path: '/edge-fixture/ok',
                status: 200,
                requestId: 'req-provided',
                correlationId: 'corr-provided',
                caller: expect.any(String),
                durationMs: expect.any(Number),
            })
            expect(
                providedEvent.fields.durationMs as number
            ).toBeGreaterThanOrEqual(0)
            for (const forbidden of [
                'headers',
                'query',
                'originalUrl',
                'url',
                'cookie',
                'authorization',
                'referer',
                'userAgent',
            ]) {
                expect(Object.keys(providedEvent.fields)).not.toContain(
                    forbidden
                )
            }

            const generated = await fetch(`${base}/edge-fixture/ok-again`)
            expect(generated.status).toBe(200)
            const generatedId = generated.headers.get('x-request-id') ?? ''
            expect(generatedId).toMatch(/^[0-9a-f-]{36}$/)
            const generatedEvent = await captured.waitForPath(
                '/edge-fixture/ok-again'
            )
            expect(generatedEvent.level).toBe('debug')
            expect(generatedEvent.fields).toMatchObject({
                method: 'GET',
                path: '/edge-fixture/ok-again',
                status: 200,
                requestId: generatedId,
                correlationId: generatedId,
                durationMs: expect.any(Number),
            })

            expect(
                captured.events.filter(
                    (event) => event.fields.path === '/edge-fixture/ok'
                )
            ).toHaveLength(1)
            expect(
                captured.events.filter(
                    (event) => event.fields.path === '/edge-fixture/ok-again'
                )
            ).toHaveLength(1)

            const serialized = JSON.stringify(captured.events)
            for (const sensitive of [
                'secret-query',
                'hunter2',
                'secret-token',
                'secret-cookie',
                'secret-referer',
                'secret-agent',
            ]) {
                expect(serialized).not.toContain(sensitive)
            }
        })

        it('logs liveness and readiness probes through the edge at debug', async () => {
            const { app, base } = await bootAndWhere(EdgeFixtureModule)
            started = { app }

            const live = await fetch(`${base}/health`, {
                headers: { 'x-request-id': 'live-1' },
            })
            expect(live.status).toBe(200)
            expect(live.headers.get('x-request-id')).toBe('live-1')

            const ready = await fetch(`${base}/health/ready`, {
                headers: {
                    'x-request-id': 'ready-1',
                    'x-correlation-id': 'corr-ready',
                },
            })
            expect(ready.status).toBe(200)
            expect(ready.headers.get('x-request-id')).toBe('ready-1')

            const liveEvent = await captured.waitForPath('/health')
            expect(liveEvent.level).toBe('debug')
            expect(liveEvent.fields).toMatchObject({
                method: 'GET',
                path: '/health',
                status: 200,
                requestId: 'live-1',
                correlationId: 'live-1',
            })

            const readyEvent = await captured.waitForPath('/health/ready')
            expect(readyEvent.level).toBe('debug')
            expect(readyEvent.fields).toMatchObject({
                method: 'GET',
                path: '/health/ready',
                status: 200,
                requestId: 'ready-1',
                correlationId: 'corr-ready',
            })
        })

        it('logs 4xx at warn and 5xx at error', async () => {
            const { app, base } = await bootAndWhere(EdgeFixtureModule)
            started = { app }

            const missing = await fetch(`${base}/edge-fixture/missing`)
            expect(missing.status).toBe(404)
            const missingEvent = await captured.waitForPath(
                '/edge-fixture/missing'
            )
            expect(missingEvent.level).toBe('warn')
            expect(missingEvent.fields).toMatchObject({
                method: 'GET',
                path: '/edge-fixture/missing',
                status: 404,
                durationMs: expect.any(Number),
                correlationId: expect.any(String),
            })

            const boom = await fetch(`${base}/edge-fixture/boom`)
            expect(boom.status).toBe(503)
            const boomEvent = await captured.waitForPath('/edge-fixture/boom')
            expect(boomEvent.level).toBe('error')
            expect(boomEvent.fields).toMatchObject({
                method: 'GET',
                path: '/edge-fixture/boom',
                status: 503,
                durationMs: expect.any(Number),
                correlationId: expect.any(String),
            })
        })
    })

    it('refuses to serve when a declared dependency is missing', async () => {
        // The app must NOT come up: a process that binds its port and then fails every
        // request is worse than one that never started, because the orchestrator sees
        // a live task.
        await expect(
            bootstrapApiServer({
                rootModule: MissingDepsModule,
                port: 0,
                name: 'test-app',
                dependencies: DEPENDENCIES.database,
            })
        ).rejects.toBeInstanceOf(DependencyNotReadyError)
    })

    it('names the failing dependency in the error, not just its existence', async () => {
        // The message is what an operator reads at 3am. "a dependency failed" is not
        // actionable; "database (...) migrations (...)" is.
        const error = await bootstrapApiServer({
            rootModule: MissingDepsModule,
            port: 0,
            name: 'test-app',
            dependencies: DEPENDENCIES.database,
        }).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(DependencyNotReadyError)
        const report = (error as DependencyNotReadyError).report
        expect(report.ready).toBe(false)
        expect(
            report.results.some((result) => result.outcome === 'failed')
        ).toBe(true)
        expect((error as Error).message).toContain('database')
    })

    it('refuses to boot by default when a procedure declares no access (strict default)', async () => {
        // No `accessAudit` passed: `createApiServerApp` defaults to `strict`, so the undeclared
        // procedure must refuse the boot — the same refusal `access-audit.spec.ts` asserts for
        // `enforceAccessAudit(modules, { mode: 'strict' })`.
        await expect(
            bootstrapApiServer({
                rootModule: SneakyModule,
                port: 0,
                name: 'test-app',
            })
        ).rejects.toThrow('SneakyController.sneaky')
    })

    it('boots despite the undeclared procedure with an explicit report opt-out', async () => {
        const app = await bootstrapApiServer({
            rootModule: SneakyModule,
            port: 0,
            name: 'test-app',
            accessAudit: 'report',
        })
        started = { app }
        const address = app.getHttpServer().address() as { port: number }
        const liveness = await fetch(
            `http://127.0.0.1:${String(address.port)}/health`
        )
        expect(liveness.status).toBe(200)
    })
})
