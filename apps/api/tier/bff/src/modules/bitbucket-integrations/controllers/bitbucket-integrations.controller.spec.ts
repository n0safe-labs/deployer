/* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest matchers are `any` */
import { ORPCError } from '@orpc/client'
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { BitbucketIntegrationsService } from '../services/bitbucket-integrations.service'

import { BitbucketIntegrationsController } from './bitbucket-integrations.controller'

const ACCOUNT = {
    id: 'bb-1',
    name: 'Acme',
    workspace: 'acme',
    username: 'bot',
    authType: 'app_password' as const,
    isActive: true,
    status: 'ready' as const,
    webhookConfigured: true,
    webhookUrl: 'https://deployer.example.com/webhooks/bitbucket',
    lastDelivery: null,
    lastPreviewUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
}

const WORKSPACES = {
    accountId: 'bb-1',
    workspaces: [{ uuid: '{workspace}', slug: 'acme', name: 'Acme' }],
    page: 1,
    limit: 30,
    nextPage: null,
    truncated: false,
}

const REPOS = {
    accountId: 'bb-1',
    workspace: 'acme',
    repos: [],
    page: 1,
    limit: 30,
    nextPage: null,
    truncated: false,
}

const BRANCHES = {
    accountId: 'bb-1',
    workspace: 'acme',
    repo: 'api',
    branches: [],
    page: 1,
    limit: 30,
    nextPage: null,
    truncated: false,
}

const TAGS = {
    accountId: 'bb-1',
    workspace: 'acme',
    repo: 'api',
    tags: [],
    page: 1,
    limit: 30,
    nextPage: null,
    truncated: false,
}

const CREATE_BODY = {
    name: 'Acme',
    workspace: 'acme',
    username: 'bot',
    authType: 'app_password' as const,
    accessToken: 'bb-access-token',
    webhookSecret: 'bb-webhook-secret',
}

function makeWorld(role: string | null) {
    const bitbucket = {
        createAccount: vi.fn(() => Effect.succeed(ACCOUNT)),
        updateAccount: vi.fn(() => Effect.succeed(ACCOUNT)),
        deleteAccount: vi.fn(() => Effect.succeed({ id: 'bb-1' })),
        listWorkspaces: vi.fn(() => Effect.succeed(WORKSPACES)),
        listRepos: vi.fn(() => Effect.succeed(REPOS)),
        listBranches: vi.fn(() => Effect.succeed(BRANCHES)),
        listTags: vi.fn(() => Effect.succeed(TAGS)),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: { id: 'user-1', role },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(BitbucketIntegrationsService, bitbucket)),
    }
    return { bitbucket, context }
}

const controller = new BitbucketIntegrationsController()

describe('Bitbucket integrations access', () => {
    it('lets an operator browse workspaces, repositories, branches and tags', async () => {
        const { bitbucket, context } = makeWorld('operator')

        await expect(
            call(
                controller.bitbucketWorkspaces(),
                { query: { accountId: 'bb-1', page: 2 } },
                { context }
            )
        ).resolves.toEqual(WORKSPACES)
        await expect(
            call(
                controller.bitbucketRepos(),
                { query: { workspace: 'acme' } },
                { context }
            )
        ).resolves.toEqual(REPOS)
        await expect(
            call(
                controller.bitbucketBranches(),
                {
                    params: { workspace: 'acme', repo: 'api' },
                    query: { page: 1 },
                },
                { context }
            )
        ).resolves.toEqual(BRANCHES)
        await expect(
            call(
                controller.bitbucketTags(),
                {
                    params: { workspace: 'acme', repo: 'api' },
                    query: { limit: 10 },
                },
                { context }
            )
        ).resolves.toEqual(TAGS)

        expect(bitbucket.listWorkspaces).toHaveBeenCalledWith({
            accountId: 'bb-1',
            page: 2,
        })
        expect(bitbucket.listRepos).toHaveBeenCalledWith({ workspace: 'acme' })
        expect(bitbucket.listBranches).toHaveBeenCalledWith('acme', 'api', {
            page: 1,
        })
        expect(bitbucket.listTags).toHaveBeenCalledWith('acme', 'api', {
            limit: 10,
        })
    })

    it('refuses an operator who tries to change an account and never reaches the service', async () => {
        const { bitbucket, context } = makeWorld('operator')

        await expect(
            call(controller.bitbucketAccountCreate(), CREATE_BODY, { context })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining('superAdmin, admin'),
        })
        await expect(
            call(
                controller.bitbucketAccountUpdate(),
                { params: { id: 'bb-1' }, body: { name: 'Renamed' } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.bitbucketAccountDelete(),
                { params: { id: 'bb-1' } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        expect(bitbucket.createAccount).not.toHaveBeenCalled()
        expect(bitbucket.updateAccount).not.toHaveBeenCalled()
        expect(bitbucket.deleteAccount).not.toHaveBeenCalled()
    })

    it('refuses a viewer who tries to browse and never reaches the service', async () => {
        const { bitbucket, context } = makeWorld('viewer')

        await expect(
            call(controller.bitbucketWorkspaces(), { query: {} }, { context })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining('superAdmin, admin, operator'),
        })
        expect(bitbucket.listWorkspaces).not.toHaveBeenCalled()
    })

    it('refuses an anonymous caller with 401', async () => {
        const { bitbucket, context } = makeWorld(null)

        await expect(
            call(controller.bitbucketRepos(), { query: {} }, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(bitbucket.listRepos).not.toHaveBeenCalled()
    })

    it('lets an admin create, update and delete, forwarding the exact bodies', async () => {
        const { bitbucket, context } = makeWorld('admin')

        await expect(
            call(controller.bitbucketAccountCreate(), CREATE_BODY, { context })
        ).resolves.toEqual(ACCOUNT)
        await expect(
            call(
                controller.bitbucketAccountUpdate(),
                {
                    params: { id: 'bb-1' },
                    body: { name: 'Renamed', webhookSecret: null },
                },
                { context }
            )
        ).resolves.toEqual(ACCOUNT)
        await expect(
            call(
                controller.bitbucketAccountDelete(),
                { params: { id: 'bb-1' } },
                { context }
            )
        ).resolves.toEqual({ id: 'bb-1' })

        expect(bitbucket.createAccount).toHaveBeenCalledWith(CREATE_BODY)
        expect(bitbucket.updateAccount).toHaveBeenCalledWith('bb-1', {
            name: 'Renamed',
            webhookSecret: null,
        })
        expect(bitbucket.deleteAccount).toHaveBeenCalledWith('bb-1')
    })

    it('never puts a credential in the account answer', async () => {
        const { context } = makeWorld('admin')

        const answer = await call(
            controller.bitbucketAccountCreate(),
            CREATE_BODY,
            { context }
        )
        const body = JSON.stringify(answer)

        expect(body).not.toContain('bb-access-token')
        expect(body).not.toContain('bb-webhook-secret')
        expect(body).not.toContain('accessToken')
        expect(body).not.toContain('webhookSecret')
    })

    it('lets a fleet refusal through with its code and message intact', async () => {
        const { bitbucket, context } = makeWorld('admin')
        const failure = new ORPCError('CONFLICT', {
            message: "A Bitbucket account named 'Acme' already exists",
        })
        bitbucket.createAccount.mockReturnValue(Effect.fail(failure) as never)

        await expect(
            call(controller.bitbucketAccountCreate(), CREATE_BODY, { context })
        ).rejects.toMatchObject({
            code: 'CONFLICT',
            message: "A Bitbucket account named 'Acme' already exists",
        })
    })
})
