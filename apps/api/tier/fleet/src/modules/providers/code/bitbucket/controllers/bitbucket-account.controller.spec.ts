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
    BitbucketAppsStore,
    type BitbucketAppsStoreShape,
} from '../repositories/bitbucket-apps.repository'
import {
    BitbucketApi,
    type BitbucketApiShape,
} from '../services/bitbucket-api/bitbucket-api.service'

import {
    BitbucketAppsController,
    bitbucketAppStatus,
} from './bitbucket-account.controller'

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
    id: 'bb-1',
    name: 'main',
    workspace: 'acme',
    username: 'deploy-bot',
    authType: 'app_password',
    accessToken: 'app-password',
    webhookSecret: null as string | null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
}
const listed = {
    id: 'bb-1',
    name: 'main',
    workspace: 'acme',
    username: 'deploy-bot',
    authType: 'app_password',
    isActive: true,
    webhookConfigured: true,
    createdAt: now,
    updatedAt: now,
}
const lastDelivery = {
    deliveryId: 'derived:event-1',
    event: 'push',
    receivedAt: now,
}

describe('BitbucketAppsController', () => {
    const store = {
        list: vi.fn(() => Effect.succeed([listed])),
        findByName: vi.fn((_name: string) =>
            Effect.succeed<{ id: string } | null>(null)
        ),
        findByWorkspace: vi.fn((_workspace: string) =>
            Effect.succeed<{ id: string; workspace: string } | null>(null)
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
        findLastPreviewUrl: vi.fn((_workspace: string) =>
            Effect.succeed<string | null>('https://preview-pr-7.example.com')
        ),
        deleteById: vi.fn((_id: string) =>
            Effect.succeed<{ id: string } | null>({ id: 'bb-1' })
        ),
    }
    const api = {
        validateAccount: vi.fn((_input: unknown) =>
            Effect.succeed({
                workspace: 'acme',
                workspaceName: 'Acme',
                username: 'deploy-bot',
            })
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
                BitbucketAppsStore,
                store as unknown as BitbucketAppsStoreShape
            ).pipe(
                Context.add(BitbucketApi, api as unknown as BitbucketApiShape),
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
    const controller = new BitbucketAppsController()
    const call = <T>(implementation: unknown, input: unknown = {}) =>
        callProcedure<T>(implementation, input, context)

    beforeEach(() => {
        vi.clearAllMocks()
        store.findByName.mockReturnValue(Effect.succeed(null))
        store.findByWorkspace.mockReturnValue(Effect.succeed(null))
        store.findById.mockReturnValue(Effect.succeed(row))
        store.create.mockReturnValue(Effect.succeed(row))
        store.updateById.mockReturnValue(
            Effect.succeed({ ...row, webhookSecret: 'new-secret' })
        )
        store.findLastDelivery.mockReturnValue(Effect.succeed(lastDelivery))
        store.findLastPreviewUrl.mockReturnValue(
            Effect.succeed('https://preview-pr-7.example.com')
        )
        store.deleteById.mockReturnValue(Effect.succeed({ id: 'bb-1' }))
        api.validateAccount.mockReturnValue(
            Effect.succeed({
                workspace: 'acme',
                workspaceName: 'Acme',
                username: 'deploy-bot',
            })
        )
    })

    it('maps account state to the one status value the UI renders', () => {
        expect(
            bitbucketAppStatus({ isActive: false, webhookConfigured: true })
        ).toBe('disabled')
        expect(
            bitbucketAppStatus({ isActive: true, webhookConfigured: true })
        ).toBe('ready')
        expect(
            bitbucketAppStatus({ isActive: true, webhookConfigured: false })
        ).toBe('webhook_missing')
    })

    it('lists accounts without the token, with webhook status and last activity', async () => {
        const result = await call<{ apps: unknown[]; total: number }>(
            controller.list()
        )

        expect(result.total).toBe(1)
        expect(result.apps[0]).toEqual({
            id: 'bb-1',
            name: 'main',
            workspace: 'acme',
            username: 'deploy-bot',
            authType: 'app_password',
            isActive: true,
            status: 'ready',
            webhookConfigured: true,
            webhookUrl: 'https://deploy.example.com/webhooks/bitbucket',
            lastDelivery: {
                deliveryId: 'derived:event-1',
                event: 'push',
                receivedAt: now.toISOString(),
            },
            lastPreviewUrl: 'https://preview-pr-7.example.com',
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
        })
    })

    it('creates an account after validating the workspace and credential', async () => {
        store.create.mockReturnValue(
            Effect.succeed({ ...row, webhookSecret: 'hook-secret' })
        )
        const result = await call(controller.create(), {
            name: 'main',
            workspace: 'Acme',
            username: 'deploy-bot',
            authType: 'app_password',
            accessToken: 'app-password',
            webhookSecret: 'hook-secret',
        })

        expect(api.validateAccount).toHaveBeenCalledWith({
            workspace: 'acme',
            username: 'deploy-bot',
            authType: 'app_password',
            accessToken: 'app-password',
        })
        expect(store.create).toHaveBeenCalledWith({
            name: 'main',
            workspace: 'acme',
            username: 'deploy-bot',
            authType: 'app_password',
            accessToken: 'app-password',
            isActive: true,
            webhookSecret: 'hook-secret',
        })
        expect(result).toMatchObject({
            id: 'bb-1',
            status: 'ready',
            webhookUrl: 'https://deploy.example.com/webhooks/bitbucket',
        })
    })

    it('refuses a workspace that is not a single URL segment', async () => {
        await expect(
            call(controller.create(), {
                name: 'main',
                workspace: 'acme/nested',
                username: 'deploy-bot',
                authType: 'app_password',
                accessToken: 'app-password',
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Invalid Bitbucket workspace: acme/nested',
        })
        expect(store.create).not.toHaveBeenCalled()
    })

    it('refuses a workspace already owned by another account', async () => {
        store.findByWorkspace.mockReturnValue(
            Effect.succeed({ id: 'bb-0', workspace: 'acme' })
        )

        await expect(
            call(controller.create(), {
                name: 'main',
                workspace: 'acme',
                username: 'deploy-bot',
                authType: 'app_password',
                accessToken: 'app-password',
            })
        ).rejects.toMatchObject({
            code: 'CONFLICT',
            message: "A Bitbucket account for workspace 'acme' already exists",
        })
        expect(api.validateAccount).not.toHaveBeenCalled()
        expect(store.create).not.toHaveBeenCalled()
    })

    it('does not call Bitbucket for a pause-only update', async () => {
        store.updateById.mockReturnValue(
            Effect.succeed({
                ...row,
                webhookSecret: 'new-secret',
                isActive: false,
            })
        )
        const result = await call(controller.update(), {
            params: { id: 'bb-1' },
            body: { isActive: false },
        })

        expect(api.validateAccount).not.toHaveBeenCalled()
        expect(store.updateById).toHaveBeenCalledWith('bb-1', {
            isActive: false,
        })
        expect(result).toMatchObject({ status: 'disabled' })
    })

    it('clears the webhook secret when update passes null', async () => {
        store.updateById.mockReturnValue(
            Effect.succeed({ ...row, webhookSecret: null })
        )

        const result = await call(controller.update(), {
            params: { id: 'bb-1' },
            body: { webhookSecret: null },
        })

        expect(store.updateById).toHaveBeenCalledWith('bb-1', {
            webhookSecret: null,
        })
        expect(result).toMatchObject({
            webhookConfigured: false,
            status: 'webhook_missing',
        })
    })

    it('refuses to leave an app-password account without a username', async () => {
        // The schema permits null; the controller decides from the effective row.
        await expect(
            call(controller.update(), {
                params: { id: 'bb-1' },
                body: { username: null },
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'A Bitbucket username is required for an app password',
        })
        expect(api.validateAccount).not.toHaveBeenCalled()
    })

    it('deletes an account', async () => {
        expect(
            await call(controller.delete(), { params: { id: 'bb-1' } })
        ).toEqual({ success: true })
    })

    it('answers not-found when the account to delete does not exist', async () => {
        store.deleteById.mockReturnValue(Effect.succeed(null))

        await expect(
            call(controller.delete(), { params: { id: 'gone' } })
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            message: "Bitbucket account 'gone' not found",
        })
    })
})
