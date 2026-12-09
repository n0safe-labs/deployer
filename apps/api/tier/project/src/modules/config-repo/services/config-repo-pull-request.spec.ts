import { describe, expect, it } from 'vitest'

import {
    ConfigRepoInvalid,
    ConfigRepoUnavailable,
} from '../domain/config-repo.errors'

import {
    createConfigRepoPullRequest,
    parseRemote,
    providerTokenFor,
    pullRequestBody,
    pullRequestTitle,
    type ConfigRepoFetch,
} from './config-repo-pull-request'

function recordingFetch(response: Response) {
    const calls: { url: string; init: Parameters<ConfigRepoFetch>[1] }[] = []
    const impl: ConfigRepoFetch = (url, init) => {
        calls.push({ url, init })
        return Promise.resolve(response)
    }
    return { calls, impl }
}

function foundFetch(error: unknown) {
    const calls: string[] = []
    const impl: ConfigRepoFetch = (url) => {
        calls.push(url)
        throw error
    }
    return { calls, impl }
}

const credentials = { token: 'tok-secret', username: null as string | null }

describe('parseRemote', () => {
    it('maps github, gitlab, bitbucket and gitea remotes', () => {
        expect(parseRemote('https://github.com/acme/config.git')).toEqual({
            provider: 'github',
            origin: 'https://github.com',
            path: 'acme/config',
            owner: 'acme',
            repo: 'config',
        })
        expect(
            parseRemote('https://gitlab.example.com/group/sub/config.git')
        ).toEqual({
            provider: 'gitlab',
            origin: 'https://gitlab.example.com',
            path: 'group/sub/config',
            owner: 'group',
            repo: 'config',
        })
        expect(parseRemote('git@bitbucket.org:acme/config.git')).toEqual({
            provider: 'bitbucket',
            origin: 'https://bitbucket.org',
            path: 'acme/config',
            owner: 'acme',
            repo: 'config',
        })
        expect(parseRemote('https://gitea.example.com/acme/config')).toEqual({
            provider: 'gitea',
            origin: 'https://gitea.example.com',
            path: 'acme/config',
            owner: 'acme',
            repo: 'config',
        })
    })

    it('returns null for a remote it cannot map', () => {
        expect(parseRemote(null)).toBeNull()
        expect(parseRemote('')).toBeNull()
        expect(parseRemote('file:///tmp/config')).toBeNull()
        expect(parseRemote('https://example.com/only-one-segment')).toBeNull()
    })
})

describe('providerTokenFor', () => {
    it('prefers credentials embedded in the remote URL', () => {
        expect(
            providerTokenFor(
                'https://x-access-token:secret@github.com/acme/config.git',
                {}
            )
        ).toEqual({ token: 'secret', username: 'x-access-token' })
    })

    it('reads the environment fallbacks in order and ignores blanks', () => {
        expect(providerTokenFor(null, {})).toBeNull()
        expect(
            providerTokenFor('https://github.com/acme/config.git', {
                GITHUB_TOKEN: 'github-token',
            })
        ).toEqual({ token: 'github-token', username: null })
        expect(
            providerTokenFor('https://github.com/acme/config.git', {
                GITHUB_TOKEN: 'github-token',
                CONFIG_REPO_PROVIDER_TOKEN: 'provider-token',
            })
        ).toEqual({ token: 'provider-token', username: null })
        expect(
            providerTokenFor('https://github.com/acme/config.git', {
                GITHUB_TOKEN: '   ',
            })
        ).toBeNull()
    })
})

describe('createConfigRepoPullRequest', () => {
    it('posts a github pull request and returns its web URL', async () => {
        const fake = recordingFetch(
            new Response(
                JSON.stringify({
                    html_url: 'https://github.com/acme/config/pull/7',
                    number: 7,
                }),
                { status: 201 }
            )
        )
        const created = await createConfigRepoPullRequest({
            remoteUrl: 'https://github.com/acme/config.git',
            head: 'config/publish-abc',
            base: 'main',
            title: 'Update config',
            body: 'body',
            credentials,
            fetchImpl: fake.impl,
        })

        expect(created).toEqual({
            url: 'https://github.com/acme/config/pull/7',
            number: 7,
        })
        expect(fake.calls).toHaveLength(1)
        const call = fake.calls[0]!
        expect(call.url).toBe('https://api.github.com/repos/acme/config/pulls')
        expect(call.init.method).toBe('POST')
        expect(call.init.headers.Authorization).toBe('Bearer tok-secret')
        expect(call.init.headers.Accept).toBe('application/vnd.github+json')
        expect(call.init.headers['X-GitHub-Api-Version']).toBe('2022-11-28')
        expect(JSON.parse(call.init.body)).toEqual({
            title: 'Update config',
            head: 'config/publish-abc',
            base: 'main',
            body: 'body',
        })
    })

    it('posts a gitlab merge request against the encoded project path', async () => {
        const fake = recordingFetch(
            new Response(
                JSON.stringify({
                    web_url:
                        'https://gitlab.example.com/group/sub/config/-/merge_requests/3',
                    iid: 3,
                }),
                { status: 201 }
            )
        )
        const created = await createConfigRepoPullRequest({
            remoteUrl: 'https://gitlab.example.com/group/sub/config.git',
            head: 'config/publish-abc',
            base: 'main',
            title: 'Update config',
            body: 'body',
            credentials,
            fetchImpl: fake.impl,
        })

        expect(created.number).toBe(3)
        const call = fake.calls[0]!
        expect(call.url).toBe(
            'https://gitlab.example.com/api/v4/projects/group%2Fsub%2Fconfig/merge_requests'
        )
        expect(call.init.headers['PRIVATE-TOKEN']).toBe('tok-secret')
        expect(JSON.parse(call.init.body)).toEqual({
            source_branch: 'config/publish-abc',
            target_branch: 'main',
            title: 'Update config',
            description: 'body',
        })
    })

    it('posts a gitea pull request with a token authorization', async () => {
        const fake = recordingFetch(
            new Response(
                JSON.stringify({
                    html_url: 'https://gitea.example.com/acme/config/pulls/4',
                    number: 4,
                }),
                { status: 201 }
            )
        )
        await createConfigRepoPullRequest({
            remoteUrl: 'https://gitea.example.com/acme/config.git',
            head: 'config/publish-abc',
            base: 'main',
            title: 'Update config',
            body: 'body',
            credentials,
            fetchImpl: fake.impl,
        })
        const call = fake.calls[0]!
        expect(call.url).toBe(
            'https://gitea.example.com/api/v1/repos/acme/config/pulls'
        )
        expect(call.init.headers.Authorization).toBe('token tok-secret')
    })

    it('posts a bitbucket pull request with basic auth when a username is known', async () => {
        const fake = recordingFetch(
            new Response(
                JSON.stringify({
                    id: 5,
                    links: {
                        html: {
                            href: 'https://bitbucket.org/acme/config/pull-requests/5',
                        },
                    },
                }),
                { status: 201 }
            )
        )
        await createConfigRepoPullRequest({
            remoteUrl: 'https://bitbucket.org/acme/config.git',
            head: 'config/publish-abc',
            base: 'main',
            title: 'Update config',
            body: 'body',
            credentials: { token: 'bb-token', username: 'me' },
            fetchImpl: fake.impl,
        })
        const call = fake.calls[0]!
        expect(call.url).toBe(
            'https://api.bitbucket.org/2.0/repositories/acme/config/pullrequests'
        )
        expect(call.init.headers.Authorization).toBe(
            `Basic ${btoa('me:bb-token')}`
        )
        expect(JSON.parse(call.init.body)).toEqual({
            title: 'Update config',
            source: { branch: { name: 'config/publish-abc' } },
            destination: { branch: { name: 'main' } },
            description: 'body',
        })
    })

    it('fails typed with the provider message and never leaks the token', async () => {
        const fake = recordingFetch(
            new Response(
                JSON.stringify({ message: 'server exploded for tok-secret' }),
                { status: 500 }
            )
        )
        let failure: unknown
        try {
            await createConfigRepoPullRequest({
                remoteUrl: 'https://github.com/acme/config.git',
                head: 'config/publish-abc',
                base: 'main',
                title: 'Update config',
                body: 'body',
                credentials,
                fetchImpl: fake.impl,
            })
        } catch (error) {
            failure = error
        }
        expect(failure).toBeInstanceOf(ConfigRepoUnavailable)
        const reason = (failure as ConfigRepoUnavailable).reason
        expect(reason).toContain('server exploded')
        expect(reason).not.toContain('tok-secret')
    })

    it('reports a refused request as ConfigRepoInvalid', async () => {
        const fake = recordingFetch(
            new Response(JSON.stringify({ message: 'bad credentials' }), {
                status: 401,
            })
        )
        await expect(
            createConfigRepoPullRequest({
                remoteUrl: 'https://github.com/acme/config.git',
                head: 'config/publish-abc',
                base: 'main',
                title: 'Update config',
                body: 'body',
                credentials,
                fetchImpl: fake.impl,
            })
        ).rejects.toBeInstanceOf(ConfigRepoInvalid)
    })

    it('fails typed when the network is unreachable', async () => {
        const fake = foundFetch(new Error('connect ECONNREFUSED'))
        await expect(
            createConfigRepoPullRequest({
                remoteUrl: 'https://github.com/acme/config.git',
                head: 'config/publish-abc',
                base: 'main',
                title: 'Update config',
                body: 'body',
                credentials,
                fetchImpl: fake.impl,
            })
        ).rejects.toBeInstanceOf(ConfigRepoUnavailable)
    })

    it('fails typed when the provider omits the pull request coordinates', async () => {
        const fake = recordingFetch(
            new Response(JSON.stringify({ ok: true }), { status: 201 })
        )
        await expect(
            createConfigRepoPullRequest({
                remoteUrl: 'https://github.com/acme/config.git',
                head: 'config/publish-abc',
                base: 'main',
                title: 'Update config',
                body: 'body',
                credentials,
                fetchImpl: fake.impl,
            })
        ).rejects.toBeInstanceOf(ConfigRepoInvalid)
    })
})

describe('pull request title and body', () => {
    it('uses the first message line, capped at 200 characters', () => {
        expect(pullRequestTitle('line one\nline two')).toBe('line one')
        expect(pullRequestTitle('')).toBe('Update config')
        expect(pullRequestTitle('x'.repeat(300))).toHaveLength(200)
    })

    it('carries the commit, file count and preview hash', () => {
        expect(
            pullRequestBody({
                commit: 'abc123',
                fileCount: 2,
                previewHash: 'hash',
            })
        ).toBe('Commit: abc123\nFiles: 2\nPreview: hash')
    })
})
