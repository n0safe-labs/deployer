import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { RuntimeForbidden } from '../../../core/runtime.errors'

import { DockerContainers } from '../domains/containers/orchestration/docker-containers/docker-containers.service'
import { ContainerTenancy } from '../domains/containers/runtime/container-tenancy/container-tenancy'

import { DockerController } from './docker.controller'

const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const call = <T>(implementation: unknown, input: unknown) =>
    callProcedure<T>(implementation, input, {
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'u1', role: 'operator' },
        },
        request: { headers: { 'x-correlation-id': 'c-1' } },
        ...effectContext(
            Context.empty().pipe(
                Context.add(AccessPolicy, policy as never),
                Context.add(CurrentActor, Actor.user('u1', 'operator', 's1')),
                Context.add(DockerContainers, {
                    getTerminalSession: () =>
                        Effect.succeed({
                            sessionId: 's1',
                            containerId: 'foreign-container',
                            status: 'closed' as const,
                            latestSequence: 2,
                        }),
                    terminalSessions: () =>
                        Effect.succeed({
                            containerId: 'foreign-container',
                            generatedAt: new Date(),
                            sessions: [],
                        }),
                    terminalHistory: () =>
                        Effect.succeed({
                            sessionId: 's1',
                            generatedAt: new Date(),
                            closed: true,
                            latestSequence: 2,
                            events: [],
                        }),
                } as never),
                Context.add(ContainerTenancy, {
                    assertAccess: () =>
                        Effect.fail(
                            new RuntimeForbidden({
                                reason: 'You are not a member of this organization',
                            })
                        ),
                } as never)
            )
        ),
    })

const controller = new DockerController()

describe('container terminal history tenancy', () => {
    it('refuses reading history for a session container outside the caller tenant', async () => {
        await expect(
            call(controller.readContainerTerminalHistory(), {
                query: { sessionId: 's1' },
            })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining('not a member') as string,
        })
    })

    it('refuses listing sessions for a container outside the caller tenant', async () => {
        await expect(
            call(controller.listContainerTerminalSessions(), {
                query: { containerId: 'foreign-container' },
            })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })
})
