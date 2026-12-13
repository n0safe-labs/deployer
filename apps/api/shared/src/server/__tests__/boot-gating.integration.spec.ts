import { Controller, Module, UseInterceptors } from '@nestjs/common'
import { oc } from '@orpc/contract'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import z from 'zod/v4'

import {
    procedure,
    type AuthenticatedContext,
} from '@deployer/nest-effect'

import {
    DEPENDENCIES,
    DependencyNotReadyError,
    PreflightModule,
    ServiceHealthModule,
    bootstrapApiServer,
} from '@deployer/shared/server'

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
    Object.getOwnPropertyDescriptor(SneakyController.prototype, 'sneaky') ??
        {}
)

@Module({
    imports: [
        ServiceHealthModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
    ],
    controllers: [SneakyController],
})
class SneakyModule {}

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
