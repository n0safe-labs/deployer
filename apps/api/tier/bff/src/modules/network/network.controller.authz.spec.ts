import { Context } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NetworkController } from './controllers/network.controller'

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        return {
            ...actual,
            requireAuth: () => os.$context().middleware(({ next }) => next()),
        }
    }
)

const asRole = (role: string) => ({
    ...effectContext(
        Context.make(AccessPolicy, {
            store: {
                capabilities: () =>
                    Promise.resolve({ permissions: [], sources: [] }),
            },
            mode: 'off' as const,
        }).pipe(Context.add(CurrentActor, Actor.user('u1', role)))
    ),
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'u1', role },
    },
})

const anonymous = {
    ...effectContext(
        Context.make(AccessPolicy, {
            store: {
                capabilities: () =>
                    Promise.resolve({ permissions: [], sources: [] }),
            },
            mode: 'off' as const,
        }).pipe(Context.add(CurrentActor, Actor.user('anon', 'viewer')))
    ),
}

const call = (implementation: unknown, input: unknown, role: string) =>
    callProcedure(implementation, input, asRole(role))

const controller = new NetworkController()

const dockerCalls: [string, () => unknown, unknown][] = [
    [
        'createDockerNetwork',
        () => controller.createDockerNetwork(),
        { name: 'app-net', driver: 'bridge' },
    ],
    [
        'removeDockerNetwork',
        () => controller.removeDockerNetwork(),
        { networkIdOrName: 'app-net' },
    ],
    [
        'connectDockerNetwork',
        () => controller.connectDockerNetwork(),
        { networkIdOrName: 'app-net', containerId: 'c1' },
    ],
    [
        'disconnectDockerNetwork',
        () => controller.disconnectDockerNetwork(),
        { networkIdOrName: 'app-net', containerId: 'c1' },
    ],
]

describe('NetworkController docker network authorization', () => {
    it.each(dockerCalls)(
        'refuses %s to a viewer (403)',
        async (_name, build, input) => {
            await expect(call(build(), input, 'viewer')).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
    )

    it.each(dockerCalls)(
        'refuses %s to a developer (403)',
        async (_name, build, input) => {
            await expect(
                call(build(), input, 'developer')
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )

    it.each(dockerCalls)(
        'refuses %s anonymously (401)',
        async (_name, build, input) => {
            await expect(
                callProcedure(build() as never, input, anonymous)
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    )
})
