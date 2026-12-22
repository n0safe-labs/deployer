import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type { UserSession } from '@deployer/shared/core/modules/auth/orpc/auth-utils/auth-utils'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AppInstanceService,
    type AppInstanceServiceShape,
} from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

import { PlatformController } from './platform.controller'

const NOW = new Date('2026-12-16T00:00:00.000Z')
const INSTANCE_ID = '11111111-1111-4111-8111-111111111111'
const SESSION = {
    session: { id: 'session-1' },
    user: { id: 'user-1', role: 'admin' },
} as unknown as UserSession

function makeWorld(
    options: {
        readonly session?: UserSession | null
        readonly rotated?: {
            readonly instanceId: string
            readonly appToken: string
            readonly expiresAt: Date
            readonly tokenGeneration: number
        } | null
    } = {}
) {
    const rotate = vi.fn(() =>
        Effect.succeed(
            options.rotated === undefined
                ? {
                      instanceId: INSTANCE_ID,
                      appToken: 'raw-rotated-token',
                      expiresAt: NOW,
                      tokenGeneration: 2,
                  }
                : options.rotated
        )
    )
    const service = { rotate } as unknown as AppInstanceServiceShape
    const context = {
        request: new Request(
            'http://svc-fleet.test/platform/app-instances/rotate',
            { method: 'POST' }
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(AppInstanceService, service),
                Context.add(SessionResolver, {
                    resolve: () =>
                        Effect.succeed(
                            options.session === undefined
                                ? SESSION
                                : options.session
                        ),
                }),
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
    return { rotate, context }
}

const controller = new PlatformController()

describe('PlatformController app-instance rotation', () => {
    it('rotates an instance and returns the minted token once', async () => {
        const world = makeWorld()
        const response = await callProcedure<{
            status: number
            body: {
                instanceId: string
                appToken: string
                expiresAt: Date
                tokenGeneration: number
            }
        }>(controller.rotate(), { instanceId: INSTANCE_ID }, world.context)
        expect(world.rotate).toHaveBeenCalledWith(INSTANCE_ID)
        expect(response).toEqual({
            status: 201,
            body: {
                instanceId: INSTANCE_ID,
                appToken: 'raw-rotated-token',
                expiresAt: NOW,
                tokenGeneration: 2,
            },
        })
    })

    it('answers typed NOT_FOUND when the instance is unknown or revoked', async () => {
        const world = makeWorld({ rotated: null })
        await expect(
            callProcedure(
                controller.rotate(),
                { instanceId: INSTANCE_ID },
                world.context
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            message: 'App instance not found',
        })
        expect(world.rotate).toHaveBeenCalledWith(INSTANCE_ID)
    })

    it('refuses an anonymous caller before rotating', async () => {
        const world = makeWorld({ session: null })
        await expect(
            callProcedure(
                controller.rotate(),
                { instanceId: INSTANCE_ID },
                world.context
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(world.rotate).not.toHaveBeenCalled()
    })
})
