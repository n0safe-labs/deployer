import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import {
    SessionResolver,
    type SessionResolverShape,
} from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { FleetInvalid } from '@/core/fleet.errors'
import {
    PublicAccessPoint,
    type PublicAccessPointShape,
} from '@/core/ports/public-access-point.port'

import {
    GiteaAppsStore,
    type GiteaAppsStoreShape,
} from '../repositories/gitea-apps.repository'
import {
    GiteaApi,
    type GiteaApiShape,
} from '../services/gitea-api/gitea-api.service'

import { GiteaAppsController } from './gitea-account.controller'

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

const now = new Date('2026-12-05T10:00:00.000Z')
const row = {
    id: 'g1',
    name: 'main',
    url: 'https://gitea.example.com',
    username: 'acme',
    accessToken: 'tok',
    webhookSecret: null as string | null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
}
const listed = {
    id: 'g1',
    name: 'main',
    url: 'https://gitea.example.com',
    username: 'acme',
    isActive: true,
    webhookConfigured: true,
    createdAt: now,
    updatedAt: now,
}
const lastDelivery = {
    deliveryId: 'delivery-1',
    event: 'pull_request',
    receivedAt: now,
}

describe('GiteaAppsController', () => {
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
    const api = {
        validateAccount: vi.fn((_input: unknown) =>
            Effect.succeed({ login: 'acme' })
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
                GiteaAppsStore,
                store as unknown as GiteaAppsStoreShape
            ).pipe(
                Context.add(GiteaApi, api as unknown as GiteaApiShape),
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
                Context.add(CurrentActor, Actor.user('u1', 'admin')),
                // The auth middleware resolves the caller through this port; the
                // spec's mocked middleware lets the call through, so the port only
                // has to exist for any direct yield to resolve.
                Context.add(SessionResolver, {
                    resolve: () => Effect.succeed(null),
                } as unknown as SessionResolverShape)
            )
        ),
        auth: { user: { id: 'u1', role: 'admin' } },
        request: { headers: { 'x-correlation-id': 'c-1' } },
    }
    const controller = new GiteaAppsController()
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
        api.validateAccount.mockReturnValue(Effect.succeed({ login: 'acme' }))
    })

    it('lists the accounts without the token, with webhook status and last activity', async () => {
        const result = await call<{ apps: unknown[]; total: number }>(
            controller.list()
        )

        expect(result.total).toBe(1)
        expect(result.apps[0]).toEqual({
            id: 'g1',
            name: 'main',
            url: 'https://gitea.example.com',
            username: 'acme',
            isActive: true,
            webhookConfigured: true,
            webhookUrl: 'https://deploy.example.com/webhooks/gitea',
            lastDelivery: {
                deliveryId: 'delivery-1',
                event: 'pull_request',
                receivedAt: now.toISOString(),
            },
            lastPreviewUrl: 'https://preview-pr-7.example.com',
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
        })
    })

    it('validates the URL and token and stores the login on create', async () => {
        store.create.mockReturnValue(
            Effect.succeed({ ...row, webhookSecret: 'hook-secret' })
        )
        const result = await call(controller.create(), {
            name: 'main',
            url: 'https://gitea.example.com/',
            accessToken: ' tok ',
            webhookSecret: 'hook-secret',
        })

        expect(api.validateAccount).toHaveBeenCalledWith({
            url: 'https://gitea.example.com',
            accessToken: 'tok',
        })
        expect(store.create).toHaveBeenCalledWith({
            name: 'main',
            url: 'https://gitea.example.com',
            username: 'acme',
            accessToken: 'tok',
            webhookSecret: 'hook-secret',
        })
        expect(result).toMatchObject({
            id: 'g1',
            username: 'acme',
            webhookConfigured: true,
            webhookUrl: 'https://deploy.example.com/webhooks/gitea',
        })
    })

    it('keeps a subpath and drops only the trailing slash', async () => {
        await call(controller.create(), {
            name: 'main',
            url: 'https://example.com/gitea/',
            accessToken: 'tok',
        })

        expect(api.validateAccount).toHaveBeenCalledWith({
            url: 'https://example.com/gitea',
            accessToken: 'tok',
        })
    })

    it('refuses a URL that is not http(s), creating nothing', async () => {
        await expect(
            call(controller.create(), {
                name: 'main',
                url: 'ftp://gitea.example.com',
                accessToken: 'tok',
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Invalid Gitea URL: ftp://gitea.example.com',
        })
        expect(api.validateAccount).not.toHaveBeenCalled()
        expect(store.create).not.toHaveBeenCalled()
    })

    it('refuses a token Gitea rejects, creating nothing', async () => {
        api.validateAccount.mockReturnValue(
            Effect.fail(
                new FleetInvalid({
                    reason: 'Gitea rejected the stored access token.',
                })
            ) as never
        )

        await expect(
            call(controller.create(), {
                name: 'main',
                url: 'https://gitea.example.com',
                accessToken: 'bad',
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Gitea rejected the stored access token.',
        })
        expect(store.create).not.toHaveBeenCalled()
    })

    it('refuses a name that is already taken with a conflict, creating nothing', async () => {
        store.findByName.mockReturnValue(Effect.succeed({ id: 'g0' }))

        await expect(
            call(controller.create(), {
                name: 'main',
                url: 'https://gitea.example.com',
                accessToken: 'tok',
            })
        ).rejects.toMatchObject({
            code: 'CONFLICT',
            message: "A Gitea account named 'main' already exists",
        })
        expect(store.create).not.toHaveBeenCalled()
    })

    it('re-validates only when the URL or token changes', async () => {
        await call(controller.update(), {
            params: { id: 'g1' },
            body: { name: 'renamed' },
        })
        expect(api.validateAccount).not.toHaveBeenCalled()

        api.validateAccount.mockReturnValue(Effect.succeed({ login: 'other' }))
        store.updateById.mockReturnValue(
            Effect.succeed({ ...row, username: 'other' })
        )
        await call(controller.update(), {
            params: { id: 'g1' },
            body: { accessToken: 'new-token' },
        })
        expect(api.validateAccount).toHaveBeenCalledWith({
            url: 'https://gitea.example.com',
            accessToken: 'new-token',
        })
        expect(store.updateById).toHaveBeenLastCalledWith('g1', {
            accessToken: 'new-token',
            username: 'other',
        })
    })

    it('pauses an account and clears the webhook secret without touching the token', async () => {
        store.updateById.mockReturnValue(
            Effect.succeed({ ...row, isActive: false, webhookSecret: null })
        )

        const result = await call(controller.update(), {
            params: { id: 'g1' },
            body: { isActive: false, webhookSecret: null },
        })

        expect(store.updateById).toHaveBeenCalledWith('g1', {
            isActive: false,
            webhookSecret: null,
        })
        expect(result).toMatchObject({
            isActive: false,
            webhookConfigured: false,
        })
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
            message: "Gitea account 'gone' not found",
        })
    })
})
