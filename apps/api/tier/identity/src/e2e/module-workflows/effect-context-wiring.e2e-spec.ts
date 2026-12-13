import { Effect } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

import { EffectRuntime } from '@deployer/nest-effect'

import {
    getSharedApiRuntimeContext,
    type SharedApiRuntimeContext,
} from '@/e2e/runtime'
import { AnalyticsController } from '@/modules/analytics/controllers/analytics.controller'
import { AnalyticsService } from '@/modules/analytics/services/analytics.service'
import { PushController } from '@/modules/push/controllers/push.controller'
import { PushService } from '@/modules/push/services/push.service'
import { UserController } from '@/modules/user/controllers/user.controller'
import { UserService } from '@/modules/user/services/user.service'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

/**
 * `effect/context` is WIRED, not merely declared.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * An `.effect()` handler resolves its collaborators with `yield* SomeService` from the request's
 * `effect/context`, which the oRPC host builds from the module that owns the controller. Nothing in a
 * unit spec exercises that: a hand-provided context always works, and the requirement audit is a TYPE.
 * A module that forgot a provider, or a service registered as the class instead of an instance, is green
 * everywhere except the running app.
 *
 * So this boots the real root module and, for each domain, resolves the service a handler yields from
 * the context its controller would receive.
 */
describe('Identity e2e: effect/context wiring', () => {
    let runtime: SharedApiRuntimeContext
    let host: EffectRuntime

    beforeAll(async () => {
        runtime = await getSharedApiRuntimeContext()
        // The runtime is what answers the request's `effect/context`; EffectHost is a thin
        // wrapper over it. Reading the runtime directly keeps the type honest (the service
        // mapper's generic sees a Context tag, not its shape).
        host = runtime.runtime.moduleRef.get(EffectRuntime, { strict: false })
    }, 120_000)

    it('resolves UserService in the user controller context', async () => {
        const context = host.contextFor(UserController)
        await expect(
            Effect.runPromise(
                Effect.gen(function* () {
                    return yield* UserService
                }).pipe(Effect.provideContext(context))
            )
        ).resolves.toBeDefined()
    })

    it('resolves PushService in the push controller context', async () => {
        const context = host.contextFor(PushController)
        await expect(
            Effect.runPromise(
                Effect.gen(function* () {
                    return yield* PushService
                }).pipe(Effect.provideContext(context))
            )
        ).resolves.toBeDefined()
    })

    it('resolves AnalyticsService in the analytics controller context', async () => {
        const context = host.contextFor(AnalyticsController)
        await expect(
            Effect.runPromise(
                Effect.gen(function* () {
                    return yield* AnalyticsService
                }).pipe(Effect.provideContext(context))
            )
        ).resolves.toBeDefined()
    })

    it('exposes the database port globally, which every repository yields at call time', async () => {
        const context = host.contextFor(UserController)
        await expect(
            Effect.runPromise(
                Effect.gen(function* () {
                    return yield* DatabasePort
                }).pipe(Effect.provideContext(context))
            )
        ).resolves.toHaveProperty('db')
    })
})
