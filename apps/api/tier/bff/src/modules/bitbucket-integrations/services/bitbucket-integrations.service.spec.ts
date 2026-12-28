import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { bitbucketCodeProviderContract } from '@deployer/fleet-contracts'

import { BitbucketIntegrationsClientsPort } from '../bitbucket-integrations.clients.port'

import { BitbucketIntegrationsService } from './bitbucket-integrations.service'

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
    lastDelivery: {
        deliveryId: 'delivery-1',
        event: 'repo:push',
        receivedAt: '2026-12-01T10:00:00.000Z',
    },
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
    repos: [
        {
            uuid: '{repo}',
            slug: 'api',
            name: 'api',
            fullName: 'acme/api',
            workspace: 'acme',
            description: null,
            private: true,
            defaultBranch: 'main',
            htmlUrl: 'https://bitbucket.org/acme/api',
            cloneUrl: 'https://bitbucket.org/acme/api.git',
            language: 'TypeScript',
            updatedAt: '2026-12-01T10:00:00.000Z',
        },
    ],
    page: 1,
    limit: 30,
    nextPage: 2,
    truncated: true,
}

const BRANCHES = {
    accountId: 'bb-1',
    workspace: 'acme',
    repo: 'api',
    branches: [{ name: 'main', sha: 'a'.repeat(40), isDefault: true }],
    page: 1,
    limit: 30,
    nextPage: null,
    truncated: false,
}

const TAGS = {
    accountId: 'bb-1',
    workspace: 'acme',
    repo: 'api',
    tags: [{ name: 'v1.0.0', sha: 'b'.repeat(40) }],
    page: 1,
    limit: 30,
    nextPage: null,
    truncated: false,
}

function makeService() {
    const client = {
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        listWorkspaces: vi.fn(),
        listRepos: vi.fn(),
        listBranches: vi.fn(),
        listTags: vi.fn(),
    }
    const bindEffect = vi.fn(() => client)
    const service = provideTo(
        new BitbucketIntegrationsService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(BitbucketIntegrationsClientsPort, {
                    bindEffect,
                } as never)
            )
    )
    return { service, client, bindEffect }
}

describe('the Bitbucket account client calls', () => {
    it('creates with the exact credential payload and returns the fleet account unchanged', async () => {
        const { service, client, bindEffect } = makeService()
        const input = {
            name: 'Acme',
            workspace: 'acme',
            username: 'bot',
            authType: 'app_password' as const,
            accessToken: 'bb-access-token',
            webhookSecret: 'bb-webhook-secret',
            isActive: true,
        }
        client.create.mockReturnValue(Effect.succeed(ACCOUNT))

        const result = await Effect.runPromise(service.createAccount(input))

        expect(bindEffect).toHaveBeenCalledWith(
            'fleet',
            bitbucketCodeProviderContract
        )
        expect(client.create).toHaveBeenCalledWith(input)
        expect(result).toBe(ACCOUNT)
        expect(JSON.stringify(result)).not.toContain('bb-access-token')
        expect(JSON.stringify(result)).not.toContain('bb-webhook-secret')
    })

    it('updates by id and sends the patch body unchanged', async () => {
        const { service, client } = makeService()
        const body = {
            name: 'Acme Renamed',
            accessToken: 'rotated-token',
            webhookSecret: null,
        }
        client.update.mockReturnValue(Effect.succeed(ACCOUNT))

        const result = await Effect.runPromise(
            service.updateAccount('bb-1', body)
        )

        expect(client.update).toHaveBeenCalledWith({
            params: { id: 'bb-1' },
            body,
        })
        expect(result).toBe(ACCOUNT)
        expect(JSON.stringify(result)).not.toContain('rotated-token')
    })

    it('deletes by id and answers the removed row id', async () => {
        const { service, client } = makeService()
        client.delete.mockReturnValue(Effect.succeed({ success: true }))

        const result = await Effect.runPromise(service.deleteAccount('bb-1'))

        expect(client.delete).toHaveBeenCalledWith({ params: { id: 'bb-1' } })
        expect(result).toEqual({ id: 'bb-1' })
    })
})

describe('the Bitbucket browse passthrough', () => {
    it('passes the workspace page and its account/page filters through', async () => {
        const { service, client } = makeService()
        client.listWorkspaces.mockReturnValue(Effect.succeed(WORKSPACES))

        const result = await Effect.runPromise(
            service.listWorkspaces({ accountId: 'bb-1', page: 2, limit: 50 })
        )

        expect(client.listWorkspaces).toHaveBeenCalledWith({
            query: { accountId: 'bb-1', page: 2, limit: 50 },
        })
        expect(result).toBe(WORKSPACES)
    })

    it('passes the repository page and workspace through', async () => {
        const { service, client } = makeService()
        client.listRepos.mockReturnValue(Effect.succeed(REPOS))

        const result = await Effect.runPromise(
            service.listRepos({
                accountId: 'bb-1',
                workspace: 'acme',
                page: 1,
            })
        )

        expect(client.listRepos).toHaveBeenCalledWith({
            query: { accountId: 'bb-1', workspace: 'acme', page: 1 },
        })
        expect(result).toBe(REPOS)
    })

    it('passes the branch page and its repository path through', async () => {
        const { service, client } = makeService()
        client.listBranches.mockReturnValue(Effect.succeed(BRANCHES))

        const result = await Effect.runPromise(
            service.listBranches('acme', 'api', { page: 3, limit: 10 })
        )

        expect(client.listBranches).toHaveBeenCalledWith({
            params: { workspace: 'acme', repo: 'api' },
            query: { page: 3, limit: 10 },
        })
        expect(result).toBe(BRANCHES)
    })

    it('passes the tag page and its repository path through', async () => {
        const { service, client } = makeService()
        client.listTags.mockReturnValue(Effect.succeed(TAGS))

        const result = await Effect.runPromise(
            service.listTags('acme', 'api', { accountId: 'bb-1' })
        )

        expect(client.listTags).toHaveBeenCalledWith({
            params: { workspace: 'acme', repo: 'api' },
            query: { accountId: 'bb-1' },
        })
        expect(result).toBe(TAGS)
    })
})

describe('the fleet refusal path', () => {
    it.each([
        ['UNAUTHORIZED', 'Authentication required'],
        ['FORBIDDEN', 'You do not have permission for this action'],
        ['NOT_FOUND', "Bitbucket account 'missing' not found"],
        ['CONFLICT', "A Bitbucket account named 'Acme' already exists"],
        ['BAD_REQUEST', 'Invalid Bitbucket workspace: nope/nope'],
    ] as const)(
        're-raises fleet %s from a browse call unchanged',
        async (code, message) => {
            const { service, client } = makeService()
            const failure = new ORPCError(code, { message })
            client.listWorkspaces.mockReturnValue(Effect.fail(failure))

            await expect(
                Effect.runPromise(service.listWorkspaces({}))
            ).rejects.toBe(failure)
        }
    )

    it('re-raises a create conflict with its message and creates nothing twice', async () => {
        const { service, client } = makeService()
        const failure = new ORPCError('CONFLICT', {
            message: "A Bitbucket account named 'Acme' already exists",
        })
        client.create.mockReturnValue(Effect.fail(failure))

        const error = await Effect.runPromise(
            service
                .createAccount({
                    name: 'Acme',
                    workspace: 'acme',
                    username: 'bot',
                    authType: 'app_password',
                    accessToken: 'bb-access-token',
                })
                .pipe(Effect.catch((cause) => Effect.succeed(cause)))
        )

        expect(error).toBe(failure)
        expect(client.create).toHaveBeenCalledTimes(1)
    })

    it('re-raises an update or delete 404 with the fleet message', async () => {
        const { service, client } = makeService()
        const updateFailure = new ORPCError('NOT_FOUND', {
            message: "Bitbucket account 'missing' not found",
        })
        const deleteFailure = new ORPCError('NOT_FOUND', {
            message: "Bitbucket account 'gone' not found",
        })
        client.update.mockReturnValue(Effect.fail(updateFailure))
        client.delete.mockReturnValue(Effect.fail(deleteFailure))

        await expect(
            Effect.runPromise(service.updateAccount('missing', {}))
        ).rejects.toBe(updateFailure)
        await expect(
            Effect.runPromise(service.deleteAccount('gone'))
        ).rejects.toBe(deleteFailure)
    })
})
