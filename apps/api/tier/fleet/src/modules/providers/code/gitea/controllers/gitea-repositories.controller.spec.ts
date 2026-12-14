import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    GiteaAppsStore,
    type GiteaAppsStoreShape,
} from '../repositories/gitea-apps.repository'
import {
    GiteaApi,
    type GiteaApiShape,
} from '../services/gitea-api/gitea-api.service'

import { GiteaRepositoriesController } from './gitea-repositories.controller'

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async () => {
        const { os } = await import('@orpc/server')
        const passThrough = () => os.$context().middleware(({ next }) => next())
        return { requireAuth: passThrough, requirePlatformRole: passThrough }
    }
)

const account = {
    id: 'g1',
    name: 'main',
    url: 'https://gitea.example.com',
    username: 'acme',
    accessToken: 'tok',
    webhookSecret: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
}

const repo = {
    id: 1,
    name: 'app',
    fullName: 'acme/app',
    owner: 'acme',
    description: null,
    private: true,
    defaultBranch: 'main',
    htmlUrl: 'https://gitea.example.com/acme/app',
    cloneUrl: 'https://gitea.example.com/acme/app.git',
    sshUrl: null,
    language: 'TypeScript',
    updatedAt: '2026-12-05T10:00:00.000Z',
}

const page = <T>(items: T[]) => ({
    items,
    page: 2,
    limit: 10,
    nextPage: 3,
    truncated: true,
})

describe('GiteaRepositoriesController', () => {
    const store = {
        findById: vi.fn((_id: string) =>
            Effect.succeed<typeof account | null>(account)
        ),
        findFirstActive: vi.fn(() =>
            Effect.succeed<typeof account | null>(account)
        ),
    }
    const api = {
        listRepositories: vi.fn((_input: unknown) =>
            Effect.succeed(page([repo]))
        ),
        listBranches: vi.fn((_input: unknown) =>
            Effect.succeed(
                page([{ name: 'main', sha: 'a'.repeat(40), protected: true }])
            )
        ),
        listTags: vi.fn((_input: unknown) =>
            Effect.succeed(page([{ name: 'v1.0.0', sha: 'b'.repeat(40) }]))
        ),
    }
    const context = {
        ...effectContext(
            Context.make(
                GiteaAppsStore,
                store as unknown as GiteaAppsStoreShape
            ).pipe(
                Context.add(GiteaApi, api as unknown as GiteaApiShape),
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
    const controller = new GiteaRepositoriesController()
    const call = <T>(implementation: unknown, input: unknown = {}) =>
        callProcedure<T>(implementation, input, context)

    beforeEach(() => {
        vi.clearAllMocks()
        store.findById.mockReturnValue(Effect.succeed(account))
        store.findFirstActive.mockReturnValue(Effect.succeed(account))
        api.listRepositories.mockReturnValue(Effect.succeed(page([repo])))
        api.listBranches.mockReturnValue(
            Effect.succeed(
                page([{ name: 'main', sha: 'a'.repeat(40), protected: true }])
            )
        )
        api.listTags.mockReturnValue(
            Effect.succeed(page([{ name: 'v1.0.0', sha: 'b'.repeat(40) }]))
        )
    })

    it('lists one bounded repository page with the account and next page', async () => {
        const result = await call(controller.listRepos(), {
            query: { accountId: 'g1', page: 2, limit: 10 },
        })

        expect(api.listRepositories).toHaveBeenCalledWith({
            url: 'https://gitea.example.com',
            accessToken: 'tok',
            page: 2,
            limit: 10,
        })
        expect(result).toEqual({
            accountId: 'g1',
            repos: [repo],
            page: 2,
            limit: 10,
            nextPage: 3,
            truncated: true,
        })
    })

    it('uses the first active account when none is named', async () => {
        await call(controller.listRepos(), { query: {} })

        expect(store.findFirstActive).toHaveBeenCalled()
        expect(store.findById).not.toHaveBeenCalled()
    })

    it('lists branches and tags for a repository', async () => {
        const branches = await call(controller.listBranches(), {
            params: { owner: 'acme', repo: 'app' },
            query: { accountId: 'g1', limit: 10 },
        })
        expect(branches).toMatchObject({
            accountId: 'g1',
            owner: 'acme',
            repo: 'app',
            branches: [{ name: 'main', sha: 'a'.repeat(40), protected: true }],
            nextPage: 3,
        })

        const tags = await call(controller.listTags(), {
            params: { owner: 'acme', repo: 'app' },
            query: { accountId: 'g1', limit: 10 },
        })
        expect(tags).toMatchObject({
            accountId: 'g1',
            tags: [{ name: 'v1.0.0', sha: 'b'.repeat(40) }],
        })
    })

    it('refuses an inactive named account instead of swapping in another', async () => {
        store.findById.mockReturnValue(
            Effect.succeed({ ...account, isActive: false })
        )

        await expect(
            call(controller.listRepos(), { query: { accountId: 'g1' } })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: "Gitea account 'main' is inactive",
        })
        expect(api.listRepositories).not.toHaveBeenCalled()
    })

    it('refuses to browse when no account is configured', async () => {
        store.findFirstActive.mockReturnValue(Effect.succeed(null))

        await expect(
            call(controller.listRepos(), { query: {} })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'No active Gitea account is configured',
        })
    })

    it('answers not-found for an unknown named account', async () => {
        store.findById.mockReturnValue(Effect.succeed(null))

        await expect(
            call(controller.listRepos(), { query: { accountId: 'gone' } })
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            message: "Gitea account 'gone' not found",
        })
    })
})
