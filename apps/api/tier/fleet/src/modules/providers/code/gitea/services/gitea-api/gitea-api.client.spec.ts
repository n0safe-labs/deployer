import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'

import { afterEach, describe, expect, it } from 'vitest'

import {
    GiteaApiClient,
    GiteaApiError,
    boundedGiteaPage,
} from './gitea-api.client'

type Handler = (
    request: IncomingMessage,
    response: ServerResponse
) => void | Promise<void>

type FakeGitea = {
    baseUrl: string
    requests: { url: string; authorization: string | undefined }[]
    close: () => Promise<void>
}

const open: FakeGitea[] = []

async function fakeGitea(handler: Handler): Promise<FakeGitea> {
    const requests: FakeGitea['requests'] = []
    const server = createServer((request, response) => {
        requests.push({
            url: request.url ?? '/',
            authorization: request.headers.authorization,
        })
        Promise.resolve(handler(request, response)).catch((cause: unknown) => {
            response.statusCode = 500
            response.end(cause instanceof Error ? cause.message : String(cause))
        })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
        throw new Error('the fake Gitea did not bind a port')
    }
    const baseUrl = `http://127.0.0.1:${String(address.port)}`
    const fake: FakeGitea = {
        baseUrl,
        requests,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => {
                    if (error !== undefined) {
                        reject(error)
                        return
                    }
                    resolve()
                })
            }),
    }
    open.push(fake)
    return fake
}

afterEach(async () => {
    await Promise.all(open.splice(0).map((fake) => fake.close()))
})

function json(
    response: ServerResponse,
    status: number,
    body: unknown,
    headers: Record<string, string> = {}
): void {
    response.writeHead(status, {
        'content-type': 'application/json',
        ...headers,
    })
    response.end(JSON.stringify(body))
}

const TOKEN = 'gitea-super-secret-token'

const repo = (overrides: Record<string, unknown> = {}) => ({
    id: 1,
    name: 'app',
    full_name: 'acme/app',
    description: 'The app',
    private: true,
    default_branch: 'main',
    html_url: 'https://gitea.example.com/acme/app',
    clone_url: 'https://gitea.example.com/acme/app.git',
    ssh_url: 'git@gitea.example.com:acme/app.git',
    language: 'TypeScript',
    updated_at: '2026-12-05T10:00:00Z',
    owner: { login: 'acme' },
    ...overrides,
})

describe('boundedGiteaPage', () => {
    it('clamps the page size to Gitea’s maximum and defaults to the first page', () => {
        expect(boundedGiteaPage({ limit: 500 })).toEqual({ page: 1, limit: 50 })
        expect(boundedGiteaPage({ limit: 0, page: 0 })).toEqual({
            page: 1,
            limit: 1,
        })
        expect(boundedGiteaPage({ page: 3, limit: 10 })).toEqual({
            page: 3,
            limit: 10,
        })
    })
})

describe('GiteaApiClient', () => {
    it('validates a token with Authorization: token and returns the login', async () => {
        const gitea = await fakeGitea((_request, response) => {
            json(response, 200, {
                id: 1,
                login: 'acme',
                username: 'acme',
            })
        })
        const client = new GiteaApiClient({
            instanceUrl: gitea.baseUrl,
            token: TOKEN,
        })

        await expect(client.getAuthenticatedUser()).resolves.toEqual({
            login: 'acme',
        })
        expect(gitea.requests).toEqual([
            {
                url: '/api/v1/user',
                authorization: `token ${TOKEN}`,
            },
        ])
        // The token never enters the URL.
        expect(gitea.requests[0]?.url).not.toContain(TOKEN)
    })

    it('pages repositories with the X-Total-Count header', async () => {
        const gitea = await fakeGitea((request, response) => {
            const url = new URL(request.url ?? '/', 'http://gitea.test')
            const page = url.searchParams.get('page')
            if (page === '1') {
                json(
                    response,
                    200,
                    [
                        repo(),
                        repo({ id: 2, name: 'web', full_name: 'acme/web' }),
                    ],
                    {
                        'x-total-count': '3',
                    }
                )
                return
            }
            json(response, 200, [repo({ id: 3, name: 'worker' })], {
                'x-total-count': '3',
            })
        })
        const client = new GiteaApiClient({
            instanceUrl: `${gitea.baseUrl}/`,
            token: TOKEN,
        })

        const first = await client.listRepositories({ page: 1, limit: 2 })
        expect(first).toMatchObject({
            page: 1,
            limit: 2,
            nextPage: 2,
            truncated: true,
        })
        expect(first.items.map((item) => item.fullName)).toEqual([
            'acme/app',
            'acme/web',
        ])
        const second = await client.listRepositories({ page: 2, limit: 2 })
        expect(second).toMatchObject({ nextPage: null, truncated: false })
        expect(second.items[0]?.owner).toBe('acme')
        expect(second.items[0]?.cloneUrl).toBe(
            'https://gitea.example.com/acme/app.git'
        )
    })

    it('lists branches and tags with commit shas', async () => {
        const gitea = await fakeGitea((request, response) => {
            if (request.url?.includes('/branches')) {
                json(response, 200, [
                    {
                        name: 'main',
                        protected: true,
                        commit: { id: 'a'.repeat(40) },
                    },
                    { name: 'dev', commit: { id: 'b'.repeat(40) } },
                ])
                return
            }
            json(response, 200, [
                { name: 'v1.0.0', commit: { sha: 'c'.repeat(40) } },
                { name: 'v1.1.0', id: 'd'.repeat(40) },
            ])
        })
        const client = new GiteaApiClient({
            instanceUrl: gitea.baseUrl,
            token: TOKEN,
        })

        await expect(
            client.listBranches('acme', 'app', { limit: 20 })
        ).resolves.toMatchObject({
            items: [
                { name: 'main', sha: 'a'.repeat(40), protected: true },
                { name: 'dev', sha: 'b'.repeat(40), protected: false },
            ],
        })
        await expect(
            client.listTags('acme', 'app', { limit: 20 })
        ).resolves.toMatchObject({
            items: [
                { name: 'v1.0.0', sha: 'c'.repeat(40) },
                { name: 'v1.1.0', sha: 'd'.repeat(40) },
            ],
        })
    })

    it('refuses a 401 without echoing the token', async () => {
        const gitea = await fakeGitea((_request, response) => {
            json(response, 401, { message: 'unauthorized' })
        })
        const client = new GiteaApiClient({
            instanceUrl: gitea.baseUrl,
            token: TOKEN,
        })

        await expect(client.getAuthenticatedUser()).rejects.toMatchObject({
            kind: 'unauthorized',
            status: 401,
        })
        await expect(client.getAuthenticatedUser()).rejects.not.toThrow(TOKEN)
    })

    it('refuses a malformed repository answer instead of guessing', async () => {
        const gitea = await fakeGitea((_request, response) => {
            json(response, 200, [{ nope: true }])
        })
        const client = new GiteaApiClient({
            instanceUrl: gitea.baseUrl,
            token: TOKEN,
        })

        await expect(client.listRepositories()).rejects.toBeInstanceOf(
            GiteaApiError
        )
    })

    it('reports a non-http instance URL as invalid before any request', () => {
        expect(
            () =>
                new GiteaApiClient({
                    instanceUrl: 'ftp://gitea.example.com',
                    token: TOKEN,
                })
        ).toThrow(GiteaApiError)
    })
})
