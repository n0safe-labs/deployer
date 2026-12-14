import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { GitHub } from '@/core/ports/github.port'
import type { GitHubShape } from '@/core/ports/github.port'

import { GitProviderClientRegistry } from './git-provider-client.registry'

import type { GitProviderConnectionSecrets } from '../git-provider.types'

/** Recorded fetch inputs read as text without String()-ing a Request object. */
function urlText(input: string | URL | Request | undefined): string {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    if (input instanceof Request) return input.url
    return ''
}

const connection = (
    overrides: Partial<GitProviderConnectionSecrets> = {}
): GitProviderConnectionSecrets => ({
    id: 'c1',
    name: 'account',
    provider: 'gitlab',
    baseUrl: 'https://gitlab.example.com',
    authKind: 'token',
    accountLogin: 'acme',
    username: null,
    appId: null,
    clientId: null,
    installationId: null,
    privateKey: null,
    clientSecret: null,
    accessToken: 'glpat-SECRET-TOKEN',
    webhookSecret: 'whsec',
    ...overrides,
})

/**
 * A fake fetch that answers one JSON body and records every call. `vi.fn` is
 * the seam, `new Response(...)` is what a real provider answers.
 */
function jsonFetch(body: unknown): {
    impl: typeof fetch
    calls: () => [Parameters<typeof fetch>[0], RequestInit | undefined][]
} {
    const spy = vi.fn(
        (_input: Parameters<typeof fetch>[0], _init?: RequestInit) =>
            Promise.resolve(
                new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                })
            )
    )
    return {
        impl: spy as unknown as typeof fetch,
        calls: () =>
            spy.mock.calls as unknown as [
                Parameters<typeof fetch>[0],
                RequestInit | undefined,
            ][],
    }
}

/** A port that fails the test if a non-GitHub client touches it. */
function unusedGitHub(): GitHubShape {
    return new Proxy(
        {},
        {
            get: () => () => {
                throw new Error('the shared GitHub port must not be used here')
            },
        }
    ) as unknown as GitHubShape
}

const run = <A, E>(
    effect: Effect.Effect<A, E, GitHub>,
    port: GitHubShape = unusedGitHub()
): Promise<A> =>
    Effect.runPromise(effect.pipe(Effect.provideService(GitHub, port)))

describe('GitProviderClientRegistry — GitLab', () => {
    it('probes /api/v4/user with PRIVATE-TOKEN and never puts the token in the URL', async () => {
        const fetched = jsonFetch({ username: 'acme' })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        const result = await run(registry.probe(connection()))

        expect(result.status).toBe('connected')
        expect(result.accountLogin).toBe('acme')
        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toBe('https://gitlab.example.com/api/v4/user')
        expect(urlText(url)).not.toContain('glpat-SECRET-TOKEN')
        expect(init?.method).toBe('GET')
        expect(
            (init?.headers as Record<string, string> | undefined)?.[
                'private-token'
            ]
        ).toBe('glpat-SECRET-TOKEN')
    })

    it('maps a project page to repositories', async () => {
        const fetched = jsonFetch([
            {
                id: 9,
                name: 'app',
                path_with_namespace: 'acme/app',
                web_url: 'https://gitlab.example.com/acme/app',
                default_branch: 'main',
                visibility: 'private',
                description: null,
                last_activity_at: '2026-12-01T10:00:00Z',
            },
        ])
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        const result = await run(registry.listRepositories(connection(), 2))

        expect(result.repositories[0]).toMatchObject({
            id: '9',
            owner: 'acme',
            fullName: 'acme/app',
            private: true,
            defaultBranch: 'main',
        })
        expect(result.truncated).toBe(false)
        const [url] = fetched.calls()[0] ?? []
        expect(urlText(url)).toContain('/api/v4/projects?membership=true')
        expect(urlText(url)).toContain('page=2')
    })

    it('encodes the project path for branch listings', async () => {
        const responses = [
            { default_branch: 'main' },
            [
                {
                    name: 'main',
                    default: true,
                    commit: { id: 'abc' },
                },
            ],
        ]
        const spy = vi.fn((_input: Parameters<typeof fetch>[0]) =>
            Promise.resolve(
                new Response(JSON.stringify(responses.shift()), {
                    status: 200,
                })
            )
        )
        const registry = new GitProviderClientRegistry.live(
            spy as unknown as typeof fetch
        )
        const branches = await run(
            registry.listBranches(connection(), 'group/sub', 'app')
        )

        expect(branches).toEqual([
            { name: 'main', commitSha: 'abc', isDefault: true },
        ])
        const firstUrl = urlText(spy.mock.calls[1]?.[0])
        expect(firstUrl).toContain(
            '/api/v4/projects/group%2Fsub%2Fapp/repository/branches'
        )
    })

    it('maps a queued status to GitLab pending and targets the commit status endpoint', async () => {
        const fetched = jsonFetch({ id: 3 })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        const result = await run(
            registry.postStatus(connection(), {
                repositoryFullName: 'acme/app',
                commitSha: 'deadbeef',
                state: 'queued',
                context: 'deployer/preview',
                description: 'Provisioning preview',
                targetUrl: 'https://pr-7.example.com',
            })
        )

        expect(result.providerSupportsUpdate).toBe(true)
        expect(result.externalId).toBeNull()
        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toContain(
            '/api/v4/projects/acme%2Fapp/statuses/deadbeef'
        )
        expect(init?.method).toBe('POST')
        expect(
            JSON.parse(typeof init?.body === 'string' ? init.body : '')
        ).toMatchObject({
            state: 'pending',
            name: 'deployer/preview',
            target_url: 'https://pr-7.example.com',
        })
    })
})

describe('GitProviderClientRegistry — Bitbucket', () => {
    const bitbucket = connection({
        provider: 'bitbucket',
        baseUrl: 'https://api.bitbucket.org/2.0',
        authKind: 'app_password',
        username: 'robot',
        accessToken: 'bb-app-password',
        accountLogin: 'acme',
        webhookSecret: 'bb-secret',
    })

    it('probes with Basic auth and maps the workspace', async () => {
        const fetched = jsonFetch({ username: 'acme', display_name: 'Acme' })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        const result = await run(registry.probe(bitbucket))

        expect(result.status).toBe('connected')
        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toBe('https://api.bitbucket.org/2.0/user')
        expect(
            (init?.headers as Record<string, string> | undefined)?.authorization
        ).toBe(
            `Basic ${Buffer.from('robot:bb-app-password').toString('base64')}`
        )
        expect(urlText(url)).not.toContain('bb-app-password')
    })

    it('maps a failed status to FAILED with the context as its key', async () => {
        const fetched = jsonFetch({ uuid: '{status}' })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        await run(
            registry.postStatus(bitbucket, {
                repositoryFullName: 'acme/app',
                commitSha: 'cafe',
                state: 'failure',
                context: 'deployer/preview',
                description: 'Build failed',
                targetUrl: null,
            })
        )

        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toContain(
            '/repositories/acme/app/commit/cafe/statuses/build'
        )
        const body = JSON.parse(
            typeof init?.body === 'string' ? init.body : ''
        ) as Record<string, unknown>
        expect(body.state).toBe('FAILED')
        expect(body.key).toBe('deployer/preview')
    })
})

describe('GitProviderClientRegistry — Gitea', () => {
    const gitea = connection({
        provider: 'gitea',
        baseUrl: 'https://gitea.example.com',
        authKind: 'token',
        accessToken: 'gitea-token',
    })

    it('probes /api/v1/user with the token header', async () => {
        const fetched = jsonFetch({ login: 'mathis' })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        const result = await run(registry.probe(gitea))

        expect(result.accountLogin).toBe('mathis')
        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toBe('https://gitea.example.com/api/v1/user')
        expect(
            (init?.headers as Record<string, string> | undefined)?.authorization
        ).toBe('token gitea-token')
        expect(urlText(url)).not.toContain('gitea-token')
    })

    it('passes the preview state through unchanged', async () => {
        const fetched = jsonFetch({ id: 12 })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        await run(
            registry.postStatus(gitea, {
                repositoryFullName: 'acme/app',
                commitSha: 'abc123',
                state: 'error',
                context: 'deployer/preview',
                description: 'Preview failed',
                targetUrl: null,
            })
        )

        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toContain('/api/v1/repos/acme/app/statuses/abc123')
        const body = JSON.parse(
            typeof init?.body === 'string' ? init.body : ''
        ) as Record<string, unknown>
        expect(body.state).toBe('error')
        expect(body.context).toBe('deployer/preview')
    })
})

describe('GitProviderClientRegistry — GitHub', () => {
    const github = connection({
        provider: 'github',
        baseUrl: 'https://api.github.com',
        authKind: 'app',
        appId: '1234',
        clientId: 'Iv1.client',
        clientSecret: 'client-secret',
        privateKey: '-----BEGIN RSA PRIVATE KEY-----',
        installationId: '42',
        accountLogin: 'acme',
        accessToken: null,
        webhookSecret: 'gh-webhook',
    })

    function gitHubPort(overrides: Partial<Record<string, unknown>> = {}) {
        return {
            registerInstallation: vi.fn(() => Effect.void),
            listInstallations: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 42,
                        accountLogin: 'acme',
                        accountType: 'Organization',
                    },
                ])
            ),
            getInstallationAccessToken: vi.fn(() =>
                Effect.succeed('ghs-installation-token')
            ),
            listInstallationRepositories: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 7,
                        name: 'app',
                        full_name: 'acme/app',
                        html_url: 'https://github.com/acme/app',
                        default_branch: 'main',
                        description: 'the app',
                        private: true,
                        owner: { login: 'acme' },
                    },
                ])
            ),
            ...overrides,
        } as unknown as GitHubShape
    }

    it('registers the App, resolves its installation and reads repositories for a probe', async () => {
        const port = gitHubPort()
        const registry = new GitProviderClientRegistry.live(unusedFetch())
        const result = await run(registry.probe(github), port)

        expect(result.status).toBe('connected')
        expect(result.capabilities.checkRuns).toBe(true)
        expect(result.accountLogin).toBe('acme')
        expect(port.registerInstallation).toHaveBeenCalledWith('c1', {
            appId: '1234',
            privateKey: '-----BEGIN RSA PRIVATE KEY-----',
            clientId: 'Iv1.client',
            clientSecret: 'client-secret',
            webhookSecret: 'gh-webhook',
        })
        expect(port.listInstallations).toHaveBeenCalledWith('c1')
        expect(port.listInstallationRepositories).toHaveBeenCalledWith('c1', 42)
    })

    it('uses the installation that owns the repository owner for branches', async () => {
        const getToken = vi.fn(() => Effect.succeed('ghs-installation-token'))
        const port = gitHubPort({
            getInstallationAccessToken: getToken,
            listInstallations: vi.fn(() =>
                Effect.succeed([
                    { id: 42, accountLogin: 'acme', accountType: 'User' },
                    {
                        id: 77,
                        accountLogin: 'beta',
                        accountType: 'Organization',
                    },
                ])
            ),
        })
        const spy = vi.fn((input: Parameters<typeof fetch>[0]) => {
            const url = urlText(input)
            return Promise.resolve(
                url.includes('/branches')
                    ? new Response(
                          JSON.stringify([
                              { name: 'main', commit: { sha: 'abc' } },
                          ]),
                          { status: 200 }
                      )
                    : new Response(JSON.stringify({ default_branch: 'main' }), {
                          status: 200,
                      })
            )
        })
        const registry = new GitProviderClientRegistry.live(
            spy as unknown as typeof fetch
        )

        const branches = await run(
            registry.listBranches(github, 'beta', 'app'),
            port
        )

        expect(branches).toEqual([
            { name: 'main', commitSha: 'abc', isDefault: true },
        ])
        // The stored installation (42, acme) must NOT be used for beta.
        expect(getToken).toHaveBeenCalledWith('c1', 77)
        expect(urlText(spy.mock.calls[0]?.[0])).toBe(
            'https://api.github.com/repos/beta/app'
        )
    })

    it('creates a check run and returns its id', async () => {
        const fetched = jsonFetch({ id: 98765 })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        const result = await run(
            registry.postStatus(github, {
                repositoryFullName: 'acme/app',
                commitSha: 'abc123',
                state: 'success',
                context: 'deployer/preview',
                description: 'Preview ready',
                targetUrl: 'https://pr-7.example.com',
            }),
            gitHubPort()
        )

        expect(result).toEqual({
            externalId: '98765',
            providerSupportsUpdate: true,
        })
        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toBe(
            'https://api.github.com/repos/acme/app/check-runs'
        )
        expect(init?.method).toBe('POST')
        expect(urlText(url)).not.toContain('ghs-installation-token')
        expect(
            JSON.parse(typeof init?.body === 'string' ? init.body : '')
        ).toMatchObject({
            name: 'deployer/preview',
            head_sha: 'abc123',
            status: 'completed',
            conclusion: 'success',
            details_url: 'https://pr-7.example.com',
        })
    })

    it('posts a commit status for a PAT connection instead of a check run', async () => {
        const pat = connection({
            ...github,
            authKind: 'token',
            accessToken: 'ghp-personal-token',
            appId: null,
            clientId: null,
            clientSecret: null,
            privateKey: null,
            installationId: null,
        })
        const fetched = jsonFetch({ id: 44 })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        const result = await run(
            registry.postStatus(pat, {
                repositoryFullName: 'acme/app',
                commitSha: 'abc123',
                state: 'queued',
                context: 'deployer/preview',
                description: 'Provisioning preview',
                targetUrl: null,
            })
        )

        expect(result).toEqual({
            externalId: null,
            providerSupportsUpdate: true,
        })
        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toBe(
            'https://api.github.com/repos/acme/app/statuses/abc123'
        )
        expect(urlText(url)).not.toContain('check-runs')
        expect(urlText(url)).not.toContain('ghp-personal-token')
        const body = JSON.parse(
            typeof init?.body === 'string' ? init.body : ''
        ) as Record<string, unknown>
        expect(body.state).toBe('pending')
        expect(body.context).toBe('deployer/preview')
        expect(String(body.description).length).toBeLessThanOrEqual(140)
        expect(init?.method).toBe('POST')
    })

    it('updates the existing check run when an external id is carried', async () => {
        const fetched = jsonFetch({ id: 98765 })
        const registry = new GitProviderClientRegistry.live(fetched.impl)
        await run(
            registry.postStatus(github, {
                repositoryFullName: 'acme/app',
                commitSha: 'abc123',
                state: 'in_progress',
                context: 'deployer/preview',
                description: 'Building',
                targetUrl: null,
                externalCheckId: '98765',
            }),
            gitHubPort()
        )

        const [url, init] = fetched.calls()[0] ?? []
        expect(urlText(url)).toBe(
            'https://api.github.com/repos/acme/app/check-runs/98765'
        )
        expect(init?.method).toBe('PATCH')
        expect(
            JSON.parse(typeof init?.body === 'string' ? init.body : '')
        ).toMatchObject({
            status: 'in_progress',
        })
    })
})

/** GitHub's token path never uses fetch for the four port methods above; a call here is a bug. */
function unusedFetch(): typeof fetch {
    return (() => {
        throw new Error('fetch must not be called on this path')
    }) as unknown as typeof fetch
}
