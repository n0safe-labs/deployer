import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    PublicAccessPoint,
    type PublicAccessPointShape,
} from '@/core/ports/public-access-point.port'

import {
    GitlabAppsStore,
    type GitlabAppsStoreShape,
} from '../repositories/gitlab-apps.repository'

import { GitlabAppsController } from './gitlab-account.controller'

// Authentication and role checks are the shared middlewares' concern; here they let the call
// through so the rest of the chain (Effect context, the `.effect()` boundary, failure handling) runs for real.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async () => {
        const { os } = await import('@orpc/server')
        const passThrough = () => os.$context().middleware(({ next }) => next())
        return { requireAuth: passThrough, requirePlatformRole: passThrough }
    }
)

const now = new Date('2026-10-29T10:00:00.000Z')
const row = {
    id: 'g1',
    name: 'main',
    url: 'https://gitlab.example.com',
    accessToken: 'tok',
    webhookSecret: null as string | null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
}
const listed = {
    id: 'g1',
    name: 'main',
    url: 'https://gitlab.example.com',
    isActive: true,
    webhookConfigured: true,
    createdAt: now,
    updatedAt: now,
}
const lastDelivery = {
    deliveryId: 'event-uuid-1',
    event: 'merge_request',
    receivedAt: now,
}

describe('GitlabAppsController', () => {
    const store = {
        list: vi.fn(() => Effect.succeed([listed])),
        findByName: vi.fn((_name: string) =>
            Effect.succeed<{ id: string } | null>(null)
        ),
        findById: vi.fn((_id: string) =>
            Effect.succeed<typeof row | null>(row)
        ),
        create: vi.fn((_input: unknown) =>
            Effect.succeed<typeof row | null>(row)
        ),
        updateById: vi.fn((_id: string, _values: unknown) =>
            Effect.succeed<typeof row | null>({
                ...row,
                webhookSecret: 'new-secret',
            })
        ),
        findLastDelivery: vi.fn((_id: string) =>
            Effect.succeed<typeof lastDelivery | null>(lastDelivery)
        ),
        findLastPreviewUrl: vi.fn((_url: string) =>
            Effect.succeed<string | null>('https://preview-pr-7.example.com')
        ),
        deleteById: vi.fn((_id: string) =>
            Effect.succeed<{ id: string } | null>({ id: 'g1' })
        ),
    }
    const accessPoint = {
        getAccessPoint: vi.fn(() =>
            Effect.succeed({
                configured: true,
                publicUrl: 'https://deploy.example.com/',
                reachable: true,
            })
        ),
    }
    const context = {
        ...effectContext(
            Context.make(
                GitlabAppsStore,
                store as unknown as GitlabAppsStoreShape
            ).pipe(
                Context.add(
                    PublicAccessPoint,
                    accessPoint as unknown as PublicAccessPointShape
                ),
                // The access middleware needs the resolved actor and a policy; `off` is the default.
                Context.add(AccessPolicy, {
                    store: {
                        capabilities: () =>
                            Promise.resolve({ permissions: [], sources: [] }),
                    },
                    mode: 'off' as const,
                }),
                Context.add(CurrentActor, Actor.user('u1', 'admin'))
            )
        ),
        auth: { user: { id: 'u1', role: 'admin' } },
        request: { headers: { 'x-correlation-id': 'c-1' } },
    }
    const controller = new GitlabAppsController()
    const call = <T>(implementation: unknown, input: unknown = {}) =>
        callProcedure<T>(implementation, input, context)

    beforeEach(() => {
        vi.clearAllMocks()
        store.findByName.mockReturnValue(Effect.succeed(null))
        store.findById.mockReturnValue(Effect.succeed(row))
        store.create.mockReturnValue(Effect.succeed(row))
        store.updateById.mockReturnValue(
            Effect.succeed({ ...row, webhookSecret: 'new-secret' })
        )
        store.findLastDelivery.mockReturnValue(Effect.succeed(lastDelivery))
        store.findLastPreviewUrl.mockReturnValue(
            Effect.succeed('https://preview-pr-7.example.com')
        )
        store.deleteById.mockReturnValue(Effect.succeed({ id: 'g1' }))
    })

    it('lists the accounts without the token, with webhook status and last activity', async () => {
        const result = await call<{ apps: unknown[]; total: number }>(
            controller.list()
        )

        expect(result.total).toBe(1)
        expect(result.apps[0]).toEqual({
            id: 'g1',
            name: 'main',
            url: 'https://gitlab.example.com',
            isActive: true,
            webhookConfigured: true,
            webhookUrl: 'https://deploy.example.com/webhooks/gitlab',
            lastDelivery: {
                deliveryId: 'event-uuid-1',
                event: 'merge_request',
                receivedAt: now.toISOString(),
            },
            lastPreviewUrl: 'https://preview-pr-7.example.com',
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
        })
    })

    it('creates an account with an optional webhook secret', async () => {
        store.create.mockReturnValue(
            Effect.succeed({ ...row, webhookSecret: 'hook-secret' })
        )
        const result = await call(controller.create(), {
            name: 'main',
            url: 'https://gitlab.example.com',
            accessToken: 'tok',
            webhookSecret: 'hook-secret',
        })

        expect(result).toMatchObject({
            id: 'g1',
            name: 'main',
            webhookConfigured: true,
            webhookUrl: 'https://deploy.example.com/webhooks/gitlab',
        })
        expect(store.create).toHaveBeenCalledWith({
            name: 'main',
            url: 'https://gitlab.example.com',
            accessToken: 'tok',
            webhookSecret: 'hook-secret',
        })
    })

    it('refuses a name that is already taken with a conflict, creating nothing', async () => {
        store.findByName.mockReturnValue(Effect.succeed({ id: 'g0' }))

        await expect(
            call(controller.create(), {
                name: 'main',
                url: 'https://gitlab.example.com',
                accessToken: 'tok',
            })
        ).rejects.toMatchObject({
            code: 'CONFLICT',
            message: "A GitLab account named 'main' already exists",
        })
        expect(store.create).not.toHaveBeenCalled()
    })

    it('refuses an instance URL that is not a URL', async () => {
        await expect(
            call(controller.create(), {
                name: 'main',
                url: 'not a url',
                accessToken: 'tok',
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Invalid GitLab URL: not a url',
        })
        expect(store.create).not.toHaveBeenCalled()
    })

    it('refuses when the insert returned no row', async () => {
        store.create.mockReturnValue(Effect.succeed(null))

        await expect(
            call(controller.create(), {
                name: 'main',
                url: 'https://gitlab.example.com',
                accessToken: 'tok',
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Failed to create GitLab account',
        })
    })

    it('rotates the webhook secret through update', async () => {
        const result = await call(controller.update(), {
            params: { id: 'g1' },
            body: { webhookSecret: 'new-secret' },
        })

        expect(store.updateById).toHaveBeenCalledWith('g1', {
            webhookSecret: 'new-secret',
        })
        expect(result).toMatchObject({
            webhookConfigured: true,
            webhookUrl: 'https://deploy.example.com/webhooks/gitlab',
        })
    })

    it('clears the webhook secret when update passes null', async () => {
        store.updateById.mockReturnValue(
            Effect.succeed({ ...row, webhookSecret: null })
        )

        const result = await call(controller.update(), {
            params: { id: 'g1' },
            body: { webhookSecret: null },
        })

        expect(store.updateById).toHaveBeenCalledWith('g1', {
            webhookSecret: null,
        })
        expect(result).toMatchObject({ webhookConfigured: false })
    })

    it('deletes an account', async () => {
        expect(
            await call(controller.delete(), { params: { id: 'g1' } })
        ).toEqual({ success: true })
    })

    it('answers not-found when the account to delete does not exist', async () => {
        store.deleteById.mockReturnValue(Effect.succeed(null))

        await expect(
            call(controller.delete(), { params: { id: 'gone' } })
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            message: "GitLab account 'gone' not found",
        })
    })
})
