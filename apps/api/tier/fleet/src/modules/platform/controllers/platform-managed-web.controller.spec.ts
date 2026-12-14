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
    PlatformManagedWebService,
    type PlatformManagedWebServiceShape,
} from '../services/platform-managed-web.service'

import { PlatformManagedWebController } from './platform-managed-web.controller'

/**
 * Who may call which managed-web procedure — the access stance, exercised with the REAL auth
 * middlewares (`accessPublic`, `requireAuth`, `accessRequired`, `requirePlatformRole`).
 *
 * Nothing is mocked but the credential source (`SessionResolver`) and the service itself: the
 * anonymous case is guarded from both sides — wiring `state()` to the full service state would
 * leak the reach points and turn the exact-key assertion red, and gating `access()` away (or
 * opening it) turns its 401/403/200 cases red. `accessRequired` runs with the policy `off`, so
 * it records the decision without deciding it; the role gate is what refuses here.
 */
const sessionOf = (id: string, role: string): UserSession =>
    ({
        session: { id: `session-${id}` },
        user: { id, role },
    }) as unknown as UserSession

const FULL_STATE = {
    enabled: true,
    external: false,
    webHostname: 'web.example.com',
    customOrigin: null,
    tunnel: null,
    supervisorState: 'idle',
    healthy: true,
    detail: null,
} as const

const managedWebFake: PlatformManagedWebServiceShape = {
    state: () => Effect.succeed({ ...FULL_STATE }),
    publicState: () =>
        Effect.succeed({
            enabled: FULL_STATE.enabled,
            external: FULL_STATE.external,
            supervisorState: FULL_STATE.supervisorState,
            healthy: FULL_STATE.healthy,
        }),
    access: () =>
        Effect.succeed({
            webHostname: FULL_STATE.webHostname,
            customOrigin: FULL_STATE.customOrigin,
            tunnel: FULL_STATE.tunnel,
            detail: FULL_STATE.detail,
        }),
    toggle: () => Effect.succeed({ ...FULL_STATE }),
    restart: () => Effect.succeed({ ...FULL_STATE }),
    setOrigin: () => Effect.succeed({ ...FULL_STATE }),
    enableTunnel: () => Effect.succeed({ ...FULL_STATE }),
    disableTunnel: () => Effect.succeed({ ...FULL_STATE }),
}

function contextFor(session: UserSession | null) {
    const resolver: SessionResolverShape = {
        resolve: () => Effect.succeed(session),
    }

    return {
        // The middlewares read the session from the request headers; `SessionResolver` stands in
        // for Better Auth, so the request only has to exist.
        request: new Request(
            'http://svc-fleet.test/platform/managed-web/state'
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformManagedWebService, managedWebFake),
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

describe('managed web procedure access stance', () => {
    describe('state — public, public shape only', () => {
        it('carries exactly the anonymous-safe keys to an anonymous caller', async () => {
            const controller = new PlatformManagedWebController()

            const result = await call<Record<string, unknown>>(
                controller.state(),
                contextFor(null)
            )

            expect(Object.keys(result).sort()).toEqual([
                'enabled',
                'external',
                'healthy',
                'supervisorState',
            ])
            for (const forbidden of [
                'webHostname',
                'customOrigin',
                'tunnel',
                'detail',
            ]) {
                expect(result).not.toHaveProperty(forbidden)
            }
            expect(result).toEqual({
                enabled: true,
                external: false,
                supervisorState: 'idle',
                healthy: true,
            })
        })
    })

    describe('access — authenticated platform admin only', () => {
        it('refuses an anonymous caller with 401', async () => {
            const controller = new PlatformManagedWebController()

            await expect(
                call(controller.access(), contextFor(null))
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        })

        it('refuses a non-admin session with 403', async () => {
            const controller = new PlatformManagedWebController()

            await expect(
                call(controller.access(), contextFor(sessionOf('u2', 'user')))
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        })

        it('answers an admin with the four reach-point keys', async () => {
            const controller = new PlatformManagedWebController()

            const result = await call<Record<string, unknown>>(
                controller.access(),
                contextFor(sessionOf('u3', 'admin'))
            )

            expect(Object.keys(result).sort()).toEqual([
                'customOrigin',
                'detail',
                'tunnel',
                'webHostname',
            ])
            expect(result).toEqual({
                webHostname: 'web.example.com',
                customOrigin: null,
                tunnel: null,
                detail: null,
            })
        })

        it('answers a superAdmin too', async () => {
            const controller = new PlatformManagedWebController()

            await expect(
                call(
                    controller.access(),
                    contextFor(sessionOf('u4', 'superAdmin'))
                )
            ).resolves.toMatchObject({ webHostname: 'web.example.com' })
        })
    })
})
