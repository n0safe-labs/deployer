import { describe, expect, it, vi } from 'vitest'

import {
    BitbucketApiClient,
    BitbucketApiError,
    bitbucketApiAuth,
    bitbucketCloneCoordinates,
    bitbucketCloneUrl,
    bitbucketGitUsername,
} from './bitbucket-api.client'

type FetchInput = Parameters<typeof fetch>[0]

function urlOf(input: FetchInput | undefined): string {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    return input?.url ?? ''
}

const account = {
    workspace: 'acme',
    username: 'deploy-bot',
    authType: 'app_password',
    accessToken: 'app-password',
}

const accessTokenAccount = {
    ...account,
    authType: 'access_token',
    username: null,
    accessToken: 'workspace-token',
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function repoPage(next?: string) {
    return {
        values: [
            {
                uuid: '{repo-1}',
                slug: 'app',
                name: 'app',
                full_name: 'acme/app',
                is_private: true,
                mainbranch: { name: 'main' },
                language: 'typescript',
                updated_on: '2026-12-01T10:00:00Z',
                links: {
                    html: { href: 'https://bitbucket.org/acme/app' },
                    clone: [
                        {
                            name: 'https',
                            href: 'https://bitbucket.org/acme/app.git',
                        },
                    ],
                },
                workspace: { slug: 'acme' },
            },
        ],
        page: 1,
        pagelen: 50,
        ...(next === undefined ? {} : { next }),
    }
}

describe('BitbucketApiClient', () => {
    it('sends the app password as HTTP Basic and maps a repository page', async () => {
        const fetchImpl = vi.fn((input: FetchInput, _init?: RequestInit) => {
            expect(urlOf(input)).toContain(
                'https://api.bitbucket.org/2.0/repositories/acme?pagelen=50&page=1'
            )
            return Promise.resolve(json(repoPage()))
        })
        const client = new BitbucketApiClient({
            auth: bitbucketApiAuth(account),
            fetchImpl: fetchImpl as unknown as typeof fetch,
        })

        const page = await client.listRepositories('acme')

        expect(page.page).toBe(1)
        expect(page.limit).toBe(50)
        expect(page.nextPage).toBeNull()
        expect(page.items[0]).toMatchObject({
            uuid: '{repo-1}',
            slug: 'app',
            fullName: 'acme/app',
            workspace: 'acme',
            private: true,
            defaultBranch: 'main',
            htmlUrl: 'https://bitbucket.org/acme/app',
            cloneUrl: 'https://bitbucket.org/acme/app.git',
        })
        const headers = fetchImpl.mock.calls[0]?.[1]?.headers as Record<
            string,
            string
        >
        expect(headers.authorization).toBe(
            `Basic ${Buffer.from('deploy-bot:app-password').toString('base64')}`
        )
    })

    it('sends an access token as a Bearer credential', async () => {
        const fetchImpl = vi.fn((_input: FetchInput, _init?: RequestInit) =>
            Promise.resolve(json(repoPage()))
        )
        const client = new BitbucketApiClient({
            auth: bitbucketApiAuth(accessTokenAccount),
            fetchImpl: fetchImpl as unknown as typeof fetch,
        })

        await client.listRepositories('acme')

        const headers = fetchImpl.mock.calls[0]?.[1]?.headers as Record<
            string,
            string
        >
        expect(headers.authorization).toBe('Bearer workspace-token')
    })

    it('reads the next page from Bitbucket and clamps an oversized limit', async () => {
        const fetchImpl = vi.fn((_input: FetchInput, _init?: RequestInit) =>
            Promise.resolve(
                json(
                    repoPage(
                        'https://api.bitbucket.org/2.0/repositories/acme?page=2&pagelen=100'
                    )
                )
            )
        )
        const client = new BitbucketApiClient({
            auth: bitbucketApiAuth(account),
            fetchImpl: fetchImpl as unknown as typeof fetch,
        })

        const page = await client.listRepositories('acme', { limit: 1_000 })

        expect(fetchImpl).toHaveBeenCalledTimes(1)
        expect(urlOf(fetchImpl.mock.calls[0]?.[0])).toContain(
            'pagelen=100&page=1'
        )
        expect(page.nextPage).toBe(2)
        expect(page.truncated).toBe(true)
    })

    it('does not follow a next link that leaves the API origin', async () => {
        const fetchImpl = vi.fn((_input: FetchInput, _init?: RequestInit) =>
            Promise.resolve(
                json(
                    repoPage(
                        'https://evil.example/2.0/repositories/acme?page=2'
                    )
                )
            )
        )
        const client = new BitbucketApiClient({
            auth: bitbucketApiAuth(account),
            fetchImpl: fetchImpl as unknown as typeof fetch,
        })

        const page = await client.listRepositories('acme')

        expect(page.nextPage).toBeNull()
        expect(page.truncated).toBe(false)
    })

    it('fails with a typed unavailable error when Bitbucket does not answer in time', async () => {
        const fetchImpl = vi.fn(
            (_input: FetchInput, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        // The native timeout aborts with its own `TimeoutError`; the
                        // client must classify that, not a hand-made `AbortError`.
                        const reason: unknown = init.signal?.reason
                        reject(
                            reason instanceof Error
                                ? reason
                                : new Error('aborted')
                        )
                    })
                })
        )
        const client = new BitbucketApiClient({
            auth: bitbucketApiAuth(account),
            fetchImpl: fetchImpl as unknown as typeof fetch,
            timeoutMs: 5,
        })

        await expect(client.listRepositories('acme')).rejects.toMatchObject({
            name: 'BitbucketApiError',
            kind: 'unavailable',
        } satisfies Partial<BitbucketApiError>)
    })

    it('maps an authentication failure without leaking the credential', async () => {
        const client = new BitbucketApiClient({
            auth: bitbucketApiAuth(account),
            fetchImpl: ((_input: FetchInput, _init?: RequestInit) =>
                Promise.resolve(
                    json({ error: { message: 'nope' } }, 401)
                )) as unknown as typeof fetch,
        })

        await expect(client.listRepositories('acme')).rejects.toMatchObject({
            kind: 'unauthorized',
            status: 401,
        })
    })

    it('maps clone URLs and the username each credential shape needs', () => {
        expect(
            bitbucketCloneCoordinates('https://bitbucket.org/ACME/app.git')
        ).toEqual({ workspace: 'acme', slug: 'app' })
        expect(
            bitbucketCloneCoordinates('git@bitbucket.org:acme/app.git')
        ).toEqual({ workspace: 'acme', slug: 'app' })
        expect(
            bitbucketCloneCoordinates('https://github.com/acme/app')
        ).toBeNull()
        expect(bitbucketCloneUrl('acme', 'app')).toBe(
            'https://bitbucket.org/acme/app.git'
        )
        expect(bitbucketGitUsername(account)).toBe('deploy-bot')
        expect(bitbucketGitUsername(accessTokenAccount)).toBe('x-token-auth')
    })

    it('pages a changed-file diffstat with a bound', async () => {
        let calls = 0
        const fetchImpl = vi.fn((_input: FetchInput, _init?: RequestInit) => {
            calls += 1
            return Promise.resolve(
                json({
                    values: [
                        {
                            old: { path: 'src/old.ts' },
                            new: { path: 'src/new.ts' },
                        },
                        {
                            old: null,
                            new: { path: `src/${String(calls)}.ts` },
                        },
                    ],
                    next:
                        calls === 1
                            ? 'https://api.bitbucket.org/2.0/repositories/acme/app/diffstat/a..b?page=2'
                            : undefined,
                })
            )
        })
        const client = new BitbucketApiClient({
            auth: bitbucketApiAuth(account),
            fetchImpl: fetchImpl as unknown as typeof fetch,
            maxPages: 2,
        })

        const result = await client.listChangedFiles('acme', 'app', 'a', 'b')

        expect(result.files).toContain('src/new.ts')
        expect(result.files).toContain('src/2.ts')
        expect(result.truncated).toBe(false)
        expect(fetchImpl).toHaveBeenCalledTimes(2)
    })
})
