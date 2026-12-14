import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type { UserSession } from '@deployer/shared/core/modules/auth/orpc/auth-utils/auth-utils'
import {
    SessionResolver,
    type SessionResolverShape,
} from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'

import {
    HealthRegistryRepository,
    HealthService,
    UptimeSource,
} from '../services/health.service'
import { healthRegistryFake, healthSnapshot } from '../testing/health.fixtures'

import { HealthController } from './health.controller'

/**
 * Who may call which health procedure — the access stance, exercised with the REAL auth
 * middlewares (`publicAccess`, `requireAuth`, `requirePlatformRole`).
 *
 * `health.controller.spec.ts` mocks those middlewares away because it tests the report; this spec
 * is the one that would fail if someone deleted a `.use(...)` line, so it mocks nothing but the
 * credential source (`SessionResolver`). The public case is guarded from the other side too: adding
 * a gate to `check` turns its anonymous test red.
 */
const sessionOf = (id: string, role: string): UserSession =>
    ({
        session: { id: `session-${id}` },
        user: { id, role },
    }) as unknown as UserSession

function contextFor(session: UserSession | null) {
    const resolver: SessionResolverShape = {
        resolve: () => Effect.succeed(session),
    }

    return {
        // The middlewares read the session from the request headers; `SessionResolver` stands in
        // for Better Auth, so the request only has to exist.
        request: new Request('http://svc-health.test/health'),
        ...effectContext(
            Context.empty().pipe(
                Context.add(HealthService, new HealthService.live()),
                Context.add(
                    HealthRegistryRepository,
                    healthRegistryFake(() => Effect.succeed(healthSnapshot()))
                ),
                Context.add(UptimeSource, () => 1),
                Context.add(SessionResolver, resolver),
                // `accessRequired` reads the process policy; `off` is the honest
                // default for a spec that asserts the middleware chain, not rollout.
                Context.add(AccessPolicy, {
                    store: {
                        capabilities: () =>
                            Promise.resolve({ permissions: [], sources: [] }),
                    },
                    mode: 'off',
                } as never)
            )
        ),
    }
}

const call = <TOutput>(
    procedure: unknown,
    context: ReturnType<typeof contextFor>
) => callProcedure<TOutput>(procedure, {}, context)

describe('health procedure access stance', () => {
    describe('check — public', () => {
        it('answers an anonymous caller', async () => {
            const controller = new HealthController()

            await expect(
                call(controller.check(), contextFor(null))
            ).resolves.toMatchObject({ status: 'ok' })
        })

        it('still answers a signed-in caller', async () => {
            const controller = new HealthController()

            await expect(
                call(controller.check(), contextFor(sessionOf('u1', 'user')))
            ).resolves.toMatchObject({ status: 'ok' })
        })

        it('carries only the public fields anonymously — no operator-only field', async () => {
            const controller = new HealthController()

            const result = await call<Record<string, unknown>>(
                controller.check(),
                contextFor(null)
            )

            expect(Object.keys(result).sort()).toEqual([
                'commit',
                'service',
                'status',
                'timestamp',
                'version',
            ])
            for (const forbidden of [
                'indicators',
                'detail',
                'info',
                'error',
                'details',
                'supervisors',
            ]) {
                expect(result).not.toHaveProperty(forbidden)
            }
        })
    })

    describe('detailed — authenticated operator and above', () => {
        it('refuses an anonymous caller with 401', async () => {
            const controller = new HealthController()

            await expect(
                call(controller.detailed(), contextFor(null))
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        })

        it('refuses a signed-in caller without a platform role with 403', async () => {
            const controller = new HealthController()

            await expect(
                call(controller.detailed(), contextFor(sessionOf('u2', 'user')))
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        })

        it.each(['operator', 'admin', 'superAdmin'])(
            'answers a %s',
            async (role) => {
                const controller = new HealthController()

                await expect(
                    call(
                        controller.detailed(),
                        contextFor(sessionOf('u3', role))
                    )
                ).resolves.toMatchObject({ status: 'ok' })
            }
        )

        it('still carries indicators for an authenticated operator', async () => {
            const controller = new HealthController()

            const result = await call<{
                indicators: { name: string; status: string }[]
            }>(controller.detailed(), contextFor(sessionOf('u3', 'operator')))

            expect(result.indicators[0]).toMatchObject({
                name: 'database',
                status: 'up',
            })
        })
    })
})
